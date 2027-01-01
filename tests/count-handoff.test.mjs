import test from 'node:test';
import assert from 'node:assert/strict';
import {createTrackCounter} from '../styles/track-work.mjs';
import {createMapLibreTileDemand} from '../styles/map-controls.mjs';
import {installLabelProtocols} from '../styles/tile-labels.mjs';
import encode from 'vt-pbf';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(partial=false){
 const jobs=[],stops=[],calls=[];
 const count=createTrackCounter(async (x,y,signal)=>{
   calls.push({x,y,signal});
   return {y,tiles:[{data:new ArrayBuffer(1)}],areas:[],stations:[],atlasCoverage:partial?'retryable-partial':'complete'};
 },()=>{
   const worker={terminate(){stops.push(worker);},postMessage(m){jobs.push({worker,id:m.id,y:m.y});}};
   return worker;
 });
 function answer(i){const {worker,id,y}=jobs[i];worker.onmessage({data:{id,result:{extent:4096,points:[{tracks:y}]}}});}
 return {count,jobs,stops,calls,answer};
}
test('count protocols retire with the renderer, not on staggered actor replies',()=>{
 const d=createMapLibreTileDemand();
 for(const x of ['atlasrail','atlastext','atlastracks'])assert.equal(d.tracks(x+'://14/1234/5555'),true,x);
 for(const x of ['atlasstation','atlastracks2','https'])assert.equal(d.tracks(x+'://14/1234/5555'),false,x);
});
for(const [x,y] of [[0,0],[12819,8049],[16382,16383]])test('overscaled replacement takes both running and queued counts '+x+'/'+y,async()=>{
 const {count,jobs,calls,stops,answer}=fixture();
 const old=new AbortController(),replacement=new AbortController();
 const rejected=Promise.allSettled([count(x,y,old.signal),count(x+1,y,old.signal)]);
 await tick();
 assert.equal(calls.length,2);assert.equal(jobs.length,1);
 // Replace the two renderer tiles before the new worker actor asks for data.
 const first=count.retainPending(x,y),second=count.retainPending(x+1,y);
 old.abort();await tick();
 assert.equal(stops.length,0);
 assert((await rejected).every(v=>v.status==='rejected'&&v.reason.name==='AbortError'));
 const a=count(x,y,replacement.signal),b=count(x+1,y,replacement.signal);
 first();first();second();await tick();
 assert.equal(calls.length,2);assert.equal(jobs.length,1);
 answer(0);assert.equal((await a).points[0].tracks,y);await tick();
 assert.equal(jobs.length,2);answer(1);assert.equal((await b).points[0].tracks,y);
 assert.equal(stops.length,0);
 assert.equal(count.retainPending(x,y),undefined);
});
test('announcements never start work; unclaimed holds release once and do not cross instances',async()=>{
 const a=fixture(),b=fixture();
 assert.equal(a.count.retainPending(5555,7),undefined);
 const old=new AbortController(),p=a.count(5555,7,old.signal);
 await tick();
 assert.equal(b.count.retainPending(5555,7),undefined);
 assert.equal(a.count.retainPending(5555,8),undefined);
 const h=a.count.retainPending(5555,7),j=a.count.retainPending(5555,7);
 old.abort();await assert.rejects(p,{name:'AbortError'});h();h();await tick();
 assert.equal(a.stops.length,0);j();await tick();
 assert.equal(a.stops.length,1);assert.equal(a.calls.length,1);assert.equal(a.calls[0].signal.aborted,true);
 assert.equal(b.calls.length,0);
 const q=a.count(5555,7,new AbortController().signal);await tick();a.answer(0);a.answer(1);await q;
 assert.equal(a.calls.length,2);
});
test('partial count while handoff is pending does not become reusable',async()=>{
 const a=fixture(true),c=new AbortController();
 const p=a.count(3,5,c.signal);await tick();
 const release=a.count.retainPending(3,5);c.abort();await assert.rejects(p,{name:'AbortError'});
 a.answer(0);await tick();assert.equal(a.count.retainPending(3,5),undefined);
 const r=a.count(3,5,new AbortController().signal);release();await tick();
 assert.equal(a.calls.length,2);a.answer(1);assert.equal((await r).atlasCoverage,'retryable-partial');
});

test('a new consumer of an overscaled count holds work before its protocol message arrives',async()=>{
 const original=globalThis.Worker,protocols={},sent=[];
 const url='atlastracks://14/1234/5555';
 let stopped=0,adapters,release;
 const firstMessage=new Promise(resolve=>{release=resolve;});
 globalThis.Worker=class{
  terminate(){stopped++;}
  postMessage(m){sent.push({worker:this,id:m.id});release();}
 };
 try{
  const bytes=encode.fromGeojsonVt({railway_line_high:{features:[{type:2,geometry:[[[0,200],[2048,200]]],tags:{id:'7-0'}}]}},{version:2,extent:4096});
  adapters=installLabelProtocols({addProtocol:(n,h)=>{protocols[n]=h;}},{},async (key,{signal})=>{
   signal.throwIfAborted();
   const rail=new URL(key).pathname.split('/')[1].split(',').includes('railway_line_high');
   return {status:200,ok:true,arrayBuffer:async()=>rail?Uint8Array.from(bytes).buffer:new ArrayBuffer(0)};
  },{tileRetries:[]});
  const old=new AbortController();
  const outgoing=protocols.atlastracks({url},old);
  await firstMessage;
  const handoff=adapters.retainTileRead(url);
  old.abort();await assert.rejects(outgoing,{name:'AbortError'});await tick();
  assert.equal(stopped,0,'must not terminate a still-visible count');
  const incoming=protocols.atlastracks({url},new AbortController());
  sent[0].worker.onmessage({data:{id:sent[0].id,result:{extent:4096,points:[]}}});
  assert.equal((await incoming).atlasCoverage,'complete');
  handoff();assert.equal(sent.length,1);assert.equal(stopped,0);
 } finally {adapters?.dispose();globalThis.Worker=original;}
});
