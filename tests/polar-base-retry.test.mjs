import test from 'node:test';
import assert from 'node:assert/strict';
import {PolarLayer} from '../styles/polar-layer.mjs';

async function fixture(t, failure, {asset='north-features.json',decodeImage}={}) {
  let now=0, id=0, paints=0, meshes=0;
  const jobs=new Map(),calls=[];
  t.mock.method(performance,'now',()=>now);
  t.mock.method(globalThis,'setTimeout',(callback,delay)=>{
    jobs.set(++id,{callback,at:now+delay});
    return id;
  });
  t.mock.method(globalThis,'clearTimeout',key=>jobs.delete(key));
  t.mock.method(globalThis,'fetch',async url=>{
    const name=url.pathname.split('/').at(-1);
    calls.push([name,now]);
    if(name===asset){
      const result=failure(calls.filter(([n])=>n===asset).length,now);
      if(result instanceof Error)throw result;
      if(result)return result;
    }
    if (decodeImage && name.endsWith('.png')) return new Response(new Uint8Array([1]));
    return Response.json(name.endsWith('features.json')?{water:[],iceShelves:[],runways:[],places:[]}:{});
  });
  const layer=new PolarLayer({data:new URL('https://fixture.invalid/'),units:()=> 'metric'});
  const gl={deleteBuffer(){},deleteTexture(){}};
  layer.upload=()=>({buffers:[++meshes]});
  if(decodeImage){
    const saved=Object.getOwnPropertyDescriptor(globalThis,'createImageBitmap');
    Object.defineProperty(globalThis,'createImageBitmap',{configurable:true,writable:true,value:decodeImage});
    t.after(()=>saved?Object.defineProperty(globalThis,'createImageBitmap',saved):delete globalThis.createImageBitmap);
    Object.assign(gl,{createTexture:()=>({}),bindTexture(){},texImage2D(){},texParameteri(){}});
  } else layer.image=async name=>layer.json(name);
  const flush=async()=>{for(let i=0;i<32;i++)await Promise.resolve();};
  const map={triggerRepaint(){paints++;}};
  layer.onAdd(map,gl);
  const view={north:[0,0,10,10],south:null};
  layer.syncBaseDemand(view);
  layer.loadCap('north');
  await flush();
  const cameraFrame = async (demand=view)=>{
    layer.syncBaseDemand(demand);
    if(demand?.north) layer.loadCap('north');
    layer.scheduleBaseRetry();
    await flush();
  };
  const to = async (time) => {
    assert.ok(time>=now);
    for(;;){
      const next=[...jobs].sort((a,b)=>a[1].at-b[1].at)[0];
      if(!next||next[1].at>time)break;
      jobs.delete(next[0]);now=next[1].at;
      const before=paints;next[1].callback();
      if(paints!==before&&layer.baseDemand?.north)await cameraFrame();
      await flush();
    }
    now=time;
  };
  return {layer,view,to,cameraFrame,calls,jobs,flush,map,gl,attempts:()=>calls.filter(([name])=>name===asset).map(([,at])=>at)};
}

test('base polar retry wakes a stationary renderer once without duplicating siblings',async t=>{
  const r=await fixture(t,n=>n===1?new Response(null,{status:503}):null);
  const original=r.layer.caps.north.disc;
  assert.equal(r.layer.caps.north.places,undefined);
  const timer=[...r.jobs.keys()][0];
  await r.cameraFrame();
  assert.deepEqual([...r.jobs.keys()],[timer]);
  await r.to(999);assert.deepEqual(r.attempts(),[0]);
  await r.to(1000);assert.deepEqual(r.attempts(),[0,1000]);
  assert.equal(r.layer.caps.north.disc,original);
  assert.deepEqual(r.layer.caps.north.places,[]);
  assert.equal(r.calls.filter(([name])=>!name.endsWith('features.json')).length,2);
  assert.equal(r.jobs.size,0);
});

test('base polar retry admission follows the visible cap and generation',async t=>{
  const r=await fixture(t,()=>new Response(null,{status:503}));
  await r.to(100);
  await r.cameraFrame({north:null,south:null});
  assert.equal(r.jobs.size,0);
  await r.to(500);
  await r.cameraFrame();
  assert.deepEqual(r.attempts(),[0]);
  await r.to(1000);assert.deepEqual(r.attempts(),[0,1000]);
  r.layer.onRemove();
  assert.equal(r.jobs.size,0);
  await r.to(10000);assert.deepEqual(r.attempts(),[0,1000]);
});

test('base polar retry respects Retry-After and stops at four transient attempts',async t=>{
  const r=await fixture(t,()=>new Response(null,{status:429,headers:{'Retry-After':'3'}}));
  await r.to(2999);assert.deepEqual(r.attempts(),[0]);
  await r.to(30000);assert.deepEqual(r.attempts(),[0,3000,6000,10000]);
  assert.equal(r.jobs.size,0);
});

for(const [name,failure] of [
  ['missing immutable file',()=>new Response(null,{status:404})],
  ['invalid JSON',()=>new Response('{no',{status:200})],
  ['invalid features schema',()=>Response.json({water:[],iceShelves:[]})]
])test('base polar retry does not repeat a '+name,async t=>{
  const r=await fixture(t,failure);
  await r.to(30000);
  await r.cameraFrame();
  assert.deepEqual(r.attempts(),[0]);
  assert.equal(r.jobs.size,0);
});

test('base polar fetch transport error can recover without recreating settled assets',async t=>{
  const r=await fixture(t,n=>n===1?new TypeError('connection dropped'):null);
  await r.to(1000);assert.deepEqual(r.attempts(),[0,1000]);
  assert.equal(r.calls.filter(([name])=>!name.endsWith('features.json')).length,2);
  assert.deepEqual(r.layer.caps.north.places,[]);
});

function interruptedBody() {
  const encoder=new TextEncoder();
  return new Response(new ReadableStream({
    start(controller){controller.enqueue(encoder.encode('partial'));},
    pull(controller){controller.error(new TypeError('connection dropped during body read'));}
  }),{status:200});
}

test('interrupted JSON body retries without reloading the settled siblings',async t=>{
  const r=await fixture(t,n=>n===1?interruptedBody():null);
  await r.to(1000);
  assert.deepEqual(r.attempts(),[0,1000]);
  assert.deepEqual(r.layer.caps.north.places,[]);
  assert.equal(r.calls.length,4);
  assert.equal(r.jobs.size,0);
});

test('interrupted image body retries without reloading index or features',async t=>{
  let bitmapCalls=0;
  const r=await fixture(t,n=>n===1?interruptedBody():null,{
    asset:'north-relief.png',decodeImage:async()=>{bitmapCalls++;return {close(){}};}
  });
  await r.to(1000);
  assert.deepEqual(r.attempts(),[0,1000]);
  assert.equal(bitmapCalls,1);
  assert.ok(r.layer.caps.north.relief);
  assert.equal(r.calls.length,4);
  assert.equal(r.jobs.size,0);
});

test('image decoding TypeError is not a transport error',async t=>{
  const r=await fixture(t,()=>null,{
    asset:'north-relief.png',decodeImage:async()=>{throw new TypeError('cannot decode image');}
  });
  await r.to(30000);
  await r.cameraFrame();
  assert.deepEqual(r.attempts(),[0]);
  assert.equal(r.layer.caps.north.relief,undefined);
  assert.equal(r.jobs.size,0);
});

test('a replacement layer generation does not inherit a queued fetch from the old view',async t=>{
  const r=await fixture(t,()=>null);
  const {layer,map,gl}=r;
  layer.onRemove();layer.onAdd(map,gl);
  layer.syncBaseDemand(r.view);
  layer.loadCap('north'); // queued in microtasks, not sent yet
  layer.onRemove();layer.onAdd(map,gl);
  await r.flush();
  assert.deepEqual(r.attempts(),[0]);
  assert.equal(r.calls.length,3);
  assert.equal(r.jobs.size,0);
});
