import assert from 'node:assert/strict';
import {test} from 'node:test';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const {createFlatTileRequests}=await import(pathToFileURL(resolve(process.env.BASELINE?process.env.ATLAS_BASELINE:process.env.ATLAS_CANDIDATE,'styles/flat-tile-requests.mjs')));
const tile=(x,z=14)=>({key:`${z}/${x}/2`,canonical:{x,y:2,z},copies:[{x,y:2,z,wrap:0}]});
const plan=(list, revision, source='rail')=>new Map([[source,{revision,tiles:list}]]);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const q=({limit=50, count=50, changes={}}={})=>{
 const loads=[],disposals=[],rev={};
 const queue=createFlatTileRequests({
   retainedByteLimit:limit, retainedTileLimit:count, retainedWeight:({value})=>value.weight,
   load:async a=>{loads.push(a);return changes[a.canonical.x]?.(a)??{ink:a.canonical.x,weight:10};},
   dispose:v=>disposals.push(v),
 });
 return {loads,disposals,rev,queue};
};
test('reuse completed same-revision tiles, preserve overlap and current wrapped positions',async()=>{
 const {loads,rev,queue}=q();
 queue.update(plan([tile(1),tile(2)],rev));await tick();
 queue.update(plan([tile(2),tile(3)],rev));await tick();
 assert.deepEqual(loads.map(a=>a.canonical.x),[1,2,3]);
 queue.update(plan([{...tile(1),copies:[{...tile(1).canonical,wrap:1}]},tile(2)],rev));
 assert.deepEqual(queue.snapshot().frame.get('rail').map(v=>[v.ink,v.tile.wrap]),[[1,1],[2,0]]);
 await tick();assert.equal(loads.length,3);queue.close();
});
test('both bounds evict oldest, including byte-oversize bypass',async()=>{
 for(const [limit,count] of [[20,50],[500,2]]){
  const {loads,disposals,rev,queue}=q({limit,count,changes:{8:()=>({ink:8,weight:1000})}});
  queue.update(plan([tile(1),tile(2),tile(3),tile(8)],rev));await tick();
  queue.update(plan([tile(4)],rev));await tick();
  assert.deepEqual(disposals.map(v=>v.ink).sort(),[1,8]);
  queue.update(plan([tile(2),tile(3),tile(4)],rev));await tick();
  assert.deepEqual(loads.map(a=>a.canonical.x),[1,2,3,8,4]);queue.close();
  assert.deepEqual(disposals.map(v=>v.ink).sort(),[1,2,3,4,8]);
 }
});
test('different revision/source, removed sources and actual new zoom never revive old bytes',async()=>{
 const {loads,disposals,rev,queue}=q();
 queue.update(plan([tile(1)],rev));await tick();
 queue.update(plan([tile(1,16)],rev));await tick();
 queue.update(plan([tile(1)],{}));await tick();
 queue.update(plan([tile(1)],rev,'other'));await tick();
 queue.update(new Map());await tick();
 queue.update(plan([tile(1)],rev,'other'));await tick();
 assert.deepEqual(loads.map(a=>[a.source,a.canonical.z]),[['rail',14],['rail',16],['rail',14],['other',14],['other',14]]);
 assert.equal(disposals.length,4);queue.close();assert.equal(disposals.length,5);
});
test('a late retired result, failure and partial coverage all require a fresh attempt',async()=>{
 let finish,attempts=0;
 const {loads,disposals,rev,queue}=q({changes:{
   1:()=>++attempts===1?new Promise(r=>finish=r):{ink:1,weight:10},
   2:()=>({ink:2,weight:10,atlasCoverage:'retryable-partial'}),
   3:()=>Promise.reject(new Error('synthetic failure')),
 }});
 queue.update(plan([tile(1),tile(2),tile(3)],rev));await tick();
 queue.update(plan([tile(4)],rev));
 assert.equal(loads[0].controller.signal.aborted,true);
 finish({ink:'stale',weight:10});await tick();
 queue.update(plan([tile(1),tile(2),tile(3)],rev));await tick();
 assert.deepEqual(loads.map(a=>a.canonical.x),[1,2,3,4,1,2,3]);
 assert.ok(disposals.some(v=>v.ink==='stale'));
 assert.equal(queue.snapshot().frame.get('rail').some(v=>v.ink==='stale'),false);
 queue.close();
});
