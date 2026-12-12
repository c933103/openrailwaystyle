import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createServer as createSecureServer} from 'node:https';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {stagedWorker} from './stage-transform.mjs';
import {chromium} from 'playwright';
const [priorDir,nextDir,out]=process.argv.slice(2);
const roots={old:resolve(priorDir),new:resolve(nextDir)};
const sha=b=>createHash('sha256').update(b).digest('hex');
const ext={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.css':'text/css','.geojson':'application/json','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
const asset='vendor/flat-browser.js';
const inputs=Object.fromEntries(await Promise.all(Object.entries(roots).map(async ([k,r])=>{
 const html=await readFile(resolve(r,'index.html'),'utf8');
 return [k,{token:html.match(/src="app\.mjs\?v=([\w.-]+)"/)[1],bundle:sha(await readFile(resolve(r,asset))),worker:sha(await readFile(resolve(r,'sw.js')))}];
})));
assert.notEqual(inputs.old.worker,inputs.new.worker,'actual different historical service workers');
assert.notEqual(inputs.old.token,inputs.new.token);
let state='old',fail=false;
const variant=process.env.STAGED==='1';
const gzip=process.env.GZIP==='1';
let prototype=variant?await stagedWorker(roots.new):null;
const fault=variant&&(process.env.FAULT_COPY==='1'?'copy':process.env.FAULT_BAD==='1'?'bad':false);
let corrupt=false, corruptedResponses=0;
const requests=[],payloads=[],timeline=[];
const mark=(kind,data={})=>timeline.push({at:Date.now(),kind,...data});
let holdCheck=false, heldOnce=false, releaseHeld=null;
const held=new Promise(resolve=>releaseHeld=resolve);
let seenHeld;const heldRequest=new Promise(resolve=>seenHeld=resolve);
const withHold=process.env.HOLD_CHECK==='1';
const noAuto=process.env.NO_AUTO==='1';
const tls=process.env.FIXTURE_TLS==='1';
const listen=tls?'https':'http';
const makeServer=tls?(handler=>createSecureServer({cert:process.env.LOCAL_CERT,key:process.env.LOCAL_KEY},handler)):createServer;
const server=makeServer(async(req,res)=>{
 try{
  const u=new URL(req.url,'http://127.0.0.1');
  const path=u.pathname==='/'?'index.html':u.pathname.slice(1), version=u.searchParams.get('v');
  const chosen=state;
  requests.push({state:chosen,path,version,fail});
  if(path==='sw.js')mark('script-request',{decision:chosen,updateVia:req.headers['service-worker']??null});
  if(path==='sw.js'&&holdCheck&&!heldOnce){
    heldOnce=true;mark('held-script',{choice:chosen});seenHeld();await held;
  }
  if(fail&&path===asset&&version===inputs.new.token){res.writeHead(503);return res.end()}
  const root=roots[chosen], file=resolve(root,path);
  if(!file.startsWith(root+'/')){res.writeHead(403);return res.end()}
  let body=prototype&&chosen==='new'&&path==='sw.js'?Buffer.from(prototype):await readFile(file);
  if(corrupt&&path==='app.mjs'&&version===inputs.new.token){body=Buffer.concat([body,Buffer.from('\n// harmless synthetic mismatch\n')]);corruptedResponses++;}
  const type=ext[extname(file)]??'application/octet-stream';
  const encoded=gzip&&/^(?:text\/|application\/json)/.test(type);
  const wire=encoded?gzipSync(body):body;
  if(path==='sw.js'||version) payloads.push({state:chosen,path,version,bytes:wire.length,representation:body.length});
  if(path==='sw.js')mark('script-response',{decision:chosen,releaseState:state,sha:sha(body),wireBytes:wire.length});
  res.writeHead(200,{'content-type':type,'cache-control':'no-cache','content-length':wire.length,...(encoded?{'content-encoding':'gzip'}:{})});res.end(wire);
 }catch(e){if(req.url.includes('?v='))console.error(state,req.url,e.code);res.writeHead(404).end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=listen+'://127.0.0.1:'+server.address().port;
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--disable-background-networking','--no-proxy-server',...(tls?['--ignore-certificate-errors-spki-list='+process.env.LOCAL_SPKI]:[])]});
 const ctx=await browser.newContext({viewport:{width:960,height:640},serviceWorkers:'allow'});
 await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 await ctx.exposeBinding('__pwaMark', (source,event)=>mark('page-'+event.kind,{page:source.page.url(),...event.data}));
 await ctx.addInitScript(({noAuto})=>{
  localStorage.setItem('atlas_disable_webgl','1');
  const sw=navigator.serviceWorker;
  const log=(kind,data)=>globalThis.__pwaMark({kind,data}).catch(()=>{});
  const observed=new WeakSet(),workers=new WeakSet();
  function watch(reg,when){
    if(!reg)return;
    for(const [kind,w] of [['active',reg.active],['waiting',reg.waiting],['installing',reg.installing]]){
      if(!w||workers.has(w))continue;
      workers.add(w);log('worker-discovered',{when,role:kind,state:w.state});
      w.addEventListener('statechange',()=>log('worker-state',{role:kind,state:w.state}));
    }
    if(observed.has(reg))return;
    observed.add(reg);reg.addEventListener('updatefound',()=>{log('updatefound',{});watch(reg,'updatefound');});
  }
  const native=sw.register.bind(sw);
  globalThis.__registerExplicit=(...args)=>{log('register-explicit',{});return native(...args).then(r=>{watch(r,'explicit');return r;});};
  sw.register=(...args)=>{
   log('register-auto',{suppressed:noAuto});
   if(noAuto)return sw.getRegistration();
   return native(...args).then(r=>{watch(r,'app register');return r;});
  };
  sw.getRegistration().then(r=>watch(r,'initial')).catch(()=>{});
  sw.addEventListener('controllerchange',()=>{log('controllerchange',{state:sw.controller?.state});sw.getRegistration().then(r=>watch(r,'controller'));});
  globalThis.__fixtureWatch=watch;
 },{noAuto});
 const path='/?relief=0#10/47.91/106.91';
 const old=await ctx.newPage();
 const cdp=await ctx.newCDPSession(old);
 cdp.on('ServiceWorker.workerVersionUpdated',({versions})=>{
   for(const x of versions)mark('cdp-version',{id:x.versionId,status:x.status,running:x.runningStatus,target:x.targetId??null,script:new URL(x.scriptURL).pathname});
 });
 cdp.on('ServiceWorker.workerErrorReported',({errorMessage})=>mark('cdp-error',{message:errorMessage.errorMessage,version:errorMessage.versionId}));
 await cdp.send('ServiceWorker.enable');
 await old.goto(origin+path,{waitUntil:'domcontentloaded'});
 await old.evaluate(()=>globalThis.__registerExplicit('/sw.js'));
 await old.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),{},{timeout:18000});
 const capture=async(p,v)=>{
   await p.locator('canvas.atlas-flat-preview').waitFor({timeout:18000});
   return p.evaluate(async({v,asset})=>{
    const script=document.querySelector('script[src^="app.mjs?"]').src;
    const r=await fetch('/'+asset+'?v='+v);
    const b=await r.arrayBuffer();
    const bsha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
    const worker=await new Promise((yes,no)=>{
     const w=new Worker('/vendor/track-worker.js?v='+v);
     const t=setTimeout(()=>{w.terminate();no(Error('worker failed to reply'))},4000);
     w.onmessage=e=>{clearTimeout(t);w.terminate();yes(e.data)};
     w.onerror=e=>{clearTimeout(t);w.terminate();no(Error(e.message))};
     w.postMessage({id:'fixture-native',tiles:[],areas:[],stations:[],y:0});
    });
    return {scriptToken:new URL(script).searchParams.get('v'),bundle:bsha,status:r.status,workerId:worker.id,workerResult:worker.result!==undefined};
   },{v,asset});
 };
 const run=async(p,k)=>{const r=await capture(p,inputs[k].token);assert.deepEqual(r,{scriptToken:inputs[k].token,bundle:inputs[k].bundle,status:200,workerId:'fixture-native',workerResult:true});return r};
 const listed=p=>p.evaluate(()=>caches.keys());
 const switchWorker=async (page, phase, expected) => {
   state=phase;
   mark('switch-begin',{phase,expected});
   await page.evaluate(async expected=>{
     const reg=await navigator.serviceWorker.getRegistration();
     const previous=navigator.serviceWorker.controller;
     globalThis.__fixtureWatch(reg,'before fixture update');
     const change=new Promise((resolve,reject)=>{
       const t=setTimeout(()=>reject(Error('no new controller')),18000);
       navigator.serviceWorker.addEventListener('controllerchange',()=>{
         if(navigator.serviceWorker.controller===previous) return;
         clearTimeout(t); resolve();
       });
     });
     globalThis.__pwaMark({kind:'update-call',data:{}}).catch(()=>{});
     await reg.update();
     globalThis.__pwaMark({kind:'update-resolved',data:{installing:reg.installing?.state??null,waiting:reg.waiting?.state??null,active:reg.active?.state??null}}).catch(()=>{});
     await change;
     const active=navigator.serviceWorker.controller;
     if(active.state!=="activated") await new Promise((resolve,reject)=>{
       const tm=setTimeout(()=>reject(Error("activation did not settle: "+active.state)),15000);
       active.addEventListener("statechange",()=>{if(active.state==="activated"){clearTimeout(tm);resolve()}});
     });
     if(!(await caches.keys()).includes(expected)) throw Error('expected new cache absent');
   },expected).catch(async err=>{console.error("phase",phase,"recent",payloads.slice(-7));console.error(await page.evaluate(async()=>{const x=await navigator.serviceWorker.getRegistration();return {active:x?.active?.state,waiting:x?.waiting?.state,installing:x?.installing?.state,controller:navigator.serviceWorker.controller?.state,caches:await caches.keys()}}));throw err});
   mark('switch-complete',{phase,expected});
 };
 const lazy=async(p,k)=>{
   const v=inputs[k].token;
   const result=await p.evaluate(async token=>{
     const r=await fetch('/vendor/track-worker.js?v='+token);
     let hash=null, worker=false;
     if(r.ok){
       hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await r.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');
       worker=await new Promise(resolve=>{
         const w=new Worker('/vendor/track-worker.js?v='+token);
         const done=x=>{clearTimeout(timer);w.terminate();resolve(x)};
         const timer=setTimeout(()=>done(false),4000);
         w.onmessage=e=>done(e.data?.id==='migration-native' && e.data.result!==undefined);
         w.onerror=()=>done(false);
         w.postMessage({id:'migration-native',tiles:[],areas:[],stations:[],y:0});
       });
     }
     return {status:r.status,hash,worker};
   },v);
   assert.deepEqual(result,{status:200,hash:sha(await readFile(resolve(roots[k],'vendor/track-worker.js'))),worker:true});
   return result;
 };
 const first=await run(old,'old');
 await old.evaluate(async ()=>{
   await (await caches.open('atlas-shell-stage-unpublished')).put('/_stage-ownership-probe',new Response('stage'));
   await (await caches.open('atlas-pwa2-stage-unpublished')).put('/_stage-ownership-probe',new Response('stage'));
 });
 const before=await listed(old); assert.ok(before.includes('atlas-shell-130'));
 let failure=null;
 if(fault){
   const healthy=prototype;
   prototype=await stagedWorker(roots.new,{faultCopy:fault==='copy'});
   corrupt=fault==='bad';
   state='new';
   const order=await old.evaluate(async ()=>{
     const reg=await navigator.serviceWorker.getRegistration(), previous=navigator.serviceWorker.controller;
     const update=new Promise((resolve,reject)=>{
       const timer=setTimeout(()=>reject(Error('faulting installer never reached redundant')),18000);
       reg.addEventListener('updatefound',()=>{
         const w=reg.installing;
         w?.addEventListener('statechange',()=>{if(w.state==='redundant'){clearTimeout(timer);resolve(w.state);}});
       },{once:true});
     });
     await reg.update();
     const ending=await update;
     const c=await caches.open('atlas-shell-131');
     return {ending,previousControls:navigator.serviceWorker.controller===previous,root:!!await c.match(location.origin+'/'),partialKeys:(await c.keys()).length,caches:await caches.keys()};
   });
   assert.equal(order.ending,'redundant');
   assert.equal(order.previousControls,true);
   assert.equal(order.root,false);
   assert.equal(order.partialKeys,fault==='copy'?6:0);
   assert.equal(corruptedResponses,fault==='bad'?1:0);
   assert.ok(!order.caches.some(c=>c.startsWith('atlas-pwa2-stage-')&&c!=='atlas-pwa2-stage-unpublished'));
   await ctx.setOffline(true);
   const failedOffline=await ctx.newPage();
   await failedOffline.goto(origin+path,{waitUntil:'domcontentloaded'});
   const fallback=await run(failedOffline,'old');
   await failedOffline.close();
   await ctx.setOffline(false);
   prototype=healthy+'\n// explicit clean retry\n';
   corrupt=false;
   failure={kind:fault,corruptedResponses,order,fallback};
 }
 const warmStart=payloads.length;
 await switchWorker(old,'new','atlas-shell-131');
 const transfer=payloads.slice(warmStart).filter(r=>r.version===inputs.new.token);
 const scriptBytes=payloads.slice(warmStart).filter(r=>r.path==='sw.js').reduce((sum,r)=>sum+r.bytes,0);
 const bridged=await old.evaluate(async token=>{
   const c=await caches.open('atlas-shell-131');const base=location.origin;
   const reuse=await c.match(base+'/track-tiles.mjs?v='+token);
   return {root:!!await c.match(base+'/'), app:!!await c.match(base+'/app.mjs?v='+token), alias:!!await c.match(base+'/vendor/flat-browser.js'),reuseEncoding:reuse?.headers.get('content-encoding')??null};
 },inputs.new.token);
 const expectedReuseEncoding=gzip&&!variant?'gzip':null;
 assert.deepEqual(bridged,{root:true,app:true,alias:true,reuseEncoding:expectedReuseEncoding});
 const afterUpgrade=await listed(old);
 assert.ok(!afterUpgrade.includes('atlas-shell-130'));
 assert.ok(!afterUpgrade.includes('atlas-shell-stage-unpublished'));
 assert.ok(afterUpgrade.includes('atlas-pwa2-stage-unpublished'));
 const newer=await ctx.newPage();
 await newer.goto(origin+path,{waitUntil:'domcontentloaded'});
 const upgraded=await run(newer,'new');
 await ctx.setOffline(true);
 const retainedBy131=await lazy(old,'old');
 await ctx.setOffline(false);
 await newer.evaluate(async ()=>{
   await (await caches.open('atlas-shell-stage-second')).put('/_stage-ownership-probe',new Response('stage'));
 });
 if(withHold){
   holdCheck=true;
   const stale=newer.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();return r.update().then(()=>true,()=>false);});
   await Promise.race([heldRequest,new Promise((_,reject)=>setTimeout(()=>reject(Error('missing held update request')),4000))]);
   const rollback=switchWorker(newer,'old','atlas-shell-130').then(()=>true,error=>{mark('injected-first-ended',{message:error.message});return false;});
   await new Promise(r=>setTimeout(r,200));
   releaseHeld();
   await stale; const firstAttempt=await rollback;
   if(!firstAttempt)await switchWorker(newer,'old','atlas-shell-130');
 }else await switchWorker(newer,'old','atlas-shell-130');
 const afterRollback=await listed(newer);
 assert.ok(!afterRollback.includes('atlas-shell-131'));
 assert.ok(!afterRollback.includes('atlas-shell-stage-second'));
 assert.ok(afterRollback.includes('atlas-pwa2-stage-unpublished'));
 await ctx.setOffline(true);
 const retainedBy130=await lazy(newer,'new');
 const pinned=await ctx.newPage();await pinned.goto(origin+path,{waitUntil:'domcontentloaded'});
 const offlineRollback=await run(pinned,'old');
 await writeFile(out,JSON.stringify({browser:browser.version(),inputs,variant,gzip,failure,transfer:{requests:transfer.length,bytes:transfer.reduce((sum,r)=>sum+r.bytes,0),representation:transfer.reduce((sum,r)=>sum+r.representation,0),paths:transfer.map(r=>r.path).sort(),scriptBytes},bridged,before,afterUpgrade,afterRollback,first,upgraded,retainedBy131,retainedBy130,offlineRollback},null,2)+'\n');
 await ctx.close();
}catch(error){
 mark('harness-error',{message:error.message});throw error;
}finally{
 releaseHeld();
 await writeFile(out+'.timeline.json',JSON.stringify({inputs,variant,gzip,withHold,noAuto,tls,timeline},null,2)+'\n');
 await browser?.close();server.closeAllConnections();server.close();
}
