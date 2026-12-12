import { chromium, firefox } from 'playwright';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, extname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { addDigestReuse, countCacheWrites } from './staging-worker.mjs';
import assert from 'node:assert/strict';
const [old,current,result]=process.argv.slice(2);
const hash=b=>createHash('sha256').update(b).digest('hex');
const names=['index.html','app.mjs','sw.js'];
const data=new Map();
for (const [format,dir] of [['old',old],['new',current]]) {
 for (const name of names) data.set(format+':'+name, await readFile(join(dir,name)));
}
const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.css':'text/css','.geojson':'application/json','.png':'image/png','.svg':'image/svg+xml'};
const MIME=path=>types[extname(path)]??'application/octet-stream';
const worker=data.get('new:sw.js').toString();
const wasm=await readFile(new URL('./vendor/package/dist/sha256.umd.min.js',import.meta.url),'utf8');
const js=await readFile(new URL('./vendor/noble/sha256-probe.js',import.meta.url),'utf8');
assert.equal(hash(js),'3816b3df3a2a88613064980686a0dc9ce2785700579c3b738f75a76b333f6497');
assert.equal(hash(wasm),'ed7f5896b41aba98909ab143264c5b2ae5c81abf2e47f08dd2d1c0d02ce623de');
const paths=JSON.parse('['+worker.match(/const PRECACHE = \[(.*)\];/)[1].replace('...LIBRARIES',worker.match(/const LIBRARIES = \[(.*)\];/)[1]).replaceAll("'",'"')+']').filter(x=>x!=='./');
const pins=Object.fromEntries(await Promise.all(paths.map(async p=>[p,{sha:hash(await readFile(join(current,p))),type:MIME(p)}])));
const compressed=new Map();
function gzipFor(body) {
  const key=hash(body);
  if (!compressed.has(key)) compressed.set(key,gzipSync(body,{level:6}));
  return compressed.get(key);
}
let state='old',fault='', arm='stock', records=[], gate;
const server=createServer(async (req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1'), path=u.pathname==='/'?'index.html':u.pathname.slice(1);
 const rec={t:performance.now(), path, version:u.searchParams.get('v'), state, status:0, bodyBytes:0, gzipBytes:0}; records.push(rec);
 try{
  if(fault==='origin-drop'){req.socket.destroy();return;}
  if(fault==='503'&&path==='feature-inspector.mjs'&&rec.version?.includes('shared-map-link')){rec.status=503;return res.writeHead(503).end();}
  if(fault.startsWith('late-')&&path==='feature-inspector.mjs'&&rec.version===newToken){
   const v=fault;gate.note();await gate.wait;
   if(v==='late-503'){rec.status=503;return res.writeHead(503).end();}
   const original=await readFile(resolve(current,path));
   const wrong=Buffer.concat([original,Buffer.from('\n/* delayed valid HTTP error */')]);
   const gz=gzipFor(wrong);rec.status=200;rec.bodyBytes=wrong.length;rec.gzipBytes=gz.length;
   return res.writeHead(200,{'content-type':MIME(path),'content-encoding':'gzip','content-length':gz.length,'cache-control':'no-cache'}).end(gz);
  }
  const root=state==='old'?old:current;
  const file=resolve(root,path);
  if(!file.startsWith(root+'/'))throw new Error('out of root');
  if(path==='__shell-probe.json'){
   if(fault==='manifest404'){rec.status=404;return res.writeHead(404).end();}
   const manifest=Buffer.from(JSON.stringify({version:fault==='manifest-stale'?oldToken:newToken,files:pins}));
   const gz=gzipFor(manifest);rec.status=200;rec.bodyBytes=manifest.length;rec.gzipBytes=gz.length;
   return res.writeHead(200,{'content-type':'application/json','content-encoding':'gzip','content-length':gz.length,'cache-control':'no-store'}).end(gz);
  }
  let body=path==='sw.js'?Buffer.from(countCacheWrites(arm==='stock'?worker:addDigestReuse(((arm==='wasm'||arm==='stage')?wasm+'\n;\n':arm==='js'?js+'\n;\n':'')+worker,true,4,arm==='wasm'||arm==='js'||arm==='stage',arm==='stage'))):data.get(state+':'+path);
  if(!body){try{body=await readFile(file);}catch(e){if(state!=='old')throw e;body=await readFile(resolve(current,path));}}
  if(fault==='mismatch'&&path==='feature-inspector.mjs'&&rec.version===newToken)body=Buffer.concat([body,Buffer.from('\n/* wrong successful response */')]);
  const gz=gzipFor(body);
  rec.status=200;rec.bodyBytes=body.length;rec.gzipBytes=gz.length;
  res.writeHead(200,{'content-type':MIME(path),'content-encoding':'gzip','content-length':gz.length,'cache-control':'no-cache'}).end(gz);
 }catch{rec.status=404;res.writeHead(404).end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const base='http://127.0.0.1:'+server.address().port;
const browser=await (process.env.FIREFOX?(process.env.FIREFOX_PLAYWRIGHT?createRequire(import.meta.url)(process.env.FIREFOX_PLAYWRIGHT).firefox:firefox):chromium).launch({headless:!process.env.HEADED,executablePath:process.env.FIREFOX??process.env.CHROMIUM,...(process.env.FIREFOX?{firefoxUserPrefs:{'network.proxy.type':1,'network.proxy.http':'127.0.0.1','network.proxy.http_port':1,'network.proxy.ssl':'127.0.0.1','network.proxy.ssl_port':1,'network.proxy.no_proxies_on':'127.0.0.1,localhost'}}:{}),args:process.env.FIREFOX?[]:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--disable-background-networking','--no-proxy-server']});
const h=await readFile(join(current,'index.html'),'utf8');
const newToken=h.match(/src="app\.mjs\?v=([^"]+)/)[1];
const oldToken=(await readFile(join(old,'index.html'),'utf8')).match(/src="app\.mjs\?v=([^"]+)/)[1];
const out=[];
try{
 const scenarios=[['stage','canvas','late-mismatch'],['stage','canvas','late-503']];
 for(const [candidate,renderer,inject,corrupt] of scenarios){
  arm=candidate;records=[];state='old';fault='';
  const c=await browser.newContext({viewport:{width:1000,height:650}});
  try{
   await c.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort());
   await c.addInitScript(renderer=>{if(renderer==='canvas')localStorage.setItem('atlas_disable_webgl','1');},renderer);
   console.error('PROFILE',arm,renderer,inject);const page=await c.newPage(); await page.on('pageerror',e=>console.error('PAGE',e.message));
   await page.goto(base+'/#11/35.68/139.76',{waitUntil:'domcontentloaded',timeout:30000});
   console.error('HTML loaded');await page.evaluate(()=>navigator.serviceWorker.register('/sw.js'));console.error('worker registered'); await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),{},{timeout:12000}).catch(e=>{ console.error(records.filter(x=>x.status!==200));throw e; });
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
     const newPins=(await (await caches.open(keys.find(v=>v.startsWith('atlas-shell')))).keys()).filter(k=>new URL(k.url).searchParams.get('v')===n).length;
     const [counters]=await Promise.all([new Promise((resolve,reject)=>{
       const port=new MessageChannel();const timer=setTimeout(()=>reject(new Error('worker counter response timed out')),4000);port.port1.onmessage=e=>{clearTimeout(timer);resolve(e.data);};
       navigator.serviceWorker.controller.postMessage('probe-counter',[port.port2]);
     })]);
     return {scratch:keys.filter(k=>k.startsWith('atlas-probe-scratch-')),newPins,assetWrites:counters.assetWrites,writeKeys:counters.keys,readStats:counters.reads.filter(x=>x.version===n).slice(-1)[0]??null,token:document.querySelector('script[src^="app.mjs"]')?.src?.split('?v=')[1],versions:sets,hashes,controlled:!!navigator.serviceWorker.controller,hash:location.hash};
    },{o:oldToken,n:newToken});
   }
   assert.equal((await stateOf(page)).hashes[oldToken],hash(data.get('old:app.mjs')));
   if(corrupt) await page.evaluate(async ({v,p,type})=>{
     const [name]=await caches.keys().then(x=>x.filter(n=>n.startsWith('atlas-shell-')));
     const active=await caches.open(name);
     const old=await active.match(p+'?v='+v); if(!old)throw Error('corruption fixture absent');
     const changed=new Uint8Array(await old.arrayBuffer());changed[changed.length-3]^=1;
     await active.put(p+'?v='+v,new Response(changed,{headers:{'content-type':type}}));
   },{v:oldToken,p:'/world.style.json',type:pins['world.style.json'].type});
   const next=await c.newPage(); state='new';
   const row={arm,renderer,inject,corrupt:!!corrupt,oldToken,newToken,steps:[]};out.push(row);
   let priorWrites=(await stateOf(page)).assetWrites;
   async function phase(label, offline=false){
    const mark=records.length,start=performance.now();
    if(offline){if(process.env.FIREFOX)fault='origin-drop';else await c.setOffline(true);}
    const resp=await next.goto(base+'/?probe='+label+'#11/35.68/139.76',{waitUntil:'domcontentloaded',timeout:45000});
    const ms=performance.now()-start, effective=await stateOf(next);
    const network=records.slice(mark).filter(r=>r.version===newToken);
    const assetWrites=effective.assetWrites-priorWrites;const writeKeys=effective.writeKeys.slice(priorWrites);delete effective.writeKeys;priorWrites=effective.assetWrites;
    row.steps.push({label,ms,assetWrites,writeKeys,fromWorker:resp.fromServiceWorker(),effective,requests:network.length,successful:network.filter(v=>v.status===200).length,bytes:network.reduce((a,b)=>a+b.bodyBytes,0),gzipBytes:network.reduce((a,b)=>a+b.gzipBytes,0),manifest:network.filter(r=>r.path==='__shell-probe.json'),paths:network.map(r=>r.path)});
    assert.ok(effective.controlled);assert.deepEqual(effective.scratch,[]);assert.equal(effective.hashes[oldToken],hash(data.get('old:app.mjs')));
    return effective;
   }
   if(inject.startsWith('late-')){
     fault=inject;gate={};gate.wait=new Promise(resolve=>gate.release=resolve);
     let holdCount=0;gate.note=()=>holdCount++;
     const another=await c.newPage();const pending=Promise.all([
       next.goto(base+'/?probe=race-1#11/35.68/139.76',{waitUntil:'domcontentloaded',timeout:16000}),
       another.goto(base+'/?probe=race-2#11/35.68/139.76',{waitUntil:'domcontentloaded',timeout:16000})
     ]);
     // Release the gate even when the guard fails, to avoid stranding navigation.
     void pending.catch(()=>{});
     try{
       const observe=()=>page.evaluate(async({v})=>{
          const keys=await caches.keys();
          const name=keys.find(x=>x.startsWith('atlas-probe-scratch-'));
          if(!name)return null;
          const stage=await (await caches.open(name)).keys();
          if(!stage.length)return null;
          const current=await caches.open(keys.find(k=>k.startsWith('atlas-shell-')));
          const recorded=await current.match('/__versions');
          const keysDuring=await current.keys();
          const hashesNew=Boolean(await current.match('/app.mjs?v='+v));
          return {scratch:keys.filter(x=>x.startsWith('atlas-probe-scratch-')),stagedKeys:stage.map(x=>new URL(x.url).pathname),newPins:keysDuring.filter(k=>new URL(k.url).searchParams.get('v')===v).length,hashesNew,versions:recorded?await recorded.json():[]};
       },{v:newToken});
       let pre;for(let i=0;i<100&&!pre;i++){pre=await observe();if(!pre)await new Promise(ok=>setTimeout(ok,30));}
       assert.ok(pre,JSON.stringify({holdCount,essential:records.filter(r=>r.path==='feature-inspector.mjs').slice(-4)}));
       assert.deepEqual(pre.stagedKeys,['/__atlas_probe_staging']);
       assert.equal(pre.scratch.length,1);
       assert.equal(pre.newPins,0);assert.equal(pre.hashesNew,false);
       assert.deepEqual(pre.versions,[oldToken]);
       row.precommit=pre;
     }finally{gate.release();}
     await pending;
     const views=await Promise.all([next,another].map(stateOf));
     for(const old of views){
       assert.equal(old.token,oldToken);assert.equal(old.newPins,0);assert.equal(old.hashes[newToken],null);
       assert.deepEqual(old.scratch,[]);assert.deepEqual(old.versions,[{versions:[oldToken]}]);
     }
     assert.equal(holdCount,2);row.raced=views;row.heldResponses=holdCount;fault='';await another.close();
   }else if(inject){
     fault=inject;
     if(inject==='503'||inject==='mismatch'){const failed=await phase('failure');assert.equal(failed.token,oldToken);assert.equal(failed.newPins,0);assert.equal(failed.hashes[newToken],null);assert.deepEqual(failed.versions,[{versions:[oldToken]}]);await new Promise(r=>setTimeout(r,250));fault='';}
   }
   const effective=await phase('upgrade');assert.equal(effective.token,newToken);assert.equal(effective.hashes[newToken],hash(data.get('new:app.mjs')));
   const inspected=await next.evaluate(async ({token,files})=>{
     const entries=[];
     for (const path of files) {
       const url=path+'?v='+token, cached=await caches.match(url);
       if(!cached) {entries.push({path,missing:true});continue;}
       const sum=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await cached.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
       entries.push({path,sum,responseUrl:cached.url,type:cached.headers.get('content-type')});
     }
     return {entries};
   },{token:newToken,files:paths.filter(p=>!p.startsWith('vendor/maplibre-gl-'))});
   for(const v of inspected.entries){assert.equal(v.sum,pins[v.path].sha,v.path);assert.equal(v.type,pins[v.path].type,v.path);}
   row.verifiedCount=inspected.entries.length;
   row.syntheticCount=inspected.entries.filter(v=>v.responseUrl==='').length;
   if(corrupt)assert.ok(row.steps.at(-1).paths.includes('world.style.json'));
   if(arm!=='stock'&&!inject&&!corrupt)assert.ok(row.syntheticCount>50&&row.steps.at(-1).paths.length<30);
   if(inject==='manifest404'||inject==='manifest-stale')assert.equal(row.syntheticCount,0);
   const upgradeStats=row.steps.at(-1).effective.readStats;
   if(arm!=='stock'){
    assert.equal(upgradeStats.accepted,row.syntheticCount);
    assert.equal(upgradeStats.mismatch,corrupt?17:16);
    assert.equal(upgradeStats.inFlight,0);
    assert.ok(upgradeStats.peakConcurrent<=4);
    if(arm==='wasm'||arm==='js'||arm==='stage'){
     assert.equal(upgradeStats.wasmCalls,1);assert.equal(upgradeStats.streamBytes,2218977);
     assert.ok(upgradeStats.maxChunkBacking<=65536);
    }
   }
   const repeat=await phase('repeat');assert.equal(repeat.token,newToken);
   
   if(!process.env.FIREFOX)assert.equal(row.steps.at(-1).assetWrites,0);
   const offline=await phase(process.env.FIREFOX?'origin-drop':'offline',true);assert.equal(offline.token,newToken);
   const oldHash=await page.evaluate(async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await (await fetch('/app.mjs?v='+v)).arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join(''),oldToken);
   assert.equal(oldHash,hash(data.get('old:app.mjs')));
   row.oldTabHash=oldHash;
   await writeFile(result,JSON.stringify(out,null,2)+'\n');console.log(arm,renderer,inject,corrupt,row.syntheticCount,upgradeStats,row.steps.map(s=>[s.label,Math.round(s.ms),s.requests,s.bytes,s.gzipBytes,s.assetWrites]));
  }finally{await c.close();}
 }
}finally{await browser.close();server.close();}
