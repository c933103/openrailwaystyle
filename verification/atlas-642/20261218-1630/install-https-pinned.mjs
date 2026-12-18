import {createServer} from 'node:https';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const main=resolve('styles'),cand=resolve(process.cwd()+'-cand','styles');
const old='20261218-canvas-font-probe',next='20261218-curated-publisher-local';
const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.geojson':'application/geo+json','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const hashes=Object.fromEntries(await Promise.all([[old,main],[next,cand]].map(async ([tag,folder])=>[tag,await Promise.all(['app.mjs','station-fallback.mjs'].map(async name=>sha(await readFile(resolve(folder,name)))))])));
let tree=main, logs=[],offline=false;
const server=createServer({key:await readFile('/tmp/atlas642-local-only.key'),cert:await readFile('/tmp/atlas642-local-only.crt')},async (req,res)=>{
  try{
    const u=new URL(req.url,'https://127.0.0.1');
    const path=u.pathname==='/'?'index.html':decodeURIComponent(u.pathname).slice(1);
    const file=resolve(tree,path);
    if(!file.startsWith(tree+'/'))return res.writeHead(403).end();
    logs.push([path,u.searchParams.get('v')]);
    const body=path.startsWith('data/')?Buffer.from(JSON.stringify({complete:false,tiles:[],features:[],countries:{}})):await readFile(file);
    res.writeHead(200,{'content-type':types[extname(file)]||'application/octet-stream','content-length':body.length,'cache-control':'no-store'}).end(body);
  }catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='https://127.0.0.1:'+server.address().port;
const url=origin+'/?mode=infrastructure&background=map&language=en&relief=0&inactive=0&trackCounts=0#2/45/2';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,
 args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-zygote','--single-process','--in-process-gpu','--no-proxy-server','--ignore-certificate-errors-spki-list='+process.env.FIXTURE_SPKI,'--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const observations=[];let activePage;
try {
 const context=await browser.newContext({serviceWorkers:'allow',ignoreHTTPSErrors:true,viewport:{width:640,height:480}});
 // Playwright routes normal page loads; Chromium DNS additionally denies remote
 // requests from the service worker itself. No public provider supplies data.
 await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
 const page=await context.newPage();activePage=page;
 async function nav(p,stage,tag){
   await p.goto(url,{waitUntil:'domcontentloaded',timeout:20000});
   await p.waitForFunction(t=>document.querySelector('script[type=module][src^="app.mjs"]')?.src.endsWith('?v='+t),tag,{timeout:15000});
   await p.waitForFunction(()=>navigator.serviceWorker.controller,undefined,{timeout:20000});
   const actual=await sample(p,tag);
   assert.deepEqual(actual,hashes[tag]);
   observations.push({stage,tag,actual,offline,requests:logs.length,app:await p.evaluate(()=>({ready:document.body.dataset.mapReady,started:document.body.dataset.appStarted,status:document.querySelector('#map-status')?.textContent}))});
   console.error(stage+' OK');
 }
 async function sample(p,tag){
    return await p.evaluate(async t=>Promise.all(['app.mjs','station-fallback.mjs'].map(async name=>{
       const r=await fetch(name+'?v='+t);
       if(!r.ok)throw Error(name+' returned '+r.status);
       return [...new Uint8Array(await crypto.subtle.digest('SHA-256',await r.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');
    })),tag);
 }
 await nav(page,'installed main',old);
 const history=await context.newPage();
 await nav(history,'second main tab',old);
 tree=cand;
 await nav(page,'online upgrade',next);
 assert.deepEqual(await sample(history,old),hashes[old]);
 observations.push({stage:'old open tab retains its bytes',tag:old});
 await context.setOffline(true);offline=true;
 const reopen=await context.newPage();
 await nav(reopen,'offline upgrade reopen',next);
 await reopen.close();await context.setOffline(false);offline=false;
 tree=main;
 await nav(page,'online rollback',old);
 await context.setOffline(true);offline=true;
 const rollback=await context.newPage();
 await nav(rollback,'offline rollback reopen',old);
 assert.deepEqual(await sample(history,next),hashes[next]);
 observations.push({stage:'newer bytes retained across rollback',tag:next});
 console.log(JSON.stringify({browser:browser.version(),observations,hashes},null,2));
} catch(e) {
 console.log(JSON.stringify({browser:browser.version(),observations,hashes,requests:logs.slice(-35),page:await activePage?.evaluate(async()=>({ready:document.body.dataset.mapReady,started:document.body.dataset.appStarted,worker:!!navigator.serviceWorker.controller,register:(await navigator.serviceWorker.getRegistrations()).map(r=>[r.active?.state,r.installing?.state,r.waiting?.state]),cache:await caches.keys(),status:document.querySelector('#map-status')?.textContent})).catch(()=>null)},null,2));
 throw e;
} finally {await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
