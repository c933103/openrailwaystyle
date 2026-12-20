import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext, runInContext} from 'node:vm';
import test from 'node:test';

const worker = readFileSync(new URL('../styles/sw.js', import.meta.url), 'utf8');
const html = token => '<html data-flat-entry="staged"><script type="module" src="app.mjs?v=' + token + '"></script></html>';
const response = (token) => new Response(html(token));
const token = async p => (await (await p).text()).match(/app\.mjs\?v=([\w.-]+)/)?.[1];
const deferred = () => { let resolve; const promise = new Promise(done => resolve = done); return {promise,resolve}; };

function setup(scope) {
  const actions = new Map(), fetches = [], puts = [], plans = [];
  let offline = false, failRequiredFor, failKey, failPrune = false;
  const saved = new Map([
    [scope, response('previous')],
    [scope + '__versions', new Response('["previous","oldest"]')],
    [scope + 'app.mjs?v=oldest', new Response('asset:oldest')],
  ]);
  const cache = {
    match: async key => saved.get(String(key))?.clone(),
    put: async (key, res) => {
      key=String(key); puts.push(key);
      if (failKey === key) {
        failKey = undefined;
        throw new DOMException('fixture quota', 'QuotaExceededError');
      }
      saved.set(key,res);
    },
    keys: async () => [...saved.keys()].map(url => ({url})),
    delete: async key => {
      if (failPrune) { failPrune = false; throw new Error('fixture prune failure'); }
      return saved.delete(key.url ?? key);
    }
  };
  runInContext(worker, createContext({
    URL, Response, Headers, location:new URL(scope),
    self:{registration:{scope},addEventListener:(name,fn)=>actions.set(name,fn)},
    caches:{open:async()=>cache},
    fetch:async input=>{
      const url = new URL(input.url ?? input);
      fetches.push(url.href);
      if (offline) throw new TypeError('offline fixture');
      if (typeof input === 'object' && input.mode === 'navigate') {
        const p=plans.shift();
        if (!p) throw new Error('unexpected navigation');
        p.entered.resolve();
        return p.next.promise;
      }
      const v=url.searchParams.get('v');
      return v===failRequiredFor && url.pathname.endsWith('/feature-inspector.mjs')
        ? new Response('not available',{status:503}) : new Response('asset:'+v);
    },
  }));
  return {fetches,puts,
    navigation(path='./'){
      const p={entered:deferred(),next:deferred()}; plans.push(p);
      p.result=this.send(path,'navigate'); return p;
    },
    send(path, mode='same-origin'){
      let out;
      actions.get('fetch')({request:{url:new URL(path,scope).href,mode,method:'GET'},respondWith(p){out=p;}});
      return out;
    },
    async installed() { return token(cache.match(scope)); },
    async versions(){
      const embedded = (await cache.match(scope)).headers.get('x-atlas-shell-versions');
      return embedded ? JSON.parse(embedded) : (await cache.match(scope+'__versions')).json();
    },
    failPut(path){failKey = new URL(path,scope).href;},
    failPrune(){failPrune = true;},
    cached(path){return saved.has(new URL(path,scope).href);},
    offline(){offline=true;},
    failFor(v){failRequiredFor=v;},
  };
}

for(const scope of ['https://atlas.invalid/','https://atlas.invalid/maps/']){
  for(const otherPath of ['./','index.html']){
    test('late old HTML does not replace a newer committed shell: '+scope+otherPath,async()=>{
      const h=setup(scope), first=h.navigation();
      await first.entered.promise;
      const second=h.navigation(otherPath);
      await second.entered.promise;
      second.next.resolve(response('current'));
      assert.equal(await token(second.result),'current');
      const counts=[h.fetches.length,h.puts.length];
      first.next.resolve(response('previous'));
      const late=await token(first.result), installed=await h.installed(), retained=await h.versions();
      const after=[h.fetches.length,h.puts.length];
      h.offline();
      const offline=await token(h.send(otherPath,'navigate'));
      const asset=await (await h.send('app.mjs?v=current')).text();
      assert.deepEqual({late,installed,retained,after,offline,asset},{
        late:'current',installed:'current',retained:['current','previous'],
        after:counts,offline:'current',asset:'asset:current',
      });
    });
  }
  test('later navigation may intentionally roll back to a lower release token: '+scope,async()=>{
    const h=setup(scope), first=h.navigation();
    await first.entered.promise;
    first.next.resolve(response('release-9'));
    assert.equal(await token(first.result),'release-9');
    const newer=h.navigation('index.html');
    await newer.entered.promise;
    newer.next.resolve(response('release-2'));
    assert.equal(await token(newer.result),'release-2');
    assert.deepEqual(await h.versions(),['release-2','release-9']);
    h.offline();
    assert.equal(await token(h.send('./','navigate')),'release-2');
    assert.equal(await (await h.send('app.mjs?v=release-9')).text(),'asset:release-9');
  });
  for(const problem of ['origin-http','missing-required']){
    test('a newer failed update does not suppress an earlier viable update: '+scope+problem,async()=>{
      const h=setup(scope), first=h.navigation();
      await first.entered.promise;
      const newer=h.navigation('index.html');
      await newer.entered.promise;
      h.failFor('bad');
      newer.next.resolve(problem==='origin-http'?new Response('unavailable',{status:503}):response('bad'));
      assert.equal(await token(newer.result),'previous');
      first.next.resolve(response('viable'));
      assert.equal(await token(first.result),'viable');
      assert.deepEqual(await h.versions(),['viable','previous']);
      h.offline();
      assert.equal(await token(h.send('index.html','navigate')),'viable');
    });
  }
}

for (const scope of ['https://atlas.invalid/','https://atlas.invalid/maps/']) {
  for (const key of ['app.mjs?v=new', './', '__versions']) {
    test('cache-write quota keeps navigation and retention coherent: '+scope+key,async()=>{
      const h=setup(scope), n=h.navigation();
      await n.entered.promise;
      h.failPut(key);
      n.next.resolve(response('new'));
      const newShell = key === '__versions';
      const expected = newShell ? 'new' : 'previous';
      assert.equal(await token(n.result),expected);
      assert.deepEqual(await h.versions(),newShell ? ['new','previous'] : ['previous','oldest']);
      assert.ok(!h.puts.includes(scope+'__versions'));
      h.offline();
      assert.equal(await token(h.send('index.html','navigate')),expected);
    });
  }
  test('failed pruning cannot undo a committed shell: '+scope,async()=>{
    const h=setup(scope), n=h.navigation();
    await n.entered.promise;
    h.failPrune();
    n.next.resolve(response('new'));
    assert.equal(await token(n.result),'new');
    assert.deepEqual(await h.versions(),['new','previous']);
    assert.ok(h.cached('app.mjs?v=oldest'));
    const again=h.navigation();
    await again.entered.promise;
    again.next.resolve(response('new'));
    assert.equal(await token(again.result),'new');
    assert.ok(!h.cached('app.mjs?v=oldest'));
  });
}
