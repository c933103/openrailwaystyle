import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {writeFile} from 'node:fs/promises';

const sha=x=>createHash('sha256').update(x).digest('hex');
const app=`const release=new URL(import.meta.url).searchParams.get('v');
globalThis.current={release,style:await(await fetch('/style?v='+release)).text()};
globalThis.lazy=()=>new Promise((resolve,reject)=>{const w=new Worker('/lazy?v='+release,{type:'module'});w.onmessage=e=>{w.terminate();resolve(e.data)};w.onerror=reject});`;
const files=v=>[['/home','text/html',`<!doctype html><script type=module src="/app?v=${v}"></script>`],['/app?v='+v,'text/javascript',app],['/style?v='+v,'text/plain','style-'+v],['/lazy?v='+v,'text/javascript',`postMessage('${v}');`]];
const manifests=[1,2].map(v=>files(v).map(([path,type,body])=>({path,type,digest:sha(body),url:path==='/home'?'/html?v='+v:path})));
const worker=`const manifest=${JSON.stringify(manifests)};
const mode=new URL(location.href).searchParams;
const early=mode.has('early');
const serialize=mode.has('serialize');
const k='committed-pointer', key='/active';
const bucket=v=>'atlas-test-generation-'+v;
async function pointer(v){await (await caches.open(k)).put(key,new Response(String(v)))}
async function current(){return Number(await (await(await caches.open(k)).match(key)).text())}
async function stage(v){
 const c=await caches.open(bucket(v));
 for(const f of manifest[v-1]){
  const r=await fetch(f.url,{cache:'no-store'});
  if(!r.ok||r.headers.get('content-type')!==f.type)throw Error('Required response');
  const b=await r.clone().arrayBuffer();
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
  if(digest!==f.digest)throw Error('Required body digest');
  await c.put(f.path,r);
 }
}
self.addEventListener('install',e=>e.waitUntil((async()=>{await stage(1);await pointer(1);await self.skipWaiting()})()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
let flight;
async function swap(){
 if(await current()===1 || early)await caches.delete(bucket(2));
 if(early)await pointer(2);
 try{await stage(2);if(!early)await pointer(2);return 'ok'}
 catch(err){await caches.delete(bucket(2));return err.message}
}
self.addEventListener('message',e=>e.waitUntil((async()=>{
 if(e.data==='barrier'){e.ports[0].postMessage(flight?'joined':'free');return}
 const task=serialize?(flight??=(swap().finally(()=>{flight=undefined}))):swap();
 if(e.data==='overlap')e.ports[0].postMessage('received');
 const result=await task;
 e.ports[0].postMessage(result);
})()));
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 if(!['/home','/app','/style','/lazy'].includes(u.pathname))return;
 e.respondWith((async()=>{
  const v=Number(u.searchParams.get('v'))||await current();
  const r=await caches.match(e.request,{cacheName:bucket(v)});
  return r?new Response(r.body,{status:r.status,headers:r.headers}):fetch(e.request)
 })());
});`;
let offline=false, hold=false, holdOnce=false, signal, log=[];
const held=new Set();
const server=createServer((q,r)=>{
 const u=new URL(q.url,'http://127.0.0.1');
 log.push(u.pathname+u.search);
 const send=(type,value)=>{r.writeHead(200,{'content-type':type,'cache-control':'no-store'});r.end(value)};
 if(u.pathname==='/sw.js')return send('text/javascript',worker);
 if(u.pathname==='/setup')return send('text/html','<!doctype html><p>Control</p>');
 if(offline){r.writeHead(503);return r.end()}
 if(hold&&u.pathname==='/style'&&u.search==='?v=2'){
   held.add(r); r.on('close',()=>held.delete(r)); if(holdOnce)hold=false;signal();return;
 }
 const n=Number(u.searchParams.get('v'))||1;
 const f=files(n).find(([p])=>p.split('?')[0]===(u.pathname==='/html'?'/home':u.pathname));
 return f?send(f[1],f[2]):r.writeHead(404).end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,args:['--no-sandbox','--disable-background-networking']});
const results=[];
try{
 for(const early of [true,false,false]){
  offline=false;hold=false;log=[];
  const ctx=await browser.newContext();
  try{
   const setup=await ctx.newPage(), cdp=await ctx.newCDPSession(setup), versions=new Map();
   cdp.on('ServiceWorker.workerVersionUpdated',x=>{for(const v of x.versions)versions.set(v.versionId,v)});
   await cdp.send('ServiceWorker.enable');
   await setup.goto(origin+'/setup');
   await setup.evaluate(async early=>{
    const active=new Promise(r=>navigator.serviceWorker.addEventListener('controllerchange',r,{once:true}));
    await navigator.serviceWorker.register('/sw.js'+(early?'?early':''));
    await active;
   },early);
   const inspect=()=>setup.evaluate(async()=>{
    const ks=await caches.keys();
    const ptr=await(await(await caches.open('committed-pointer')).match('/active')).text();
    const v2=ks.includes('atlas-test-generation-2')?(await(await caches.open('atlas-test-generation-2')).keys()).map(r=>new URL(r.url).pathname+new URL(r.url).search).sort():[];
    return {ptr,v2};
   });
   const open=async()=>{const p=await ctx.newPage();await p.goto(origin+'/home');await p.waitForFunction(()=>!!globalThis.current,{},{timeout:6000});return p};
   const lazy=p=>p.evaluate(()=>Promise.race([globalThis.lazy().catch(()=>'unavailable'),new Promise(r=>setTimeout(()=>r('unavailable'),1200))]));
   const old=await open();
   assert.equal(await lazy(old),'1');
   const waitRequest=new Promise((resolve,reject)=>{signal=resolve;const t=setTimeout(()=>reject(Error('No held request')),7000);t.unref()});
   hold=true;
   await setup.evaluate(()=>navigator.serviceWorker.controller.postMessage('upgrade', [new MessageChannel().port2]));
   await waitRequest;
   const before=await inspect();
   assert.equal(before.ptr,early?'2':'1');
   assert.deepEqual(before.v2,['/app?v=2','/home']);
   const v=[...versions.values()].find(v=>v.scriptURL.startsWith(origin+'/sw.js')&&v.status==='activated'&&v.runningStatus==='running');
   assert.ok(v,'find actual running activated version');
   const tick=()=>new Promise(r=>setTimeout(r,30));
   await cdp.send('ServiceWorker.stopWorker',{versionId:v.versionId});
   for(let i=0;i<100&&versions.get(v.versionId)?.runningStatus!=='stopped';i++)await tick();
   const stopped=versions.get(v.versionId)?.runningStatus;
   assert.equal(stopped,'stopped','must observe actual stop, not a timeout or thrown write');
   offline=true;hold=false;
   for(const r of held)r.destroy();
   const orphan=await inspect();
   assert.deepEqual(orphan,before,'the killed worker did not run a JS catch/cleanup');
   log=[];
   const fresh=await ctx.newPage();
   const readback=await fresh.goto(origin+'/home');
   assert.ok(readback.fromServiceWorker());assert.equal(readback.status(),200);
   let after;
   if(early){await fresh.waitForFunction(()=>!!globalThis.current,{},{timeout:6000});after=await fresh.evaluate(()=>globalThis.current);assert.equal(await lazy(fresh),'unavailable');assert.deepEqual(after,{release:'2',style:''});assert.ok(log.includes('/style?v=2'),'partial generation requested network offline')}
   else {await fresh.waitForFunction(()=>!!globalThis.current,{},{timeout:6000});after=await fresh.evaluate(()=>globalThis.current);assert.deepEqual(after,{release:'1',style:'style-1'});assert.equal(await lazy(fresh),'1');assert.deepEqual(log.filter(x=>/^\/(html|app|style|lazy)/.test(x)),[])}
   const fallbackRequests=log.filter(x=>/^\/(html|home|app|style|lazy)/.test(x));
   assert.equal(await lazy(old),'1');
   offline=false;log=[];
   const retry=await setup.evaluate(()=>new Promise((yes,no)=>{const t=setTimeout(()=>no(Error('retry timeout')),8000);const m=new MessageChannel();m.port1.onmessage=e=>{clearTimeout(t);yes(e.data)};navigator.serviceWorker.controller.postMessage('retry',[m.port2]);}));
   assert.equal(retry,'ok');
   const committed=await inspect();assert.deepEqual(committed,{ptr:'2',v2:['/app?v=2','/home','/lazy?v=2','/style?v=2']});
   const retryRequests=log.filter(x=>/^\/(html|home|app|style|lazy)/.test(x));
   offline=true;log=[];
   const fixed=await open();assert.deepEqual(await fixed.evaluate(()=>globalThis.current),{release:'2',style:'style-2'});assert.equal(await lazy(fixed),'2');assert.equal(await lazy(old),'1');assert.deepEqual(log.filter(x=>/^\/(html|home|app|style|lazy)/.test(x)),[]);
   results.push({publication:early?'early-negative':'after-validation',before,stopObserved:stopped,orphan,offlineDocumentStatus:readback.status(),after,offlineFallbackRequests:fallbackRequests,retry,retryRequests,committed,offlineNewAndOldLazyPass:true});
  }finally{await ctx.close()}
 }
 const overlapping=[];
 for(const serialize of [false,true]){
  offline=false;hold=false;holdOnce=true;log=[];
  const ctx=await browser.newContext();
  try{
   const setup=await ctx.newPage();await setup.goto(origin+'/setup');
   await setup.evaluate(async serialize=>{
    const ready=new Promise(r=>navigator.serviceWorker.addEventListener('controllerchange',r,{once:true}));
    await navigator.serviceWorker.register('/sw.js'+(serialize?'?serialize':''));
    await ready;
   },serialize);
   const other=await ctx.newPage();await other.goto(origin+'/setup');
   const inspect=()=>setup.evaluate(async()=>{
    const ks=await caches.keys(), p=await(await(await caches.open('committed-pointer')).match('/active')).text();
    return {p,v2Present:ks.includes('atlas-test-generation-2')};
   });
   const begin=(page,name)=>page.evaluate(name=>{
    const ch=new MessageChannel();
    globalThis.messages=[];ch.port1.onmessage=e=>globalThis.messages.push(e.data);
    navigator.serviceWorker.controller.postMessage(name,[ch.port2]);
   },name);
   const waitCount=(page,n)=>page.waitForFunction(n=>messages.length>=n,n,{timeout:6500});
   hold=true;const intercepted=new Promise(r=>{signal=r});
   await begin(setup,'upgrade');await intercepted;
   assert.equal(held.size,1);
   await begin(other,'overlap');await waitCount(other,1);
   let mid;
   if(!serialize){await waitCount(other,2);assert.deepEqual(await other.evaluate(()=>messages),['received','ok']);mid=await inspect();assert.deepEqual(mid,{p:'2',v2Present:true})}
   else {mid=await inspect();assert.deepEqual(mid,{p:'1',v2Present:true});assert.equal(log.filter(x=>x==='/style?v=2').length,1)}
   for(const r of held){r.writeHead(200,{'content-type':'text/plain'});r.end('WRONG DIGEST');}
   await waitCount(setup,1);await waitCount(other,2);
   assert.deepEqual(await setup.evaluate(()=>messages),['Required body digest']);
   assert.deepEqual(await other.evaluate(()=>messages),['received',serialize?'Required body digest':'ok']);
   const after=await inspect();
   assert.deepEqual(after,{p:serialize?'1':'2',v2Present:false});
   if(serialize){
    await begin(setup,'retry');await waitCount(setup,1);assert.deepEqual(await setup.evaluate(()=>messages),['ok']);
    assert.deepEqual(await inspect(),{p:'2',v2Present:true});
   }
   offline=true;
   const view=await ctx.newPage(), response=await view.goto(origin+'/home');
   assert.equal(response.status(),serialize?200:503);
   if(serialize){await view.waitForFunction(()=>globalThis.current);assert.deepEqual(await view.evaluate(()=>globalThis.current),{release:'2',style:'style-2'});assert.equal(await view.evaluate(()=>globalThis.lazy()),'2')}
   overlapping.push({serialized:serialize,mid,first:serialize?'shared corrupt stage':'obsolete corrupt stage',after,offlineStatusAfterCleanRetryOrRace:response.status()});
  }finally{await ctx.close()}
 }
 await writeFile(process.argv[2],JSON.stringify({browser:browser.version(),fixtureWorkerSha256:sha(worker),results,overlapping},null,2)+'\n');
}finally{await browser.close();server.closeAllConnections();server.close()}
