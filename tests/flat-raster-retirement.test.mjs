import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createFlatTileRequests} from '../styles/flat-tile-requests.mjs';
import {createFlatSourceLoader} from '../styles/flat-source-loader.mjs';
import {flatVectorFixture} from './fixtures/flat-vector.mjs';

const pause=()=>new Promise(r=>setImmediate(r));
const flush=async()=>{for(let i=0;i<8;i++)await pause();};
const tile=x=>({key:'10/'+x+'/344',canonical:{z:10,x,y:344},copies:[{z:10,x,y:344}]});
const range=(a,n)=>Array.from({length:n},(_,i)=>tile(a+i));
const plans=(r,vec)=>new Map([...(r.length?[['imagery',{revision:raster,tiles:r}]]:[]),...(vec.length?[['rail',{revision:rail,tiles:vec}]]:[])]);
const raster={type:'raster',tiles:['https://fixture.invalid/raster/{z}/{x}/{y}.png']},rail={type:'vector',tiles:['https://fixture.invalid/rail/{z}/{x}/{y}.pbf']};
const vectors=flatVectorFixture();
function harness(){
 let seq=0,closed=[],events=[],calls=[],jobs=[];
 const loader=createFlatSourceLoader({
   fetcher:async(url,{signal})=>{
     signal.throwIfAborted();calls.push({url,signal});
     return {ok:true,url,arrayBuffer:async()=>url.includes('/raster/')?new ArrayBuffer(1):vectors};
   },
   decodeRaster:()=>new Promise((resolve,reject)=>{
     const id=++seq; events.push(['decode start',id]);
     const record={id,state:'pending',finish(fail=false){
       if(record.state!=='pending')return;
       record.state=fail?'rejected':'resolved';events.push(['decode finish',id,fail]);
       if(fail)reject(new Error('deliberate decoder error'));else resolve({id,close(){closed.push(id);}});
     }};jobs.push(record);
   }),
 });
 const queue=createFlatTileRequests({load:({revision,canonical,controller})=>loader.load(revision,canonical,{controller}),dispose:({image,vector})=>{image?.close?.();vector?.release?.();}});
 const railVisible=()=>queue.snapshot().frame.get('rail')?.some(row=>row.vector.layer('rail').length>0)??false;
 return {queue,events,calls,jobs,closed,railVisible,pending:()=>jobs.filter(v=>v.state==='pending').length};
}
test('retired decodes must free admission for rail', async()=>{
  const h=harness();
  h.queue.update(plans(range(100,8),[]));await flush();
  assert.equal(h.pending(),8);
  h.queue.update(plans([],range(609,1)));await flush();
  const before=h.railVisible(),started=h.calls.filter(x=>x.url.includes('/rail/')).length;
  assert.ok(h.calls.filter(x=>x.url.includes('/raster/')).every(x=>x.signal.aborted));
  h.jobs[0].finish();await flush();
  const after=h.railVisible();
  assert.equal(started,1);assert.ok(before);
  assert.ok(after,'valid new rail appears once a retired decode settles even on previous code');
  h.queue.close();for(const j of h.jobs)j.finish();await flush();
  assert.equal(new Set(h.closed).size,h.closed.length);assert.equal(h.closed.length,8);
});
test('retained imagery still paints; obsolete decode errors are discarded', async()=>{
  const owned=harness();
  let old=range(100,8), kept=old.slice(0,2);
  owned.queue.update(plans(old,[]));await flush();
  owned.queue.update(plans(kept,range(614,1)));await flush();
  assert.ok(owned.railVisible());
  assert.equal(owned.pending(),8,'never launch extra physical decode for unchanged raster');
  assert.equal(owned.calls.filter(x=>x.url.includes('/raster/')&&!x.signal.aborted).length,2);
  owned.jobs[0].finish();owned.jobs[2].finish(true);await flush();
  assert.equal(owned.queue.snapshot().frame.get('imagery')?.length,1);
  assert.equal(owned.queue.snapshot().errors.size,0,'obsolete decode failure cannot masquerade as current map outage');
  owned.queue.close();for(const j of owned.jobs)j.finish();await flush();
  assert.equal(owned.closed.length,7);assert.equal(new Set(owned.closed).size,7);
});
test('rapid retirements preserve the physical decoder bound', async()=>{
  const rapid=harness();
  rapid.queue.update(plans(range(100,8),[]));await flush();
  for(const x of [200,300,400,500]){
  rapid.queue.update(plans(range(x,8),[]));await flush();
  assert.equal(rapid.pending(),8,'rapid retirement cannot grow the physical decode pool');
  assert.equal(rapid.jobs.length,8,'retired queued decodes have not started');
  }
  rapid.queue.update(plans(range(600,1),range(615,1)));await flush();
  assert.ok(rapid.railVisible());
  for(const j of [...rapid.jobs])j.finish();
  await flush();
  assert.equal(rapid.jobs.length,9,'only final imagery is decoded after prior physical work releases');
  rapid.jobs[8].finish();await flush();
  assert.equal(rapid.queue.snapshot().frame.get('imagery')?.length,1);
  rapid.queue.close();await flush();assert.equal(new Set(rapid.closed).size,9);
});
