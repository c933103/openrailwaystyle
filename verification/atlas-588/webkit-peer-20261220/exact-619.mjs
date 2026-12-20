import http from 'node:http';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {mainlinePeerProbe,mainlineRunnerWitness} from './mainline-runner-witness.mjs';
const deadline=(p,n=450)=>Promise.race([p,new Promise(r=>setTimeout(()=>r(null),n))]);
const listen=async(s)=>{await new Promise(r=>s.listen(0,'127.0.0.1',r));return 'http://127.0.0.1:'+s.address().port};
const s=http.createServer((q,r)=>{r.setHeader('content-type','text/html');r.end('<!doctype html><title>Loopback</title>')});
const origin=await listen(s);
const browser=await webkit.launch({headless:true,executablePath:process.env.WEBKIT});
const rows=[];
try{
for(const kind of ['clear','held-route','busy-page','held-and-busy']){
 const peer=await mainlinePeerProbe(browser,{enabled:true,timeout:450});
 const targetCtx=await browser.newContext();const target=await targetCtx.newPage();
 const witness=mainlineRunnerWitness({base:origin+'/',profile:kind});witness.observe({page:target,browser});
 await target.goto(origin+'/target');
 await target.evaluate(()=>{window.workerState='waiting';window.workerBody=new Blob(['postMessage("paint-ready")'],{type:'text/javascript'});window.workerUrl=URL.createObjectURL(workerBody);});
 let release,started,finished=0;
 const hold=new Promise(r=>release=r), entered=new Promise(r=>started=r);
 await targetCtx.route('blob:'+origin+'/**',async route=>{
   const id=witness.workerBegin();started();
   if(kind.includes('held'))await hold;
   const body=await target.evaluate(()=>workerBody.text()); 
   await route.fulfill({body,contentType:'text/javascript'});finished++;witness.workerEnd(id,'fulfilled');
 });
 await target.evaluate(()=>{window.w=new Worker(workerUrl);w.onmessage=e=>window.workerState=e.data});
 assert(await deadline(entered.then(()=>true),2400),'expected browser Blob interception');
 if(kind==='clear'||kind==='busy-page')await target.waitForFunction(()=>workerState==='paint-ready');
 if(kind.includes('busy')){
   // Console is an independent ordering receipt: the busy loop starts before either probe is sent.
   const consoleMsg=target.waitForEvent('console',{predicate:x=>x.text()==='BUSY_STARTED'});
   target.evaluate(()=>{console.log('BUSY_STARTED');const end=performance.now()+1000;while(performance.now()<end){}}).catch(()=>{});
   await consoleMsg;
 }
 const before=witness.snapshot().workerRoutes;const wasPending=before.pending.length===1;assert.equal(before.started,1);assert.equal(before.settled,finished);
 const [targetAlive,peerAlive,serverAlive]=await Promise.all([
  deadline(target.evaluate(()=>true)),peer.failure(),deadline(fetch(origin+'/node').then(x=>x.ok))
 ]);
 const row={kind,wasPending,targetAlive:targetAlive===true,peerAlive:peerAlive.status==='responded',serverAlive:serverAlive===true};
 const expected={clear:[false,true],'held-route':[true,true],'busy-page':[false,false],'held-and-busy':[true,false]}[kind];
 assert.deepEqual([row.wasPending,row.targetAlive],expected);
 assert(row.peerAlive&&row.serverAlive);
 release();
 await target.waitForFunction(()=>workerState==='paint-ready',{},{timeout:4000});
 row.recovered=true;row.settled=witness.snapshot().workerRoutes.settled;assert.equal(row.settled,1);rows.push(row);
 await targetCtx.close();
}
}finally{await browser.close();s.close()}
console.log(JSON.stringify({browser:browser.version(),probeBudgetMs:450,busyMs:1000,rows},null,2));
