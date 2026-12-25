import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext, runInContext} from 'node:vm';
import test from 'node:test';

const worker = readFileSync(new URL('../styles/sw.js', import.meta.url), 'utf8');
const html = token => '<script type="module" src="app.mjs?v=' + token + '"></script>';
const js = (text) => new Response(text, {headers:{'content-type':'text/javascript','x-fixture':'origin'}});

function harness(scope, shouldReject, originStatus = 200) {
  const listeners = new Map(), attempted = [], fetched = [];
  const values = new Map([
    [scope, new Response(html('old'))],
    [scope + '__versions', new Response('["old"]')],
    [scope + 'app.mjs?v=old', js('old executable bytes')],
  ]);
  runInContext(worker, createContext({
    URL, Response, AbortController, setTimeout, clearTimeout, location:new URL(scope),
    self:{registration:{scope},addEventListener:(name,fn)=>listeners.set(name,fn)},
    caches:{open:async()=>({
      match:async key=>values.get(String(key))?.clone(),
      put:async (key,response)=>{
        key=String(key); attempted.push(key);
        if(shouldReject(key.slice(scope.length))) throw new DOMException('injected quota','QuotaExceededError');
        values.set(key,response);
      },
      keys:async()=>[...values.keys()].map(url=>({url})),
      delete:async key=>values.delete(key.url??key),
    })},
    fetch:async input=>{
      const url=String(input.url??input); fetched.push(url);
      if(originStatus===null) throw new TypeError('transport offline');
      if(originStatus!==200) return new Response('origin status '+originStatus,{status:originStatus});
      return url===scope ? new Response(html('new')) : js('fresh executable bytes');
    },
  }));
  return {attempted,fetched,values,send(path,mode='same-origin'){
    let result;
    listeners.get('fetch')({request:{url:new URL(path,scope).href,mode,method:'GET'},respondWith(p){result=p;}});
    return result;
  }};
}

for(const scope of ['https://atlas.invalid/','https://atlas.invalid/maps/']){
  for(const reject of ['plain','pinned','both']){
    test(`an otherwise usable versioned module survives ${reject} write rejection at ${scope}`,async()=>{
      const path='feature-inspector.mjs', pin=path+'?v=old';
      const h=harness(scope,key=>reject==='both'||key===(reject==='plain'?path:pin));
      const r=await h.send(pin);
      assert.equal(r.status,200);
      assert.equal(r.headers.get('x-fixture'),'origin');
      assert.equal(await r.text(),'fresh executable bytes');
      assert.deepEqual(h.fetched,[scope+pin]);
      assert.deepEqual(h.attempted,[scope+path,scope+pin]);
      assert.equal(h.values.has(scope+path),reject==='pinned');
      assert.equal(h.values.has(scope+pin),reject==='plain');
    });
  }
  test(`unversioned cache-write failure cannot discard a successful stylesheet response at ${scope}`,async()=>{
    const h=harness(scope,()=>true);
    assert.equal(await (await h.send('app.css')).text(),'fresh executable bytes');
    assert.deepEqual(h.attempted,[scope+'app.css']);
  });
  test(`when retained pin exists there is no network and no failing write at ${scope}`,async()=>{
    const h=harness(scope,()=>true);
    assert.equal(await (await h.send('app.mjs?v=old')).text(),'old executable bytes');
    assert.deepEqual(h.fetched,[]);
    assert.deepEqual(h.attempted,[]);
  });
  test(`a dropped version never acquires a new pin at ${scope}`,async()=>{
    const h=harness(scope,()=>false);
    assert.equal((await h.send('feature-inspector.mjs?v=dropped')).status,200);
    assert.deepEqual(h.attempted,[scope+'feature-inspector.mjs']);
  });
  test(`non-200 origin response is not rewritten at ${scope}`,async()=>{
    const h=harness(scope,()=>true,403);
    assert.equal((await h.send('feature-inspector.mjs?v=old')).status,403);
    assert.deepEqual(h.attempted,[]);
  });
  test(`offline cache miss is still a failure at ${scope}`,async()=>{
    const h=harness(scope,()=>false,null);
    await assert.rejects(h.send('feature-inspector.mjs?v=old'), /transport offline/);
    assert.deepEqual(h.attempted,[]);
  });
  test(`required shell write failure preserves the installed page at ${scope}`,async()=>{
    const h=harness(scope,()=>true);
    assert.equal(await (await h.send('./','navigate')).text(),html('old'));
    assert.equal(await h.values.get(scope+'__versions').text(),'["old"]');
    assert.ok(h.attempted[0].includes('?v=new'));
    assert.equal(h.attempted.includes(scope),false);
  });
}
