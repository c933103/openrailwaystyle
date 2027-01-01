import test from 'node:test';
import assert from 'node:assert/strict';
import {createTrackCounter} from '../styles/track-work.mjs';
import {installLabelProtocols} from '../styles/tile-labels.mjs';
import encode from 'vt-pbf';
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
const input=y=>({tiles:[{dx:0,dy:0,data:new ArrayBuffer(16)}],areas:[],stations:[],y});
function workers(){
 const instances=[],messages=[];
 const create=()=>{const w={terminate(){w.terminated=true;},postMessage(message,transfer){messages.push({worker:w,message:structuredClone(message,{transfer})});}};instances.push(w);return w;};
 const respond=(item=messages.at(-1))=>item.worker.onmessage({data:{id:item.message.id,result:{extent:4096,points:[{tracks:item.message.y}]}}});
 return {create,instances,messages,respond};
}
test('panning away drops queued counts and terminates the sole running worker',async()=>{
 const w=workers(),buffers=[],count=createTrackCounter(async(x,y)=>{const i=input(y);buffers.push(i.tiles[0].data);return i;},w.create);
 const controllers=Array.from({length:12},()=>new AbortController());
 const tasks=controllers.map((c,i)=>count(i,i,c.signal));const settled=Promise.allSettled(tasks);
 await tick();assert.equal(w.messages.length,1,'only one set of private buffers enters the worker');
 assert.ok(buffers.every(b=>b.byteLength===16),'originals remain reusable');
 controllers.forEach(c=>c.abort());const outcomes=await settled;
 assert.ok(outcomes.every(o=>o.status==='rejected'&&o.reason.name==='AbortError'));assert.equal(w.instances[0].terminated,true);assert.equal(w.messages.length,1,'cancelled queue entries never get copied or counted');
 const next=count(20,20,new AbortController().signal);await tick();assert.equal(w.instances.length,2);w.respond();assert.equal((await next).points[0].tracks,20);
});
test('one cancelled consumer does not cancel a shared count or its completed cache',async()=>{
 const w=workers(),a=new AbortController(),b=new AbortController();let loads=0;
 const count=createTrackCounter(async(x,y)=>{loads++;return input(y);},w.create);
 const first=count(1,2,a.signal);const rejected=assert.rejects(first,{name:'AbortError'}),second=count(1,2,b.signal);
 await tick();a.abort();await rejected;assert.equal(w.instances[0].terminated,undefined);assert.equal(loads,1);w.respond();const result=await second;
 assert.equal(await count(1,2,new AbortController().signal),result);assert.equal(loads,1);
});
test('unfinished counts remain shared when the completed-result cache is full',async()=>{
 const w=workers();let loads=0;const count=createTrackCounter(async(x,y)=>{loads++;return input(y);},w.create,{maxResults:1});
 const signal=new AbortController().signal,a=count(0,0,signal),b=count(1,1,signal);await tick();const again=count(0,0,signal);
 assert.equal(loads,2);w.respond(w.messages[0]);await a;await tick();w.respond();await b;assert.deepEqual(await again,await a);
});
test('last cancelled count aborts its four active downloads and discards five queued tiles, but one reader keeps all work alive',async()=>{
 const protocols={},previous=globalThis.Worker;let calls=0,aborted=0,adapters;
 const a=new AbortController(),b=new AbortController();
 globalThis.Worker=class {constructor(){throw new Error('cancelled downloads must not create a worker');}};
 try{
  adapters=installLabelProtocols({addProtocol:(n,f)=>protocols[n]=f},{},async(url,{signal})=>{calls++;return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{aborted++;reject(new DOMException('Aborted','AbortError'));},{once:true}));});
  const url='atlastracks://14/8192/8192';
  const first=protocols.atlastracks({url},{signal:a.signal}),second=protocols.atlastracks({url},{signal:b.signal});
  const outcomes=Promise.allSettled([first,second]);
  await tick();assert.equal(calls,4,'the provider receives four requests, not a burst of nine');
  assert.equal(adapters.requestStats().queued,5,'the other five railway inputs are retained, not dropped');
  a.abort();await tick();assert.equal(aborted,0,'one remaining consumer keeps the work alive');
  assert.equal(adapters.requestStats().queued,5);
  b.abort();const settled=await outcomes;await tick();
  assert.ok(settled.every(outcome=>outcome.status==='rejected'&&outcome.reason.name==='AbortError'));
  assert.equal(aborted,4);assert.equal(calls,4,'cancelled queued inputs never reach the provider');
  assert.equal(adapters.requestStats().queued,0);assert.equal(adapters.requestStats().active,0);
 }finally{a.abort();b.abort();adapters?.dispose();globalThis.Worker=previous;}
});


const fixtureRailTile=(()=>{
 const b=encode.fromGeojsonVt({railway_line_high:{features:[{type:2,geometry:[[[0,2048],[4096,2048]]],tags:{id:'fixture'}}]}},{version:2,extent:4096});
 return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
})();
const fixtureStationTile=(()=>{
 const b=encode.fromGeojsonVt({
  standard_railway_text_stations:{features:[{type:1,geometry:[[2048,2048]],tags:{id:'s1',name:'Example',station:'train'}}]},
  standard_railway_grouped_station_areas:{features:[{type:3,geometry:[[[0,1900],[4096,1900],[4096,2200],[0,2200],[0,1900]]],tags:{id:'a1'}}]}
 },{version:2,extent:4096});
 return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
})();
async function measureAmplification(views,{empty=false,withStations=false}={}){
 const protocols={},requests=[],inputs=[],transfers=[];let active=0,peak=0,adapters;const previous=globalThis.Worker;
 globalThis.Worker=class{terminate(){} postMessage(message,transfer){transfers.push({count:transfer.length,bytes:transfer.reduce((n,b)=>n+b.byteLength,0)});inputs.push(structuredClone(message,{transfer}));queueMicrotask(()=>this.onmessage?.({data:{id:message.id,result:{extent:4096,points:[]}}}));}};
 try{
  const data=empty?new ArrayBuffer(0):fixtureRailTile;
  adapters=installLabelProtocols({addProtocol:(n,f)=>protocols[n]=f},{},async(url,{signal}={})=>{
   signal?.throwIfAborted?.();requests.push(url);active++;peak=Math.max(peak,active);await tick();active--;
   const layers=new URL(url).pathname.split('/')[1].split(',');
   assert.ok(layers.length>1,'the fixture must exercise physical composite URLs');
   return {ok:true,status:200,arrayBuffer:async()=>layers.includes('railway_line_high')?data.slice(0):withStations?fixtureStationTile.slice(0):new ArrayBuffer(0)};
  },{tileRetries:[]});
  const req=([x,y])=>protocols.atlastracks({url:`atlastracks://14/${x}/${y}`},{signal:new AbortController().signal});
  const totals=[];for(const view of views){await Promise.all(view.map(req));totals.push(requests.length);}
  return {totals,peak,unique:new Set(requests).size,inputs,transfers,stats:adapters.requestStats()};
 }finally{adapters?.dispose();globalThis.Worker=previous;}
}
test('z14 track-count request amplification is measured and deduplicated',async()=>{
 const one=await measureAmplification([[[8192,8192]]]);
 assert.deepEqual(one.totals,[18]);assert.equal(one.unique,18);assert.equal(one.peak,4);
 const halo=Array.from({length:9},(_,i)=>[i%3-1,Math.floor(i/3)-1]);
 const assertHalo=list=>assert.deepEqual(list.map(({dx,dy})=>[dx,dy]),halo,'retain all nine logical neighbour inputs');
 for(const list of [one.inputs[0].tiles,one.inputs[0].areas,one.inputs[0].stations])assertHalo(list);
 assert.ok(one.inputs[0].tiles.every(t=>t.data.byteLength>0),'nonempty tracks must exercise station dependencies');
 const first=[[8192,8192],[8193,8192],[8192,8193],[8193,8193]],east=[[8193,8192],[8194,8192],[8193,8193],[8194,8193]];
 const dense=await measureAmplification([first,east]);
 assert.deepEqual(dense.totals,[32,40],'108 logical candidates share 32 physical tiles; east pan adds eight');assert.equal(dense.unique,40);assert.equal(dense.peak,4);
 assert.equal(dense.inputs.length,6,'overlapping views reuse completed counts');
 for(const input of dense.inputs)for(const list of [input.tiles,input.areas,input.stations])assertHalo(list);
 const blank=await measureAmplification([first,east],{empty:true});
 assert.deepEqual(blank.totals,[16,20],'blank 2x2 skips station halos; east pan adds four');assert.equal(blank.peak,4);
 assert.deepEqual(blank.inputs,[],'no worker jobs on an empty pan and return');
 assert.deepEqual(blank.transfers,[],'no private copies of empty buffers');
});

test('one raw composite station buffer crosses the worker boundary per halo coordinate',async()=>{
 const source=await measureAmplification([[[8192,8192]]],{withStations:true});
 const [job]=source.inputs;
 assert.equal(job.areas.length,9);
 assert.equal(job.stations.length,9);
 assert.equal(source.transfers[0].count,18,
  'nine rail and nine unlocalized composite station buffers, not 27 separate transfers');
 assert.equal(source.stats.cacheHits+source.stats.coalesced,0,
  'the two consumers must not create duplicate internal pool readers');
 for(let i=0;i<9;i++)assert.equal(job.areas[i].data,job.stations[i].data,
  'structured transfer should retain raw buffer identity across logical layer views');
 const unique=new Set(job.tiles.concat(job.areas,job.stations).map(i=>i.data));
 assert.equal(source.transfers[0].bytes,[...unique].reduce((n,b)=>n+b.byteLength,0));
 assert.equal(source.transfers[0].bytes,9*(fixtureRailTile.byteLength+fixtureStationTile.byteLength));
});

test('shared inputs are privately copied per job; independently owned equal bytes stay independent',async()=>{
 const w=workers(),signal=new AbortController().signal,original=new Uint8Array([1,2,3]).buffer;
 const equalButDistinct=original.slice(0);
 const tile=(data)=>({dx:0,dy:0,data});
 const count=createTrackCounter(async(x,y)=>({
  tiles:[tile(original)],areas:[tile(original)],stations:[tile(x===0?original:equalButDistinct)],y
 }),w.create);
 const first=count(0,10,signal); await tick();
 const firstMessage=w.messages[0].message;
 assert.equal(firstMessage.tiles[0].data,firstMessage.areas[0].data);
 assert.equal(firstMessage.areas[0].data,firstMessage.stations[0].data);
 assert.deepEqual([...new Uint8Array(original)],[1,2,3],'the request-pool original must not be transferred');
 w.respond(w.messages[0]); await first;
 const second=count(1,10,signal); await tick();
 const secondMessage=w.messages[1].message;
 assert.equal(secondMessage.tiles[0].data,secondMessage.areas[0].data);
 assert.notEqual(secondMessage.tiles[0].data,firstMessage.tiles[0].data);
 assert.notEqual(secondMessage.areas[0].data,secondMessage.stations[0].data);
 assert.deepEqual([...new Uint8Array(secondMessage.stations[0].data)],[1,2,3]);
 w.respond(w.messages[1]); await second;
});
test('atlastracks preserves complete bytes and adds only the partial flag for both kinds of missing input',async()=>{
 const protocols={},calls=new Map(),previous=globalThis.Worker;let adapters,seen=0;
 globalThis.Worker=class{
  terminate(){}
  postMessage(message){seen++;queueMicrotask(()=>this.onmessage({data:{id:message.id,result:{extent:4096,points:[{x:25,y:35,tracks:2}]}}}));}
 };
 try{
  adapters=installLabelProtocols({addProtocol:(n,f)=>protocols[n]=f},{},async url=>{
   const path=new URL(url).pathname, rails=path.includes('railway_line_high');
   const n=(calls.get(path)||0)+1;calls.set(path,n);
   const status=!rails&&path.endsWith('/8192/8192')&&n===1?503
    :!rails&&path.endsWith('/8200/8200')?404:200;
   return new Response(status===200?(rails?fixtureRailTile.slice(0):new ArrayBuffer(0)):null,{status});
  },{tileRetries:[]});
  const get=(x,y)=>protocols.atlastracks({url:`atlastracks://14/${x}/${y}`},new AbortController());
  const partial=await get(8192,8192);assert.equal(partial.atlasCoverage,'retryable-partial');
  const fixed=await get(8192,8192);assert.equal(fixed.atlasCoverage,'complete');
  const expected=tags=>{
   const b=encode.fromGeojsonVt({atlas_track_counts:{features:[{type:1,geometry:[[25,35]],tags}]}},{version:2,extent:4096});
   return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
  };
  assert.deepEqual(fixed.data,expected({tracks:2}));
  assert.deepEqual(partial.data,expected({tracks:2,partial:true}));
  const cached=await get(8192,8192);assert.deepEqual(cached,fixed);assert.equal(seen,2);
  const permanent=await get(8200,8200);assert.equal(permanent.atlasCoverage,'partial');
  assert.deepEqual(permanent.data,partial.data);
  const checked=[...calls].filter(([path,n])=>n>1);
  assert.equal(checked.length,1,'only the transiently failed input was fetched a second time');
  assert.ok(checked[0][0].endsWith('/8192/8192'));
 }finally{adapters?.dispose();globalThis.Worker=previous;}
});
