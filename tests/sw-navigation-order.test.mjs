import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext, runInContext} from 'node:vm';
import test from 'node:test';

const worker = readFileSync(new URL('../styles/sw.js', import.meta.url), 'utf8');
const html = token => '<html data-flat-entry="staged"><script type="module" src="app.mjs?v=' + token + '"></script></html>';
const response = (token) => new Response(html(token));
const token = async p => (await (await p).text()).match(/app\.mjs\?v=([\w.-]+)/)?.[1];
const deferred = () => { let resolve; const promise = new Promise(done => resolve = done); return {promise,resolve}; };

function setup(scope, {clock, asset, observeMatch} = {}) {
  const actions = new Map(), fetches = [], puts = [], plans = [];
  let offline = false, failRequiredFor, failKey, failPrune = false;
  const saved = new Map([
    [scope, response('previous')],
    [scope + '__versions', new Response('["previous","oldest"]')],
    [scope + 'app.mjs?v=oldest', new Response('asset:oldest')],
  ]);
  const cache = {
    async match(key) {
      const hit = saved.get(String(key))?.clone();
      if (observeMatch) return observeMatch(String(key), hit);
      return hit;
    },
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
    URL, Response, Headers, AbortController, setTimeout, clearTimeout, ...clock, location:new URL(scope),
    self:{registration:{scope},addEventListener:(name,fn)=>actions.set(name,fn)},
    caches:{open:async()=>cache},
    fetch:async (input, {signal} = {})=>{
      const url = new URL(input.url ?? input);
      fetches.push(url.href);
      if (offline) throw new TypeError('offline fixture');
      if (typeof input === 'object' && input.mode === 'navigate') {
        const p=plans.shift();
        if (!p) throw new Error('unexpected navigation');
        p.entered.resolve(signal);
        return p.next.promise;
      }
      const override = asset?.(url, signal);
      if (override) return override;
      const v=url.searchParams.get('v');
      return v===failRequiredFor && url.pathname.endsWith('/feature-inspector.mjs')
        ? new Response('not available',{status:503}) : new Response('asset:'+v);
    },
  }));
  return {fetches,puts,
    install() {
      let result;
      actions.get('install')({waitUntil(promise){result=promise;}});
      return result;
    },
    warmWebGL() {
      let result;
      actions.get('message')({data:'atlas:cache-webgl',source:{url:scope},waitUntil(promise){result=promise;}});
      return result;
    },
    navigation(path='./', signal){
      const p={entered:deferred(),next:deferred()}; plans.push(p);
      p.result=this.send(path,'navigate',signal); return p;
    },
    send(path, mode='same-origin', signal){
      let out;
      actions.get('fetch')({request:{url:new URL(path,scope).href,mode,method:'GET',signal},respondWith(p){out=p;}});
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

function fakeClock() {
  const timers = new Map();
  let now = 0;
  return {
    clock:{
      Date:{now:()=>now},
      setTimeout(fn, ms) { timers.set(fn, now+ms); return fn; },
      clearTimeout(fn) { timers.delete(fn); },
    },
    timers,
    advance(ms) {
      now += ms;
      for (const [fn, at] of timers) if (at <= now) { timers.delete(fn); fn(); }
    },
  };
}

for (const target of ['page', 'style']) for (const phase of ['headers', 'body']) {
  test(`navigation recovers from stalled ${target} ${phase} and a later update can commit`, async () => {
    const {clock, timers, advance} = fakeClock();
    const blocked = deferred(), late = deferred();
    function stall(signal) {
      if (phase === 'headers') {
        blocked.resolve(signal);
        return late.promise.then(() => response('late'));
      }
      return new Response(new ReadableStream({
        async pull(controller) {
          blocked.resolve(signal);
          await late.promise;
          controller.enqueue(new TextEncoder().encode(html('late')));
          controller.close();
        },
      }, {highWaterMark:0}));
    }
    const h = setup('https://atlas.invalid/maps/', {clock, asset(url, signal) {
      if (target === 'style' && url.pathname.endsWith('/world.style.json') && url.search === '?v=late')
        return stall(signal);
    }});
    const first = h.navigation('./?v=late');
    const pageSignal = await first.entered.promise;
    advance(8000);
    first.next.resolve(target === 'page' ? stall(pageSignal) : response('late'));
    const signal = await blocked.promise;
    assert.equal(timers.size, 1);
    advance(11999);
    assert.equal(signal.aborted, false);
    advance(1);
    assert.equal(await token(first.result), 'previous');
    assert.equal(signal.aborted, true);
    assert.deepEqual(h.puts, []);
    assert.equal(timers.size, 0);
    const retry = h.navigation();
    await retry.entered.promise;
    retry.next.resolve(response('good'));
    assert.equal(await token(retry.result), 'good');
    const puts = h.puts.length;
    late.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.puts.length, puts, 'late bytes cannot replace a good update');
    assert.deepEqual(await h.versions(), ['good','previous']);
    assert.equal(timers.size, 0);
  });
}

for (const target of ['page', 'assets']) test(`cancelling navigation interrupts the pending ${target} read`, async () => {
  const {clock, timers} = fakeClock(), controller = new AbortController(), pending = deferred();
  const h = setup('https://atlas.invalid/', {clock, asset(url, signal) {
    if (url.search === '?v=late') {
      pending.resolve(signal);
      return new Promise(() => {});
    }
  }});
  const first = h.navigation('./', controller.signal);
  const pageSignal = await first.entered.promise;
  if (target === 'assets') first.next.resolve(response('late'));
  const signal = target === 'assets' ? await pending.promise : pageSignal;
  assert.equal(signal.aborted, false);
  controller.abort();
  assert.equal(await token(first.result), 'previous');
  assert.equal(signal.aborted, true);
  assert.equal(timers.size, 0);
  assert.deepEqual(h.puts, []);
  const retry = h.navigation();
  await retry.entered.promise;
  retry.next.resolve(response('good'));
  assert.equal(await token(retry.result), 'good');
  assert.equal(timers.size, 0);
});

test('a stalled install cannot activate and WebGL warming releases its in-flight slot', async () => {
  const {clock, timers, advance} = fakeClock();
  const signals = [];
  const h = setup('https://atlas.invalid/', {clock, asset(url, signal) {
    if (url.pathname === '/' || url.pathname.endsWith('.css')) {
      signals.push(signal);
      return new Promise(() => {});
    }
  }});
  const install = h.install();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(timers.size, 1);
  advance(60000);
  await assert.rejects(install, /timed out/);
  assert.equal(signals[0].aborted, true);
  for (let i=1; i<=2; i++) {
    const warming = h.warmWebGL();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(timers.size, 1);
    advance(60000);
    await warming;
    assert.equal(signals[i].aborted, true);
  }
  assert.deepEqual(h.puts, []);
  assert.equal(timers.size, 0);
});

test('an unavailable required asset cancels the rest of the update without waiting for the clock', async () => {
  const {clock, timers} = fakeClock(), style = deferred();
  const h = setup('https://atlas.invalid/', {clock, asset(url, signal) {
    if (url.pathname === '/world.style.json') {
      style.resolve(signal);
      return new Promise(() => {});
    }
    if (url.pathname === '/app.mjs') return new Response(null, {status:503});
  }});
  const nav = h.navigation();
  await nav.entered.promise;
  nav.next.resolve(response('broken'));
  const signal = await style.promise;
  assert.equal(await token(nav.result), 'previous');
  assert.equal(signal.aborted, true);
  assert.equal(timers.size, 0);
  assert.deepEqual(h.puts, []);
});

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

// Cache Storage preserves the fetch URL on an origin response, unlike a
// synthetic Response. Model that only for assets from a completed navigation.
for (const scope of ['https://atlas.invalid/', 'https://atlas.invalid/maps/']) {
  for (const stop of ['deadline', 'cancel', 'repair']) {
    test(`warm shell bounds independent alias reads: ${stop} at ${scope}`, async () => {
      const {clock, timers, advance} = fakeClock();
      const blocked = deferred(), late = deferred(), controller = new AbortController();
      const seen = [];
      let warm = false;
      const h = setup(scope, {clock, async observeMatch(key, hit) {
        if (!warm || !hit || key === scope || key === scope + '__versions') return hit;
        const pin = key.includes('?') ? key : key + '?v=current';
        Object.defineProperty(hit, 'url', {value:pin});
        if (key === pin) return hit;
        seen.push(key);
        if (seen.length === 1) {
          blocked.resolve();
          await late.promise;
          return undefined;
        }
        if (seen.length === 2) return new Response('stale');
        return hit;
      }});
      const first = h.navigation();
      first.next.resolve(response('current'));
      assert.equal(await token(first.result), 'current');
      h.puts.length = h.fetches.length = 0;
      warm = true;
      const repeat = h.navigation('./', controller.signal);
      await repeat.entered.promise;
      advance(7000);
      repeat.next.resolve(response('current'));
      await blocked.promise;
      await new Promise(resolve => setImmediate(resolve));
      const overlapping = seen.length > 1;
      const guarded = timers.size === 1;
      assert.deepEqual(h.puts, []);
      if (stop === 'cancel') controller.abort();
      if (stop === 'deadline') advance(13000);
      // Always release an unguarded implementation, even on a failed control.
      if (stop === 'repair' || !guarded) late.resolve();
      assert.equal(await token(repeat.result), 'current');
      assert.ok(guarded, 'a held alias escaped the original navigation deadline');
      assert.ok(overlapping, 'each alias was waiting for the preceding lookup');
      assert.deepEqual(h.fetches, [scope]);
      assert.equal(timers.size, 0);
      if (stop === 'repair') {
        assert.deepEqual(h.puts, [seen[0], seen[1], scope]);
      } else {
        assert.deepEqual(h.puts, []);
        const retry = h.navigation();
        retry.next.resolve(response('fresh'));
        assert.equal(await token(retry.result), 'fresh');
        const writes = h.puts.length;
        late.resolve();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(h.puts.length, writes);
        assert.deepEqual(await h.versions(), ['fresh', 'current']);
      }
    });
  }
}
