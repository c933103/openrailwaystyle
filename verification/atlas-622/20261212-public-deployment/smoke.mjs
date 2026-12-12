import {chromium} from 'playwright';
import {createServer} from 'node:http';
import net from 'node:net';
import {writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const host='10671435.xyz',base='https://'+host+'/', token='20261212-station-density-1';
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
const observed={seen,browser:browser.version(),cases:[]};
try{
 for(const canvas of [false,true]){
  const c=await browser.newContext({viewport:{width:860,height:640},serviceWorkers:'block'});
  try{
   await c.addInitScript(useCanvas=>{
    sessionStorage.setItem('atlas_manual_projection','mercator');
    if(useCanvas)localStorage.setItem('atlas_disable_webgl','1');
    Object.defineProperty(navigator.clipboard,'writeText',{value:async v=>{window.__testCopiedText=v;}});
   },canvas);
   const p=await c.newPage(), errors=[], assets=[];
   p.on('pageerror', e=>errors.push(e.message));
   p.on('response', r=>{if(r.url().startsWith(base)&&/(app\.mjs|world\.style\.json|map-model\.mjs)(\?|$)/.test(r.url()))assets.push([new URL(r.url()).pathname,r.status()]);});
   const res=await p.goto(base+'?mode=infrastructure&relief=0&stations=1#7.5/46.95/7.44',{waitUntil:'domcontentloaded',timeout:18000});
   assert.equal(res.status(),200);
   const exact=await p.evaluate(()=>document.querySelector('script[src^="app.mjs"]')?.getAttribute('src')); assert.equal(exact,'app.mjs?v='+token);
   const surface=p.locator(canvas?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas');
   await surface.waitFor({timeout:22000});
   const getView=async()=>{await p.locator('#share').click(); return p.evaluate(()=>new URL(window.__testCopiedText).hash);};
   const before=await getView();
   const station=await p.evaluate(()=>document.querySelector('#stations')?.checked);
   await p.mouse.move(402,320); await p.mouse.down(); await p.mouse.move(490,347,{steps:10}); await p.mouse.up();
   const moved=await getView();
   assert.notEqual(moved,before,'pan did not move the position share link');
   await p.mouse.move(395,290); await p.mouse.wheel(0,-110);
   let after;
   for(let i=0;i<10;i++){after=await getView();if(after.split('/')[0]!==moved.split('/')[0])break;await new Promise(r=>setTimeout(r,110));}
   assert.notEqual(after.split('/')[0],moved.split('/')[0],'wheel did not change the shared zoom');
   await surface.waitFor({timeout:3000});
   assert.equal(station,true);
   assert.deepEqual(errors,[]);
   observed.cases.push({canvas,exact,before,moved,after,assets,renderedSurface:true});
  }finally{await c.close();}
 }
} finally {
 await writeFile('smoke-result.json',JSON.stringify(observed,null,2)+'\n');
 await browser.close();for(const s of sockets)s.destroy();server.close();
}
