import test from 'node:test';
import assert from 'node:assert/strict';
import encode from 'vt-pbf';
import {installLabelProtocols,readTile} from '../styles/tile-labels.mjs';
import {countTile} from '../styles/track-tiles.mjs';

const rail='railway_line_high', station='standard_railway_text_stations', area='standard_railway_grouped_station_areas';
const bytes=layers=>{
 const b=encode.fromGeojsonVt(Object.fromEntries(Object.entries(layers).map(([name,features])=>[name,{features}])),{version:2,extent:4096});
 return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
};
const way=(id,y)=>({type:2,tags:{id,feature:'rail'},geometry:[[[-64,y],[2048,y],[4160,y]]]});
const rails=bytes({[rail]:[way('a',2000),way('b',2008)]});
const stations=bytes({
 [station]:[{type:1,tags:{id:'node-1',name:'Alpha',feature:'station',station:'train'},geometry:[[2048,2000]]}],
 [area]:[{type:3,tags:{id:'relation-1'},geometry:[[[0,1900],[4096,1900],[4096,2100],[0,2100],[0,1900]]]}],
});
// At 70° N two parallel tracks 25 m apart can lie outside one another's
// tile buffers. The eastern tile repeats the western line in its margin.
const edgeWay=(id,x)=>({type:2,tags:{id,feature:'rail'},geometry:[[[x,-65],[x,2048],[x,4160]]]});
const westRails=bytes({[rail]:[edgeWay('west',4089)]});
const eastRails=bytes({[rail]:[edgeWay('west',-7),edgeWay('east',115)]});
async function measure(failure, errorStatus=503){
 const seam=failure==='seam', y=seam?3666:8192;
 const protocols={}, calls=[], counts=[], were=globalThis.Worker;
 let recovered=false, adapters;
 globalThis.Worker=class{
  terminate(){}
  postMessage(message,transfer){
   const job=structuredClone(message,{transfer});
   counts.push([job.tiles.length,job.stations.length]);
   queueMicrotask(()=>this.onmessage({data:{id:job.id,result:countTile(job,job.y)}}));
  }
 };
 try{
  adapters=installLabelProtocols({addProtocol:(n,f)=>protocols[n]=f},{},async(url,{signal})=>{
   signal.throwIfAborted();
   const p=new URL(url).pathname;
   const layers=p.split('/')[1].split(',');
   const center=p.endsWith('/14/8192/'+y);
   const east=p.endsWith('/14/8193/'+y);
   const line=layers.includes(rail);
   assert.ok(line||layers.includes(station),'Only fixture railway or station requests are permitted');
   const failed=!recovered&&((failure==='station'&&center&&!line)||((seam||failure==='rail-neighbour'||failure==='empty-rail-neighbour')&&east&&line));
   let payload=new ArrayBuffer(0);
   if(seam){
     if(line&&center)payload=westRails;
     if(line&&east)payload=eastRails;
   }else if(center&&!['blank','empty-rail-neighbour'].includes(failure))payload=line?rails:stations;
   calls.push([p,failed?errorStatus:200]);
   return {status:failed?errorStatus:200,ok:!failed,headers:new Headers(),arrayBuffer:async()=>payload.slice(0)};
  },{tileRetries:[]});
  const load=async()=>{
   const {data}=await protocols.atlastracks({url:'atlastracks://14/8192/'+y},{signal:new AbortController().signal});
   const layer=readTile(data).layers.atlas_track_counts;
   return Array.from({length:layer?.length??0},(_,i)=>layer.feature(i).properties);
  };
  const first=await load(), firstCount=calls.length;
  recovered=true;
  const second=await load(), repeatCount=calls.length-firstCount;
  const third=await load();
  return {first,second,third,firstCount,repeatCount,finalCount:calls.length,counts,failed:calls.filter(([,s])=>s===errorStatus).length};
 }finally{adapters?.dispose();globalThis.Worker=were;}
}

test('a failed station input keeps useful current counts but does not poison the next tile request',async()=>{
 const m=await measure('station');
 assert.ok(m.first.every(p=>p.partial===true));
 assert.ok(m.second.every(p=>!('partial' in p)));
 assert.ok(m.first.some(p=>p.tracks===2)&&!m.first.some(p=>p.station),'running counts remain available on the degraded frame');
 assert.deepEqual(m.second.map(p=>[p.tracks,p.station]),[[2,true]],'the next request sees the recovered station badge');
 assert.deepEqual(m.third,m.second);
 assert.deepEqual([m.failed,m.firstCount,m.repeatCount,m.finalCount],[1,18,1,19],'only the failed physical input is reacquired');
 assert.deepEqual(m.counts,[[9,8],[9,9]]);
});

test('a missing railway neighbour is not proof of a permanently empty track halo',async()=>{
 const m=await measure('empty-rail-neighbour');
 assert.deepEqual([m.first,m.second,m.third],[[],[],[]]);
 assert.deepEqual([m.failed,m.firstCount,m.repeatCount,m.finalCount],[1,9,1,10]);
 assert.deepEqual(m.counts,[[8,0]],'only the incomplete halo goes to the worker; the successful retry proves emptiness');
});

test('complete occupied and legitimately empty results still cache without provider traffic',async()=>{
 const occupied=await measure(null), empty=await measure('blank');
 assert.deepEqual(occupied.first.map(p=>[p.tracks,p.station]),[[2,true]]);
 assert.deepEqual(occupied.second,occupied.first);
 assert.equal(occupied.repeatCount,0);
 assert.deepEqual(occupied.counts,[[9,9]]);
 assert.deepEqual(empty.first,[]);
 assert.equal(empty.repeatCount,0);
 assert.deepEqual(empty.counts,[],'the whole empty view skips worker dispatch');
});

test('an incomplete track count changes from provisional one to complete two after the neighbour returns',async()=>{
 const m=await measure('seam');
 assert.deepEqual(m.first,[{tracks:1,partial:true}]);
 assert.deepEqual(m.second,[{tracks:2}]);
 assert.deepEqual(m.third,m.second);
 assert.equal(m.failed,1);
 assert.equal(m.repeatCount,1);
});
for(const status of [403,503])test('station counts mark a missing railway neighbour even when the number is unchanged, HTTP '+status,async()=>{
 const m=await measure('rail-neighbour',status);
 assert.deepEqual(m.first,[{tracks:2,station:true,partial:true}]);
 assert.deepEqual(m.second,[{tracks:2,station:true}]);
 assert.deepEqual(m.third,m.second);
 assert.equal(m.failed,1);
});

test('a complete empty rail halo needs no worker, even if the worker asset is unavailable', async () => {
 const protocols={}, requests=[], saved=globalThis.Worker;
 let workers=0,adapters;
 globalThis.Worker=class { constructor(){workers++;throw Error('unexpected worker on a blank view');} };
 try {
  adapters=installLabelProtocols({addProtocol:(n,fn)=>protocols[n]=fn},{},async url=>{
   requests.push(new URL(url).pathname);
   return new Response(new ArrayBuffer(0));
  },{tileRetries:[]});
  const load=(x,y,controller=new AbortController())=>protocols.atlastracks({url:`atlastracks://14/${x}/${y}`},controller);
  const expected=bytes({atlas_track_counts:[]});
  for (const [x,y] of [[7021,4000],[0,7777],[15612,13000]]) {
   const start=requests.length;
   const cancelled=new AbortController();
   const aborted=assert.rejects(load(x,y,cancelled),{name:'AbortError'});
   const first=load(x,y);
   cancelled.abort();
   await aborted;
   for (const result of [await first,await load(x,y)]) {
    assert.equal(result.atlasCoverage,'complete');
    assert.deepEqual(result.data,expected);
   }
   assert.equal(requests.length-start,9);
  }
  assert.ok(requests.every(path=>path.includes(rail)));
  assert.equal(workers,0);
 }finally{adapters?.dispose();globalThis.Worker=saved;}
});

test('nonempty bytes only in a neighbour still require worker decoding and station inputs', async () => {
 const protocols={},saved=globalThis.Worker;let workers=0,adapters,calls=0;
 globalThis.Worker=class {
  constructor(){workers++;}
  terminate(){}
  postMessage(message){
   assert.equal(message.tiles.filter(t=>t.data.byteLength).length,1);
   assert.equal(message.stations.length,9);
   queueMicrotask(()=>this.onmessage({data:{id:message.id,result:countTile(message,message.y)}}));
  }
 };
 try {
  adapters=installLabelProtocols({addProtocol:(n,fn)=>protocols[n]=fn},{},async url=>{
   calls++;
   const path=new URL(url).pathname;
   // Valid non-zero payload even though this layer contains no features.
   const nonzero=bytes({[rail]:[]});
   assert.ok(nonzero.byteLength>0);
   return new Response(path.includes(rail)&&path.endsWith('/14/1/5000')?nonzero:new ArrayBuffer(0));
  },{tileRetries:[]});
  const out=await protocols.atlastracks({url:'atlastracks://14/0/5000'},new AbortController());
  assert.equal(out.atlasCoverage,'complete');
  assert.deepEqual([workers,calls],[1,18]);
  assert.deepEqual(out.data,bytes({atlas_track_counts:[]}));
 }finally{adapters?.dispose();globalThis.Worker=saved;}
});
