import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../styles/sw.js',import.meta.url),'utf8');
function setup(scope='https://atlas.invalid/maps/', {limit=8, fail, now=0}={}) {
  const shell=new Map(), fonts=new Map(), foreign=new Map(), attempts=[], victims=[];
  let reads, deletion;
  const key=x=>typeof x==='string'?x:x.url;
  const validFont=i=>new URL('fonts/rare-han-v1/'+(512+i).toString(16)+'.woff2',scope).href;
  for(let i=0;i<12;i++)fonts.set(validFont(i),new Response('slice'+i));
  const index=new URL('fonts/rare-han-v1/index.json',scope).href;
  const major=new URL('fonts/atlas-cjk-tc-v1.woff2',scope).href;
  const outside='https://atlas.invalid/outside/fonts/rare-han-v1/200.woff2';
  fonts.set(index,new Response('index'));fonts.set(major,new Response('full'));fonts.set(outside,new Response('other'));
  foreign.set('https://atlas.invalid/other',new Response('foreign'));
  const get=rows=>({match:async k=>rows.get(key(k))?.clone(),keys:async()=>{if(rows===fonts&&reads?.step==='keys')await reads.pending;return [...rows.keys()].map(url=>new Request(url));},delete:async k=>{victims.push(key(k));if(rows===fonts&&deletion)await deletion;return rows.delete(key(k))},put:async(k,r)=>{
    if(rows===shell){attempts.push(key(k));if(fail)throw new DOMException('write refused',fail);if(fonts.size>limit)throw new DOMException('full','QuotaExceededError');}
    rows.set(key(k),r.clone());
  }});
  const cache=get(shell),cacheApi={keys:async()=>['atlas-shell-153','atlas-label-fonts-v1','other'],open:async n=>{
    if(n==='atlas-label-fonts-v1'&&reads?.step==='open')await reads.pending;
    return n==='atlas-label-fonts-v1'?get(fonts):n==='other'?get(foreign):cache;
  }};
  const context=vm.createContext({URL,Response,Headers,Request,AbortController,DOMException,setTimeout,clearTimeout,Date:{now:()=>now},location:{origin:new URL(scope).origin},caches:cacheApi,self:{registration:{scope},addEventListener:()=>{}}});
  vm.runInContext(source+'\nthis.required=putRequiredShell; this.serializeFont=mutateFontCache;',context);
  return {holdDeletion:pending=>{deletion=pending;},holdRead:(step,pending)=>{reads={step,pending};},stallFont:fn=>context.serializeFont(fn),put:(deadline=Infinity)=>context.required(cache,scope+'app.mjs?v=B',new Response('B'),deadline),shell,fonts,foreign,attempts,victims,index,major,outside,validFont};
}
for(const scope of ['https://atlas.invalid/','https://atlas.invalid/maps/']){
  test('quota reclaims bounded same-scope slices before required write '+scope,async()=>{
    const h=setup(scope,{limit:8});await h.put();
    assert.equal(await h.shell.get(scope+'app.mjs?v=B').text(),'B');
    assert.equal(h.victims.length,8);assert.deepEqual(h.victims,Array.from({length:8},(_,i)=>h.validFont(i)));
    assert(h.fonts.has(h.index)&&h.fonts.has(h.major)&&h.fonts.has(h.outside));assert.equal(h.foreign.size,1);
  });
  test('non-quota write failure never evicts '+scope,async()=>{
    const h=setup(scope,{fail:'InvalidStateError'});await assert.rejects(h.put(),{name:'InvalidStateError'});assert.equal(h.victims.length,0);assert.equal(h.attempts.length,1);
  });
  test('failure after optional reclamation retains indexes and foreign cache '+scope,async()=>{
    const h=setup(scope,{limit:0});await assert.rejects(h.put(),{name:'QuotaExceededError'});assert(h.fonts.has(h.index)&&h.fonts.has(h.outside));assert.equal(h.victims.at(-1),h.major);assert.equal(h.shell.size,0);assert.equal(h.foreign.size,1);
  });
  test('no eligible optional victims does not change failure semantics '+scope,async()=>{
    const h=setup(scope,{limit:0});for(const k of [...h.fonts.keys()])if(k!==h.index&&k!==h.outside)h.fonts.delete(k);
    await assert.rejects(h.put(),{name:'QuotaExceededError'});assert.equal(h.attempts.length,1);assert.equal(h.victims.length,0);
  });
  test('expired deadline does not evict '+scope,async()=>{
    const h=setup(scope,{limit:0,now:50});await assert.rejects(h.put(40),{name:'QuotaExceededError'});assert.equal(h.victims.length,0);
  });
}

for(const scope of ['https://atlas.invalid/','https://atlas.invalid/maps/']){
  test('stalled optional mutation cannot delay required-write fallback '+scope,async()=>{
    const h=setup(scope,{limit:8,now:0});
    let release;
    const stall=new Promise(resolve=>{release=resolve;});
    const queued=h.stallFont(()=>stall);
    let watchdog;
    try {
      await assert.rejects(Promise.race([
        h.put(20),
        new Promise((_,reject)=>{watchdog=setTimeout(()=>reject(new Error('Recovery never fell back')),500);}),
      ]),{name:'QuotaExceededError'});
      assert.deepEqual(h.victims,[]);
      assert.equal(h.attempts.length,1);
    } finally {
      clearTimeout(watchdog);
      release();
      await queued;
    }
    // Flush the serialized queue. The expired recovery must not have left work in it.
    await h.stallFont(()=>{});
    assert.deepEqual(h.victims,[]);
    assert.equal(h.attempts.length,1);
    await h.put();
    assert.equal(await h.shell.get(scope+'app.mjs?v=B').text(),'B');
  });
}

for(const step of ['open','keys']){
  test('stalled optional cache '+step+' respects the recovery deadline',async()=>{
    const h=setup('https://atlas.invalid/maps/',{limit:8,now:0});
    let release;
    const stalled=new Promise(resolve=>{release=resolve;});
    h.holdRead(step,stalled);
    let watchdog;
    try {
      await assert.rejects(Promise.race([
        h.put(20),
        new Promise((_,reject)=>{watchdog=setTimeout(()=>reject(new Error('Recovery never fell back')),500);}),
      ]),{name:'QuotaExceededError'});
    } finally {
      clearTimeout(watchdog);
      release();
    }
    await h.stallFont(()=>{});
    assert.deepEqual(h.victims,[]);
    assert.equal(h.attempts.length,1);
    await h.put();
    assert.equal(await h.shell.get('https://atlas.invalid/maps/app.mjs?v=B').text(),'B');
  });
}

test('stalled optional font deletion returns without starting a later eviction or write',async()=>{
  const h=setup('https://atlas.invalid/maps/',{limit:8,now:0});
  let release;
  const stalled=new Promise(resolve=>{release=resolve;});
  h.holdDeletion(stalled);
  let watchdog;
  try {
    await assert.rejects(Promise.race([
      h.put(20),
      new Promise((_,reject)=>{watchdog=setTimeout(()=>reject(new Error('Recovery never fell back')),500);}),
    ]),{name:'QuotaExceededError'});
    assert.deepEqual(h.victims,[h.validFont(0)]);
    assert.equal(h.attempts.length,2);
    let laneReleased=false;
    const queued=h.stallFont(()=>{laneReleased=true;});
    await new Promise(resolve=>setTimeout(resolve,0));
    assert.equal(laneReleased,false);
    release();
    await queued;
    assert.deepEqual(h.victims,[h.validFont(0)]);
    assert.equal(h.attempts.length,2);
    await h.put();
    assert.equal(await h.shell.get('https://atlas.invalid/maps/app.mjs?v=B').text(),'B');
  } finally {
    clearTimeout(watchdog);
    release();
  }
});
