import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {chromium} from 'playwright';
import {mainlineRunnerWitness} from '../../../scripts/mainline-runner-witness.mjs';
const server=createServer((req,res)=>{res.setHeader('content-type','text/html');res.end('<!doctype html><title>Worker control</title>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,
 args:['--no-sandbox','--disable-gpu'],headless:true});
try{
 const context=await browser.newContext(),page=await context.newPage();
 const witness=mainlineRunnerWitness({base,profile:'chromium-control',max:3});
 witness.observe({browser,page});
 await page.goto(base);
 const workerReady=page.waitForEvent('worker');
 await page.evaluate(async()=>{const src=new Blob(['postMessage("ready");'],{type:'text/javascript'});
  window.worker=new Worker(URL.createObjectURL(src));
  return new Promise((resolve,reject)=>{worker.onmessage=e=>resolve(e.data);worker.onerror=reject;});
 });
 const worker=await workerReady;
 const before=witness.snapshot();
 assert.equal(before.observedLocalWorkers.spawned,1);
 assert.equal(before.observedLocalWorkers.live.length,1);
 assert.equal(before.workerRoutes,undefined);
 const closed=worker.waitForEvent('close');
 await page.evaluate(()=>worker.terminate());
 await closed;
 const after=witness.snapshot();assert.equal(after.observedLocalWorkers.closed,1);assert.equal(after.observedLocalWorkers.live.length,0);
 console.log(JSON.stringify({engine:browser.version(),before,after},null,2));
}finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
