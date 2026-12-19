'use strict';
const assert = require('node:assert/strict');
const {createServer} = require('node:http');
const {gzipSync} = require('node:zlib');
const {resolve} = require('node:path');
const browserType = process.env.BROWSER || 'firefox';
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const app = `import {marker} from './lazy.mjs';
const worker = new Worker(new URL('./terrain.js?v=old', import.meta.url));
const workerSelf = await new Promise((ok,fail)=>{ worker.onmessage=e=>ok(e.data);worker.onerror=fail; });
worker.terminate();
export default {moduleURL:import.meta.url, marker, workerSelf, data:await (await fetch(new URL('./data.json',import.meta.url))).json()};`;
const sw = `self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(clients.claim()));
self.addEventListener('fetch', e=>{
 const u=new URL(e.request.url), mode=u.searchParams.get('mode');
 if(!u.pathname.endsWith('/app.mjs') || !['raw','bound','bad'].includes(mode))return;
 e.respondWith((async()=>{
   const r=await fetch('/_objects/app?bad=' + Number(mode==='bad'));
   if(mode==='raw')return r;
   const headers=new Headers(r.headers);
   headers.delete('content-encoding');
   headers.delete('content-length');
   return new Response(r.body,{status:r.status,headers});
 })());
});`;
const page = `<script type="module">
try{
 await navigator.serviceWorker.register('./sw.js');
 if(!navigator.serviceWorker.controller) await new Promise(ok=>navigator.serviceWorker.addEventListener('controllerchange',ok,{once:true}));
 const raw=(await import('./app.mjs?v=old&mode=raw')).default;
 const bound=(await import('./app.mjs?v=old&mode=bound')).default;
 let badRejected=false; try{ await import('./app.mjs?v=old&mode=bad'); }catch{badRejected=true;}
 window.result={raw,bound,badRejected};
}catch(e){window.result={error:String(e)};}
</script>`;
const requests=[];
const server=createServer((q,r)=>{
 const u=new URL(q.url,'http://localhost'), p=u.pathname;
 requests.push([q.method,p,u.search]);
 r.setHeader('Cache-Control','no-store');
 if(p==='/'||p==='/atlas/'){r.setHeader('Content-Type','text/html');return r.end(page);}
 if(p==='/_objects/app'){
   r.setHeader('Content-Type',u.searchParams.get('bad')==='1'?'text/plain':'text/javascript');
   r.setHeader('Content-Encoding','gzip');const bytes=gzipSync(app);r.setHeader('Content-Length',bytes.length);return r.end(bytes);
 }
 if(p.endsWith('/data.json')){r.setHeader('Content-Type','application/json');return r.end(JSON.stringify({path:p}));}
 r.setHeader('Content-Type','text/javascript');
 if(p.endsWith('/sw.js'))return r.end(sw);
 if(p.endsWith('/lazy.mjs'))return r.end('export const marker='+JSON.stringify(p));
 if(p.endsWith('/terrain.js'))return r.end('postMessage(self.location.href)');
 r.statusCode=404;r.end('not found');
});
(async()=>{
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 const base='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
   const opts={headless:true,timeout:20000};
   if(process.env.BROWSER_BIN)opts.executablePath=resolve(process.env.BROWSER_BIN);
   if(browserType==='firefox')opts.firefoxUserPrefs={'network.proxy.type':0};
   browser=await playwright[browserType].launch(opts);
   for(const prefix of ['/','/atlas/']){
     const context=await browser.newContext({viewport:null,serviceWorkers:'allow'});
     try{
       const p=await context.newPage();
       await p.goto(base+prefix,{timeout:15000});
       await p.waitForFunction(()=>window.result!==undefined,{},{timeout:20000});
       const actual=await p.evaluate(()=>window.result);
       console.log(JSON.stringify({prefix,actual}));
       assert.equal(actual.error,undefined);
       assert.equal(actual.raw.moduleURL,base+'/_objects/app?bad=0');
       assert.equal(actual.raw.marker,'/_objects/lazy.mjs');
       assert.equal(actual.raw.workerSelf,base+'/_objects/terrain.js?v=old');
       assert.equal(actual.raw.data.path,'/_objects/data.json');
       assert.equal(actual.bound.moduleURL,base+prefix+'app.mjs?v=old&mode=bound');
       assert.equal(actual.bound.marker,prefix+'lazy.mjs');
       assert.equal(actual.bound.workerSelf,base+prefix+'terrain.js?v=old');
       assert.equal(actual.bound.data.path,prefix+'data.json');
       assert.equal(actual.badRejected,true);
     } finally {await context.close();}
   }
   console.log(JSON.stringify({browser:browser.version(),requests}));
 } finally {if(browser)await browser.close();server.close();}
})().catch(e=>{console.error(e);console.error(JSON.stringify({requests}));process.exitCode=1;});
