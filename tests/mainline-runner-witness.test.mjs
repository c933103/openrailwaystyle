import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mainlineRunnerWitness,mainlinePeerProbe} from '../scripts/mainline-runner-witness.mjs';
const base='http://127.0.0.1:4173/';
const request=(path='data/mainline-reference/manifest.json')=>({url:()=>new URL(path,base).href});
function harness(max=80){
 let time=100;const page=new EventEmitter(),browser=new EventEmitter();
 const witness=mainlineRunnerWitness({base,profile:'webkit',max,now:()=>time});
 witness.observe({page,browser});return {witness,page,browser,set:t=>time=t};
}
test('finished and pending first-party bodies survive without page evaluation',()=>{
 const {witness,page,set}=harness(),one=request(),two=request();
 page.emit('request',one);set(102);page.emit('request',two);
 set(105);page.emit('response',{request:()=>one,status:()=>200});
 set(111);page.emit('requestfinished',one);set(135);
 assert.deepEqual(witness.snapshot(),{profile:'webkit',droppedEvents:0,droppedPending:0,
  events:[{kind:'asset-start',at:100,id:1,asset:'manifest.json'},{kind:'asset-start',at:102,id:2,asset:'manifest.json'},
   {kind:'asset-response',at:105,id:1,status:200},{kind:'asset-finished',at:111,id:1,elapsedMs:11}],
  pending:[{id:2,asset:'manifest.json',elapsedMs:33}]});
});
test('observer excludes external and other resources; records distinct worker and crash signals',()=>{
 const {witness,page,browser}=harness();
 page.emit('request',request('https://outside.example/data/mainline-reference/a?private=secret'));
 page.emit('request',request('vendor/maplibre.js'));
 const asset=request('data/mainline-reference/generations/a.pbf.gz?private=secret');
 page.emit('request',asset);page.emit('response',{request:()=>asset,status:()=>503});page.emit('requestfailed',asset);
 const id=witness.workerBegin();witness.workerEnd(id,'failed');page.emit('crash');browser.emit('disconnected');
 const data=witness.snapshot();assert.deepEqual(data.pending,[]);
 assert.deepEqual(data.events.map(x=>x.kind),['asset-start','asset-response','asset-failed','blob-worker-start','blob-worker-end','page-crashed','browser-disconnected']);
 assert.equal(data.events[1].status,503);assert.ok(!JSON.stringify(data).match(/private|secret|outside.example/));
});
test('both evidence histories are bounded and discard by identity',()=>{
 const {witness,page}=harness(2);const a=request('data/mainline-reference/a'),b=request('data/mainline-reference/b'),c=request('data/mainline-reference/c');
 [a,b,c].forEach(r=>page.emit('request',r));page.emit('requestfinished',a);
 const s=witness.snapshot();assert.equal(s.droppedPending,1);assert.equal(s.droppedEvents,1);
 assert.deepEqual(s.pending.map(x=>x.asset),['b','c']);assert.deepEqual(s.events.map(x=>x.asset),['b','c']);
});

const pageMessage=(page,value)=>page.emit('console',{text:()=> 'ATLAS_MAINLINE_PAGE_V1 '+JSON.stringify(value)});
test('page-side stages survive independently when browser evaluation and HTTP are no longer available',()=>{
 const {witness,page,set}=harness(),req=request('data/mainline-reference/generations/a/6/32/21.pbf.gz');
 pageMessage(page,{kind:'installed',seq:1,ms:10});
 pageMessage(page,{kind:'tile-start',seq:2,ms:11,id:1,key:'6/32/21'});
 page.emit('request',req);page.emit('response',{request:()=>req,status:()=>200});page.emit('requestfinished',req);
 pageMessage(page,{kind:'decode-start',seq:3,ms:32,id:2,bytes:32768});
 pageMessage(page,{kind:'heartbeat',seq:4,ms:1000,renderCount:7,sourceCount:8});
 set(32000);
 // Deliberately no page evaluation/close; the observer owns the receipt.
 const s=witness.snapshot();
 assert.deepEqual(s.pending,[]);
 assert.deepEqual(s.pageProgress.pending.map(x=>[x.kind,x.id,x.elapsedMs]),[['tile-start',1,31900],['decode-start',2,31900]]);
 assert.equal(s.pageProgress.latestHeartbeat.renderCount,7);
});
test('distinguishes completed decode from render/GPU/pixel stage stalls and preserves heartbeat independently',()=>{
 const {witness,page}=harness(4);
 const stages=['installed','tile-start','decode-start','decode-end','tile-end','render-wait-start',
  'render-wait-end','gpu-finish-start','gpu-finish-end','pixel-scan-start'];
 stages.forEach((kind,i)=>pageMessage(page,{kind,seq:i+1,ms:i,id:kind.startsWith('decode')?2:1,bytes:33}));
 for(let i=11;i<111;i++)pageMessage(page,{kind:'heartbeat',seq:i,ms:i,renderCount:2,sourceCount:3});
 const s=witness.snapshot().pageProgress;
 assert.equal(s.latestHeartbeat.seq,110);assert.equal(s.pending.length,0);
 assert.deepEqual(s.events.map(x=>x.kind),['render-wait-end','gpu-finish-start','gpu-finish-end','pixel-scan-start']);
 assert.equal(s.droppedEvents,6);
});
test('page evidence rejects malformed/out-of-range signals and strips unapproved values',()=>{
 const {witness,page}=harness();
 page.emit('console',{text:()=> 'ATLAS_MAINLINE_PAGE_V1 {'});
 pageMessage(page,{kind:'tile-start',seq:1,ms:1,id:1,key:'https://example.invalid/private?secret=1'});
 pageMessage(page,{kind:'tile-start',seq:1,ms:1,id:1,key:'6/64/0'});
 pageMessage(page,{kind:'decode-start',seq:1,ms:1,id:1,bytes:9000000});
 pageMessage(page,{kind:'tile-start',seq:1,ms:1,id:1,key:'6/32/1',url:'secret'});
 pageMessage(page,{kind:'tile-end',seq:1,ms:2,id:1,bytes:12}); // duplicate sequence
 pageMessage(page,{kind:'tile-error',seq:2,ms:2,id:1,error:'secret'});
 const p=witness.snapshot().pageProgress;
 assert.equal(p.lastSequence,2);assert.deepEqual(p.pending,[]);assert.equal(p.events.length,2);
 assert.ok(!JSON.stringify(p).includes('secret'));
});
test('bounded pending records never conceal their own eviction',()=>{
 const {witness,page}=harness(2);
 for(let i=1;i<=3;i++)pageMessage(page,{kind:'tile-start',seq:i,ms:i,id:i,key:'6/1/1'});
 const p=witness.snapshot().pageProgress;
 assert.equal(p.droppedPending,1);assert.equal(p.droppedEvents,1);
 assert.deepEqual(p.pending.map(x=>x.id),[2,3]);
});
test('worker-route liveness survives eviction from the tile timeline',()=>{
 const {witness,page,set}=harness(2);
 const pending=witness.workerBegin();set(103);
 const completed=witness.workerBegin();set(107);witness.workerEnd(completed,'fulfilled');
 for(let i=0;i<4;i++){const asset=request();page.emit('request',asset);page.emit('requestfinished',asset)}
 set(135);const s=witness.snapshot();
 assert.ok(s.events.every(x=>x.kind.startsWith('asset-')));
 assert.deepEqual(s.workerRoutes,{started:2,settled:1,failed:0,dropped:0,pending:[{id:pending,elapsedMs:35}]});
 witness.workerEnd(pending,'failed');
 assert.deepEqual(witness.snapshot().workerRoutes,{started:2,settled:2,failed:1,dropped:0,pending:[]});
});
test('worker route tracking bounds independent pending storage',()=>{
 const {witness}=harness(2);const ids=[witness.workerBegin(),witness.workerBegin(),witness.workerBegin()];
 witness.workerEnd(ids[0],'closing');
 const s=witness.snapshot().workerRoutes;
 assert.deepEqual(s,{started:3,settled:1,failed:0,dropped:1,pending:[{id:ids[1],elapsedMs:0},{id:ids[2],elapsedMs:0}]});
});

test('blank peer is fully disabled by default',async()=>{
 const peer=await mainlinePeerProbe({newContext(){throw new Error('unexpected setup')}});
 assert.equal(peer.failure,undefined);
});
test('blank peer only evaluates on failure and deduplicates overlapping diagnostics',async()=>{
 let calls=0;
 const peer=await mainlinePeerProbe({newContext:async()=>({newPage:async()=>({
  evaluate:async fn=>{calls++;return fn()},
 })})},{enabled:true,now:()=>100});
 assert.equal(calls,0);
 const result=peer.failure();
 assert.equal(result,peer.failure());
 assert.deepEqual(await result,{status:'responded',elapsedMs:0});
 assert.equal(calls,1);
});
test('blank peer timeout, rejected RPC, disconnect and unavailable setup are distinct',async()=>{
 const setup=evaluate=>async()=>({newPage:async()=>({evaluate})});
 const stuck=()=>new Promise(()=>{});
 const options={enabled:true,timeout:20,setupTimeout:20};
 const offline=()=>{throw new Error('browser closed')};
 for(const [evaluate,isConnected,status] of [[stuck,true,'timed-out'],[offline,true,'rejected'],[offline,false,'disconnected']]){
  const peer=await mainlinePeerProbe({newContext:setup(evaluate),isConnected:()=>isConnected},options);
  assert.equal((await peer.failure()).status,status);
 }
 const unavailable=await mainlinePeerProbe({newContext:stuck},options);
 assert.deepEqual(await unavailable.failure(),{status:'setup-unavailable',timedOut:true});
});

test('a late peer context never opens a tab after the setup budget',async()=>{
 let finish,closed=0,tabs=0;
 const late=new Promise(resolve=>{finish=resolve});
 const peer=await mainlinePeerProbe({newContext:()=>late},{enabled:true,setupTimeout:15});
 finish({newPage:()=>{tabs++},close:()=>{closed++}});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(await peer.failure(),{status:'setup-unavailable',timedOut:true});
 assert.equal(tabs,0);
 assert.equal(closed,1);
});

test('local Blob-worker lifecycle is separate from interception and survives tile-event eviction',()=>{
 const {witness,page,set}=harness(2);
 const worker=url=>Object.assign(new EventEmitter(),{url:()=>url});
 const foreign=worker('blob:https://third-party.invalid/secret');
 page.emit('worker',foreign);foreign.emit('close');
 const local=worker('blob:http://127.0.0.1:4173/id1');
 const route=witness.workerBegin();witness.workerEnd(route,'fulfilled');
 assert.equal(witness.snapshot().observedLocalWorkers,undefined);
 page.emit('worker',local);page.emit('worker',local);
 const second=worker('blob:http://127.0.0.1:4173/id2');
 set(107);page.emit('worker',second);
 const third=worker('blob:http://127.0.0.1:4173/id3');
 set(110);page.emit('worker',third);
 for(let i=0;i<4;i++){const asset=request();page.emit('request',asset);page.emit('requestfinished',asset)}
 set(135);
 const s=witness.snapshot();
 assert.deepEqual(s.observedLocalWorkers,{spawned:3,closed:0,dropped:1,live:[{id:3,elapsedMs:28},{id:4,elapsedMs:25}]});
 assert.deepEqual(s.workerRoutes,{started:1,settled:1,failed:0,dropped:0,pending:[]});
 assert.ok(s.events.every(x=>x.kind.startsWith('asset-')));
 local.emit('close');second.emit('close');second.emit('close');
 assert.deepEqual(witness.snapshot().observedLocalWorkers,{spawned:3,closed:2,dropped:1,live:[{id:4,elapsedMs:25}]});
 assert.ok(!JSON.stringify(witness.snapshot()).includes('secret'));
});

test('decoder module workers stay distinct from Blob workers and disclose no URL',()=>{
 const {witness,page,set}=harness(1);
 const emit=url=>{
  const worker=Object.assign(new EventEmitter(),{url:()=>url});
  page.emit('worker',worker);page.emit('worker',worker);
  return worker;
 };
 for(const url of ['https://other.invalid/reference-decode-worker.mjs',base+'nested/reference-decode-worker.mjs',
  base+'reference-decode-worker.mjs.bak',base+'other.mjs'])emit(url).emit('close');
 assert.equal(witness.snapshot().observedDecoderWorkers,undefined);
 const first=emit(base+'reference-decode-worker.mjs?v=secret');
 set(113);const next=emit(base+'reference-decode-worker.mjs');
 const blob=emit('blob:'+base+'secret');
 first.emit('close');first.emit('close');set(123);
 const s=witness.snapshot();
 assert.deepEqual(s.observedDecoderWorkers,{spawned:2,closed:1,dropped:1,live:[{id:2,elapsedMs:10}]});
 assert.equal(s.observedLocalWorkers.spawned,1);
 assert.equal(s.workerRoutes,undefined);
 assert.ok(!JSON.stringify(s).includes('secret'));
 next.emit('close');blob.emit('close');
 assert.deepEqual(witness.snapshot().observedDecoderWorkers,{spawned:2,closed:2,dropped:1,live:[]});
});
