import {chromium} from 'playwright';
import {createServer} from 'node:http';
import net from 'node:net';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const host='10671435.xyz',base='https://'+host+'/',cache='atlas-shell-131';
const hash=b=>createHash('sha256').update(b).digest('hex');
const prior='20261211-canvas-station-copy-1',next='20261212-shared-map-link-1';
const oldApp=await readFile(process.env.OLD+'/app.mjs','utf8');
const oldIndex=await readFile(process.env.OLD+'/index.html','utf8');
const newApp=await readFile('app.mjs','utf8');
const server=createServer((req,res)=>res.writeHead(403).end());
const seen={permitted:0,blocked:0}, upstream=new URL(process.env.HTTPS_PROXY);
assert.equal(upstream.protocol,'http:');assert.equal(upstream.username,'');
const sockets=new Set();
server.on('connect',(req, client,head)=>{
  client.on('error',()=>{}); sockets.add(client); client.on('close',()=>sockets.delete(client));
  if(req.url!==host+':443'){seen.blocked++;client.end('HTTP/1.1 403 Forbidden\r\n\r\n');return;}
  seen.permitted++;
  const nc=net.connect(+upstream.port||80,upstream.hostname,()=>nc.write('CONNECT '+req.url+' HTTP/1.1\r\nHost: '+req.url+'\r\n\r\n'));
  sockets.add(nc); nc.on('close',()=>{sockets.delete(nc);client.destroy()}); client.on('close',()=>nc.destroy());nc.on('error',()=>client.destroy());
  nc.once('data',chunk=>{client.write(chunk); if(head.length)nc.write(head); nc.pipe(client);client.pipe(nc);});
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM,headless:true,proxy:{server:'http://127.0.0.1:'+server.address().port},args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-background-networking']});
const result={seen,oldAppSha256:hash(oldApp),liveAppSha256:hash(newApp),cases:[]};
try{
 for(const mode of ['late-webgl','explicit-canvas']){
  const c=await browser.newContext({viewport:{width:1000,height:650}});
  try{
   await c.addInitScript(mode=>{
    sessionStorage.setItem('atlas_manual_projection','mercator');
    if(mode==='explicit-canvas')localStorage.setItem('atlas_disable_webgl','1');
    const native=HTMLCanvasElement.prototype.getContext; window.__checks=[];
    HTMLCanvasElement.prototype.getContext=function(type,...args){
     if(!/^webgl/.test(type))return native.call(this,type,...args);
     const gl=mode==='late-webgl'&&this.isConnected?null:native.call(this,type,...args);
     window.__checks.push([this.isConnected,Boolean(gl)]);return gl;
    };
   },mode);
   // Only this setup navigation is fulfilled locally; actual app and worker reads go to public same origin.
   await c.route(base+'__atlas_local_seed_only',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>Disposable Atlas test seed</title>'}));
   const seed=await c.newPage();
   const native=await c.newPage(); const nativeResponse=await native.goto(base+'sw.js',{timeout:15000}); console.log('native-http',nativeResponse.status()); await native.close();
   await seed.goto(base+'__atlas_local_seed_only',{timeout:25000});
   await seed.evaluate(async ({prior,oldApp,oldIndex,cache})=>{
    const b=await caches.open(cache);
    const r=(x,m)=>new Response(x,{headers:{'Content-Type':m}});
    await b.put('/app.mjs?v='+prior,r(oldApp,'text/javascript'));
    await b.put('/app.mjs',r(oldApp,'text/javascript'));
    await b.put('/',r(oldIndex,'text/html'));
    await b.put('/__versions',r(JSON.stringify([prior]),'application/json'));
    await navigator.serviceWorker.register('/sw.js');
   },{prior,oldApp,oldIndex,cache});
   const observed={mode};result.cases.push(observed);
   await seed.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),{}, {timeout:55000});
   const p=await c.newPage();
   const link='#14/46.375/31.25';
   const resp=await p.goto(base+'?mode=infrastructure&relief=0&testMarker=keep'+link,{timeout:35000,waitUntil:'domcontentloaded'});
   observed.responseFromWorker=resp.fromServiceWorker();
   await p.locator('canvas.atlas-flat-preview').waitFor({timeout:25000});
   Object.assign(observed,await p.evaluate(async ({cache,prior,next})=>{
    const b=await caches.open(cache), versions=await(await b.match('/__versions')).json();
    async function key(v){const r=await b.match('/app.mjs?v='+v);return r?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await r.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join(''):null;}
    return {documentUrl:location.href,token:document.querySelector('script[src^="app.mjs"]')?.src?.split('?v=')[1],center:document.getElementById('map').dataset.flatCenter,checks:window.__checks,versions,oldPinned:await key(prior),newPinned:await key(next)};
   },{cache,prior,next}));
   assert.ok(observed.responseFromWorker);
   assert.equal(observed.token,next);
   assert.equal(observed.oldPinned,result.oldAppSha256);
   assert.equal(observed.newPinned,result.liveAppSha256);
   assert.deepEqual(observed.versions,[next,prior]);
   assert.equal(new URL(observed.documentUrl).hash,link);
   assert.equal(new URL(observed.documentUrl).searchParams.get('testMarker'),'keep');
   const centre=observed.center.split(',').map(Number);
   assert.ok(centre.every((v,i)=>Math.abs(v-[31.25,46.375][i])<1e-8));
   if(mode==='late-webgl')assert.ok(observed.checks.some(v=>!v[0]&&v[1])&&observed.checks.some(v=>v[0]&&!v[1])); else assert.deepEqual(observed.checks,[]);
   observed.pass=true;
  }catch(e){result.cases.at(-1)?.error===undefined&&result.cases.push({mode,error:String(e).slice(0,600)});}
  finally{await c.close();await writeFile('live-final.json',JSON.stringify(result,null,2)+'\n');}
 }
}finally{await browser.close();for(const s of sockets)s.destroy();server.close();console.log(JSON.stringify(result));}
