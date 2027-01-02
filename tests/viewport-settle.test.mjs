import test from 'node:test';
import assert from 'node:assert/strict';
import encode from 'vt-pbf';
import {waitForViewport} from '../styles/viewport-settle.mjs';
import {installLabelProtocols} from '../styles/tile-labels.mjs';
import {installBathymetry} from '../styles/bathymetry.mjs';
const flush = async () => { for(let i=0;i<12;i++) await Promise.resolve(); };

test('idle views need no timer; moving views recheck until settled', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let moving = false, done = 0;
  await waitForViewport(new AbortController().signal, () => moving);
  moving = true;
  const task = waitForViewport(new AbortController().signal, () => moving).then(() => done++);
  t.mock.timers.tick(120); await flush(); assert.equal(done, 0);
  moving = false;
  t.mock.timers.tick(119); await flush(); assert.equal(done, 0);
  t.mock.timers.tick(1); await task; assert.equal(done, 1);
});
test('cancellation during the gate prevents later work', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const c = new AbortController(); let done = false;
  const task = waitForViewport(c.signal, () => true).then(() => { done=true; });
  const rejected = assert.rejects(task, {name:'AbortError'});
  c.abort(); await rejected; t.mock.timers.tick(1000); assert.equal(done,false);
  assert.throws(() => waitForViewport(c.signal), {name:'AbortError'});
});
for (const hasPayload of [false,true]) test('moving track requests share the gate; primary vectors stay immediate, payload: '+hasPayload, async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let requests=0, workers=0, moving=true;
  const previous=globalThis.Worker;
  globalThis.Worker=class { constructor(){workers++;} terminate(){} postMessage(message){queueMicrotask(()=>this.onmessage({data:{id:message.id,result:{extent:4096,points:[]}}}));} };
  t.after(()=>{globalThis.Worker=previous;});
  const protocols={};
  const rail=encode.fromGeojsonVt({railway_line_high:{features:[]}},{version:2,extent:4096});
  const adapter=installLabelProtocols({addProtocol:(id,fn)=>protocols[id]=fn},{},async url=>{
    requests++;
    return new Response(hasPayload&&url.includes('railway_line_high')?rail:new ArrayBuffer(0));
  },{isMoving:()=>moving});
  t.after(()=>adapter.dispose());
  const a=new AbortController(), b=new AbortController();
  const first=protocols.atlastracks({url:'atlastracks://14/8192/8192'},a);
  const rejected=assert.rejects(first,{name:'AbortError'});
  const second=protocols.atlastracks({url:'atlastracks://14/8192/8192'},b);
  await flush(); assert.equal(requests,0); assert.equal(workers,0);
  await protocols.atlasrail({url:'atlasrail://https://fixture.test/0/0/0'},new AbortController());
  assert.equal(requests,1,'ordinary vector load bypasses optional gate');
  a.abort(); await rejected; assert.equal(requests,1);
  moving=false; t.mock.timers.tick(120); await second;
  assert.equal(requests,hasPayload?19:10,'all nine rail inputs; station inputs only for nonzero bytes');
  assert.equal(workers,hasPayload?1:0);
});
test('cancelled moving bathymetry creates no worker and fetches nothing', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let handler, requests=0,workers=0;
  const original=[globalThis.Worker,globalThis.OffscreenCanvas];
  globalThis.Worker=class {};globalThis.OffscreenCanvas=class {};
  t.after(()=>{[globalThis.Worker,globalThis.OffscreenCanvas]=original;});
  installBathymetry({addProtocol:(id,fn)=>handler=fn},{getDemTile:()=>requests++},{isMoving:()=>true,waterTile:()=>requests++,readTile:()=>{},createWorker:()=>{workers++;return {};}});
  const c=new AbortController(), task=handler({url:'atlas-depth://10/0/0'},c);
  const rejected=assert.rejects(task,{name:'AbortError'}); await flush();
  assert.equal(requests,0);assert.equal(workers,0);
  c.abort(); await rejected;t.mock.timers.tick(1000);
  assert.equal(requests,0);assert.equal(workers,0);
});
test('a failed movement check rejects and releases its scheduled work', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let checks=0;
  const task=waitForViewport(new AbortController().signal,()=>{if(++checks>1)throw new Error('fixture movement failure');return true;});
  const rejected=assert.rejects(task,/fixture movement failure/);
  t.mock.timers.tick(120); await rejected; t.mock.timers.tick(1000);
  assert.equal(checks,2);
});
test('last cancelled track subscriber prevents every halo download', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const previous=globalThis.Worker;let requests=0;
  globalThis.Worker=class {constructor(){throw new Error('cancelled work must not create a worker');}};
  t.after(()=>{globalThis.Worker=previous;});
  const protocols={};
  const adapter=installLabelProtocols({addProtocol:(id,fn)=>protocols[id]=fn},{},async()=>{requests++;throw new Error('unexpected download');},{isMoving:()=>true});
  t.after(()=>adapter.dispose());
  const c=new AbortController(), task=protocols.atlastracks({url:'atlastracks://14/8192/8192'},c);
  const rejected=assert.rejects(task,{name:'AbortError'});await flush();c.abort();await rejected;
  t.mock.timers.tick(1000);await flush();assert.equal(requests,0);
});

test('terrain movement messages are per manager, deduplicated and cleared on removal', async () => {
  const {bindTerrainViewport}=await import('../styles/viewport-settle.mjs');
  const listeners=new Map(),messages=[];let moving=false;
  const map={on:(name,fn)=>listeners.set(name,fn),off:(name)=>listeners.delete(name),isMoving:()=>moving,isZooming:()=>false};
  bindTerrainViewport(map,{manager:{managerId:7,actor:{dest:{postMessage:m=>messages.push(m)}}}});
  moving=true;listeners.get('movestart')();listeners.get('zoomstart')();
  listeners.get('remove')();
  assert.deepEqual(messages.map(m=>m.moving),[false,true,false]);
  assert.ok(messages.every(m=>m.managerId===7&&m.type==='atlas-viewport'));
  assert.equal(listeners.size,0);
});

test('cancellation after settlement but before the continuation still starts no bathymetry work',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 let handler,moving=true,calls=0;
 installBathymetry({addProtocol:(id,fn)=>handler=fn},{getDemTile:()=>calls++},{isMoving:()=>moving,waterTile:()=>calls++,readTile:()=>{},createWorker:()=>{calls++;return {};}});
 const c=new AbortController(),task=handler({url:'atlas-depth://10/0/0'},c);
 const rejected=assert.rejects(task,{name:'AbortError'});
 moving=false;t.mock.timers.tick(120);c.abort();await rejected;assert.equal(calls,0);
});

for (const cancel of [false,true]) test('late rail responses cannot start optional station reads in a new drag; cancel: '+cancel, async t=>{
  const {setImmediate:turn}=await import('node:timers/promises');
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const protocols={},rails=[],stations=[];
  let moving=false,release,workers=0;
  const pending=new Promise(resolve=>{release=resolve;});
  const bytes=encode.fromGeojsonVt({railway_line_high:{features:[]}},{version:2,extent:4096});
  const prev=globalThis.Worker;
  globalThis.Worker=class {constructor(){workers++;}terminate(){}
    postMessage(msg){queueMicrotask(()=>this.onmessage({data:{id:msg.id,result:{extent:4096,points:[]}}}));}};
  const handle=installLabelProtocols({addProtocol:(k,f)=>protocols[k]=f},{},async url=>{
    if(url.includes('railway_line_high')){
      rails.push(url);if(rails.length===1)await pending;
      return new Response(bytes);
    }
    stations.push(url);return new Response(new ArrayBuffer(0));
  },{isMoving:()=>moving,tileRetries:[]});
  t.after(()=>{release();handle.dispose();globalThis.Worker=prev;});
  const control=new AbortController(), other=new AbortController();
  const request={url:'atlastracks://14/8192/8192'};
  const result=protocols.atlastracks(request,control);
  const cancelled=assert.rejects(protocols.atlastracks(request,other),{name:'AbortError'});
  const failed=cancel?assert.rejects(result,{name:'AbortError'}):result;
  await turn();assert.equal(rails.length,9);assert.equal(stations.length,0);
  moving=true;release();other.abort();await cancelled;await turn();
  t.mock.timers.tick(6000);await turn();
  assert.equal(stations.length,0,'movement resumed while the rail input was pending');
  assert.equal(workers,0);
  if(cancel)control.abort();
  moving=false;t.mock.timers.tick(120);await failed;await turn();
  assert.equal(stations.length,cancel?0:9);
  assert.equal(workers,cancel?0:1);
});
