import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {firefox} from 'playwright';
const [worker,oldBundle,newBundle]=await Promise.all(['styles/sw.js','prior-flat.js','merged-flat.js'].map(f=>readFile(f)));
const prior='20261209-curated-station-caption-1',next='20261209-canvas-retention-1';
const sha=x=>createHash('sha256').update(x).digest('hex');
const browser=await firefox.launch({headless:true,executablePath:process.env.EXACT_FIREFOX});
const rows=[];
try {
 for (const bump of [false,true]){
  let published=false; const bundleRequests=[];
  const server=createServer((req,res)=>{
   const url=new URL(req.url,'http://localhost'), v=published&&bump?next:prior;
   res.setHeader('Cache-Control','no-store');
   if(url.pathname==='/'){
    res.setHeader('Content-Type','text/html; charset=utf-8');
    return res.end(`<!doctype html><html data-flat-entry="staged"><head><script type="module" src="app.mjs?v=${v}"></script></head><body>Shell ${v}</body></html>`);
   }
   if(url.pathname==='/sw.js'){
    res.setHeader('Content-Type','text/javascript'); return res.end(worker);
   }
   if(url.pathname==='/vendor/flat-browser.js'){bundleRequests.push({published,path:url.pathname+url.search});return res.end(published?newBundle:oldBundle);}
   if(/\.(?:mjs|js)$/.test(url.pathname))res.setHeader('Content-Type','text/javascript');
   return res.end('/* fixture */');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const site='http://127.0.0.1:'+server.address().port+'/';
  const ctx=await browser.newContext({serviceWorkers:'allow'});
  const oldTab=await ctx.newPage();
  try {
   const pull=(page,v)=>page.evaluate(async v=>{
    const bytes=await(await fetch('/vendor/flat-browser.js?v='+v)).arrayBuffer();
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
   },v);
   await oldTab.goto(site);
   await oldTab.evaluate(async()=>{
    await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    if(!navigator.serviceWorker.controller) await new Promise(r=>navigator.serviceWorker.addEventListener('controllerchange',r,{once:true}));
   });
   assert.equal(await pull(oldTab,prior),sha(oldBundle));
   published=true;
   const newTab=await ctx.newPage();
   await newTab.goto(site);
   assert.ok(await newTab.evaluate(()=>navigator.serviceWorker.controller!==null));
   const fresh=await pull(newTab,bump?next:prior);
   assert.equal(fresh,sha(bump?newBundle:oldBundle));
   await ctx.setOffline(true);
   const offlineCurrent=await pull(newTab,bump?next:prior);
   const offlineOldTab=await pull(oldTab,prior);
   assert.equal(offlineCurrent,fresh); assert.equal(offlineOldTab,sha(oldBundle));
   rows.push({case:bump?'new token':'same token',fresh,offlineCurrent,offlineOldTab,bundleRequests});
  } finally {await ctx.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
 }
} finally {await browser.close();}
console.log(JSON.stringify({browser:'Playwright-pinned Firefox, native worker',worker:sha(worker),before:sha(oldBundle),after:sha(newBundle),rows},null,2));
