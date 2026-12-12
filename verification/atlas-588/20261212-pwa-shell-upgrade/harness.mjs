import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, extname, join } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const [old,current,result]=process.argv.slice(2);
const hash=b=>createHash('sha256').update(b).digest('hex');
const names=['index.html','app.mjs','sw.js'];
const data=new Map();
for (const [format,dir] of [['old',old],['new',current]]) {
 for (const name of names) data.set(format+':'+name, await readFile(join(dir,name)));
}
const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.css':'text/css','.geojson':'application/json','.png':'image/png','.svg':'image/svg+xml'};
let state='old',fault=false, records=[];
const server=createServer(async (req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1'), path=u.pathname==='/'?'index.html':u.pathname.slice(1);
 const rec={t:performance.now(), path, version:u.searchParams.get('v'), state, status:0, bodyBytes:0}; records.push(rec);
 try{
  if(fault&&path==='feature-inspector.mjs'&&rec.version?.includes('shared-map-link')){rec.status=503;return res.writeHead(503).end();}
  const root=state==='old'?old:current;
  const file=resolve(root,path);
  if(!file.startsWith(root+'/'))throw new Error('out of root');
  let body=data.get(state+':'+path);
  if(!body){try{body=await readFile(file);}catch(e){if(state!=='old')throw e;body=await readFile(resolve(current,path));}}
  rec.status=200;rec.bodyBytes=body.length;
  res.writeHead(200,{'content-type':types[extname(path)]??'application/octet-stream','cache-control':'no-cache'}).end(body);
 }catch{rec.status=404;res.writeHead(404).end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--disable-background-networking','--no-proxy-server']});
const h=await readFile(join(current,'index.html'),'utf8');
const newToken=h.match(/src="app\.mjs\?v=([^"]+)/)[1];
const oldToken=(await readFile(join(old,'index.html'),'utf8')).match(/src="app\.mjs\?v=([^"]+)/)[1];
const out=[];
try{
 for(const [renderer,inject] of [['webgl',false],['canvas',false],['canvas',true],['webgl',true]]){
  records=[];state='old';fault=false;
  const c=await browser.newContext({viewport:{width:1000,height:650}});
  try{
   await c.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort());
   await c.addInitScript(renderer=>{if(renderer==='canvas')localStorage.setItem('atlas_disable_webgl','1');},renderer);
   const page=await c.newPage(); await page.on('pageerror',e=>console.error('PAGE',e.message));
   await page.goto(base+'/#11/35.68/139.76',{waitUntil:'domcontentloaded',timeout:30000});
   await page.evaluate(()=>navigator.serviceWorker.register('/sw.js')); await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),{},{timeout:12000}).catch(e=>{ console.error(records.filter(x=>x.status!==200));throw e; });
   async function stateOf(p){
    return p.evaluate(async ({o,n})=>{
     const keys=await caches.keys(), sets=[];
     for(const name of keys.filter(v=>v.startsWith('atlas-shell'))){
      const c=await caches.open(name), r=await c.match('/__versions');
      if(r)sets.push({versions:await r.json()});
     }
     const hashes={};for(const v of [o,n]){
      const cached=await caches.match('/app.mjs?v='+v);
      hashes[v]=cached?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await cached.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join(''):null;
     }
     return {token:document.querySelector('script[src^="app.mjs"]')?.src?.split('?v=')[1],versions:sets,hashes,controlled:!!navigator.serviceWorker.controller,hash:location.hash};
    },{o:oldToken,n:newToken});
   }
   assert.equal((await stateOf(page)).hashes[oldToken],hash(data.get('old:app.mjs')));
   const next=await c.newPage(); state='new';
   const row={renderer,inject,oldToken,newToken,steps:[]};out.push(row);
   async function phase(label, offline=false){
    const mark=records.length,start=performance.now();
    if(offline)await c.setOffline(true);
    const resp=await next.goto(base+'/?probe='+label+'#11/35.68/139.76',{waitUntil:'domcontentloaded',timeout:45000});
    const ms=performance.now()-start, effective=await stateOf(next);
    const network=records.slice(mark).filter(r=>r.version===newToken);
    row.steps.push({label,ms,fromWorker:resp.fromServiceWorker(),effective,requests:network.length,successful:network.filter(v=>v.status===200).length,bytes:network.reduce((a,b)=>a+b.bodyBytes,0)});
    assert.ok(effective.controlled);assert.equal(effective.hashes[oldToken],hash(data.get('old:app.mjs')));
    return effective;
   }
   if(inject){fault=true;const failed=await phase('failure');assert.equal(failed.token,oldToken);assert.equal(failed.hashes[newToken],null);fault=false;}
   const effective=await phase('upgrade');assert.equal(effective.token,newToken);assert.equal(effective.hashes[newToken],hash(data.get('new:app.mjs')));
   const repeat=await phase('repeat');assert.equal(repeat.token,newToken);
   const offline=await phase('offline',true);assert.equal(offline.token,newToken);
   const oldHash=await page.evaluate(async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await (await fetch('/app.mjs?v='+v)).arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join(''),oldToken);
   assert.equal(oldHash,hash(data.get('old:app.mjs')));
   row.oldTabHash=oldHash;
   await writeFile(result,JSON.stringify(out,null,2)+'\n');console.log(renderer,inject,row.steps.map(s=>[s.label,Math.round(s.ms),s.requests,s.bytes]));
  }finally{await c.close();}
 }
}finally{await browser.close();server.close();}
