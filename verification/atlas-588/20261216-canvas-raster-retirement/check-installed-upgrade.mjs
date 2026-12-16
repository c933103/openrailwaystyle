import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const {chromium,firefox}=await import(pathToFileURL(resolve(process.env.ATLAS_FIXTURE_TREE,'node_modules/playwright/index.mjs')));
const oldVersion=process.env.ATLAS_BASE_VERSION, newVersion=process.env.ATLAS_NEXT_VERSION;
assert.match(oldVersion,/^[\w.-]+$/);assert.match(newVersion,/^[\w.-]+$/);
const worker=await readFile(new URL('./sw.js',import.meta.url));
const oldBundle=await readFile(new URL('./base.js',import.meta.url));
const newBundle=await readFile(new URL('./draft.js',import.meta.url));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const base=digest(oldBundle), candidate=digest(newBundle);assert.notEqual(base,candidate);
let current='base', published='complete', originEnabled=true;
const network=[];
const server=createServer((req,res)=>{
  const u=new URL(req.url,'http://127.0.0.1');
  const ver=current==='base'?oldVersion:newVersion;
  if(!originEnabled){req.socket.destroy();return;}
  network.push({phase:current,pathname:u.pathname,search:u.search});
  res.setHeader('cache-control','no-store');
  const returnType=(kind,bytes)=>res.writeHead(200,{'content-type':kind}).end(bytes);
  if(u.pathname==='/sw.js')return returnType('application/javascript',worker);
  if(u.pathname==='/'||u.pathname==='/index.html')return returnType('text/html',
    '<!doctype html><html data-flat-entry="staged"><body><script type="module" src="app.mjs?v='+ver+'"></script><script>navigator.serviceWorker.register("sw.js")</script></body></html>');
  if(u.pathname==='/vendor/flat-browser.js'){
    if(current==='candidate' && published==='partial'){res.writeHead(503).end();return;}
    return returnType('application/javascript',current==='base'?oldBundle:newBundle);
  }
  if(u.pathname==='/app.mjs')return returnType('application/javascript',
    'import {mountFlatMap} from "./vendor/flat-browser.js?v='+ver+'";window.booted=typeof mountFlatMap==="function";');
  // Substitute inert bodies for unrelated required assets; production worker code and bundles are exact.
  return returnType(u.pathname.endsWith('.css')?'text/css':'text/plain','fixture-only');
});
await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+server.address().port;
const engine=process.env.ATLAS_ENGINE||'chromium';
let browser;
try{
  browser=await (engine==='firefox'?firefox:chromium).launch({headless:true,executablePath:engine==='firefox'?process.env.FIREFOX_EXECUTABLE:process.env.ATLAS_CHROMIUM});
  const ctx=await browser.newContext({serviceWorkers:'allow'});
  await ctx.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const page=await ctx.newPage();
  await page.goto(origin);
  await page.waitForFunction(()=>window.booted && navigator.serviceWorker.controller);
  const snapshot=async(ver,p=page)=>p.evaluate(async v=>{
    const worker=Boolean(navigator.serviceWorker.controller);
    const response=await fetch('/vendor/flat-browser.js?v='+encodeURIComponent(v));
    const bytes=await response.arrayBuffer();
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
    const version=document.querySelector('script[type="module"]').getAttribute('src').split('?v=')[1];
    return {worker,version,hash,ok:response.ok};
  },ver);
  const original=await snapshot(oldVersion);
  assert.deepEqual(original,{worker:true,version:oldVersion,hash:base,ok:true});
  const oldTab=await ctx.newPage();await oldTab.goto(origin);await oldTab.waitForFunction(()=>window.booted && navigator.serviceWorker.controller);
  current='candidate';
  let partial=null;
  if(newVersion!==oldVersion){
    published='partial';
    await page.reload();await page.waitForFunction(()=>window.booted && navigator.serviceWorker.controller);
    partial=await snapshot(oldVersion);
    assert.deepEqual(partial,original,'incomplete new shell must retain old complete shell');
  }
  published='complete';
  await page.reload();await page.waitForFunction(()=>window.booted && navigator.serviceWorker.controller);
  const warm=await snapshot(newVersion);
  const kept=await snapshot(oldVersion,oldTab);
  const networkNewBundle=network.filter(x=>x.phase==='candidate'&& x.pathname==='/vendor/flat-browser.js').length;
  originEnabled=false;
  await page.reload();await page.waitForFunction(()=>window.booted && navigator.serviceWorker.controller);
  const offline=await snapshot(newVersion);
  originEnabled=true;
  const clean=await browser.newContext({serviceWorkers:'allow'});
  const cleanPage=await clean.newPage();await cleanPage.goto(origin);
  await cleanPage.waitForFunction(()=>window.booted && navigator.serviceWorker.controller);
  const fresh=await snapshot(newVersion,cleanPage);
  console.log(JSON.stringify({engine,base,candidate,oldVersion,newVersion,original,partial,warm,offline,kept,fresh,networkNewBundle}));
  assert.equal(fresh.hash,candidate,'cold client accepts candidate bundle');
  assert.equal(kept.hash,base,'older open tab continues using its exact bundle');
  assert.equal(warm.hash,candidate,'existing installation loads candidate online');
  assert.equal(offline.hash,candidate,'existing installation loads candidate offline');
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(done=>server.close(done));
}
