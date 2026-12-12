import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createHash} from 'node:crypto';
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
assert.notEqual(inputs.old.bundle,inputs.new.bundle);
assert.equal(inputs.old.worker,inputs.new.worker,'same stock worker manages both generations');
assert.notEqual(inputs.old.token,inputs.new.token);
let state='old',fail=false;
const requests=[];
const server=createServer(async(req,res)=>{
 try{
  const u=new URL(req.url,'http://127.0.0.1');
  const path=u.pathname==='/'?'index.html':u.pathname.slice(1), version=u.searchParams.get('v');
  requests.push({state,path,version,fail});
  if(fail&&path===asset&&version===inputs.new.token){res.writeHead(503);return res.end()}
  const root=roots[state], file=resolve(root,path);
  if(!file.startsWith(root+'/')){res.writeHead(403);return res.end()}
  const body=await readFile(file);
  res.writeHead(200,{'content-type':ext[extname(file)]??'application/octet-stream','cache-control':'no-cache'});res.end(body);
 }catch{res.writeHead(404).end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--disable-background-networking','--no-proxy-server']});
 const ctx=await browser.newContext({viewport:{width:960,height:640},serviceWorkers:'allow'});
 await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 await ctx.addInitScript(()=>localStorage.setItem('atlas_disable_webgl','1'));
 const path='/?relief=0#10/47.91/106.91';
 const old=await ctx.newPage();
 await old.goto(origin+path,{waitUntil:'domcontentloaded'});
 await old.evaluate(()=>navigator.serviceWorker.register('/sw.js'));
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
 const first=await run(old,'old');
 state='new'; fail=true;
 const failed=await ctx.newPage();
 await failed.goto(origin+path,{waitUntil:'domcontentloaded'});
 const fallback=await run(failed,'old');
 assert.ok(requests.some(x=>x.path===asset&&x.version===inputs.new.token&&x.fail));
 fail=false;
 const newer=await ctx.newPage();
 await newer.goto(origin+path,{waitUntil:'domcontentloaded'});
 const upgraded=await run(newer,'new');
 await ctx.setOffline(true);
 const pinned=await ctx.newPage();await pinned.goto(origin+path,{waitUntil:'domcontentloaded'});
 const offlineNew=await run(pinned,'new'),offlineOld=await run(old,'old');
 await writeFile(out,JSON.stringify({browser:browser.version(),inputs,first,fallback,upgraded,offlineNew,offlineOld},null,2)+'\n');
 await ctx.close();
}finally{await browser?.close();server.closeAllConnections();server.close()}
