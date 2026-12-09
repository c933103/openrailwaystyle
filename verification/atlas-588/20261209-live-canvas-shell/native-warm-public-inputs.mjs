import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {extname,join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {firefox} from 'playwright';
const oldRoot='/tmp/atlas1940-line.dJmq/styles';
const newRoot='/tmp/atlas1940-shell.Buzb/styles';
const files=['index.live.html','sw.live.js','app.live.mjs','flat.live.js','/tmp/atlas1940-shell.Buzb/prior-flat.js'];
const [newHTML,worker,newApp,newFlat,oldFlat]=await Promise.all(files.map(f=>readFile(f)));
const sha=x=>createHash('sha256').update(x).digest('hex');
const old='20261209-curated-station-caption-1',fresh='20261209-canvas-retention-1';
let phase='before';
const requests=[],missing=[];
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.geojson':'application/geo+json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{
 try{
   const u=new URL(req.url,'http://test'),path=decodeURIComponent(u.pathname)==='/'?'/index.html':decodeURIComponent(u.pathname);
   if(path.includes('..')||!['GET','HEAD'].includes(req.method))return res.writeHead(400).end();
   if(['/index.html','/app.mjs','/sw.js','/vendor/flat-browser.js'].includes(path))requests.push([phase,path,u.search]);
   const next=phase==='after',root=next?newRoot:oldRoot;
   let bytes;
   if(path==='/vendor/flat-browser.js')bytes=next?newFlat:oldFlat;
   else if(path==='/sw.js')bytes=worker;
   else if(next&&path==='/index.html')bytes=newHTML;
   else if(next&&path==='/app.mjs')bytes=newApp;
   else if(path.startsWith('/data/'))return res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'}).end('{"tiles":[],"features":[],"countries":{}}');
   else bytes=await readFile(resolve(root,'.'+path));
   res.writeHead(200,{'content-type':types[extname(path)]??'application/octet-stream','cache-control':'no-store','content-length':bytes.length});
   res.end(req.method==='HEAD'?undefined:bytes);
 }catch{missing.push([phase,req.url]);res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const url=origin+'/?mode=infrastructure&background=plain&language=en&relief=0&transport=0&stations=0&names=0#9/35.68/139.76';
const browser=await firefox.launch({headless:true,executablePath:process.env.BROWSER_BIN,firefoxUserPrefs:{'webgl.disabled':true},proxy:{server:'http://127.0.0.1:9',bypass:'127.0.0.1,localhost'}});
const ctx=await browser.newContext({serviceWorkers:'allow',viewport:{width:1220,height:800}});
await ctx.addInitScript(()=>localStorage.setItem('atlas_disable_webgl','1'));
const consoleErrors=[];
const browserRequests=[];
function watch(page,label){
  page.on('pageerror',err=>consoleErrors.push([label,err.message]));
  page.on('request',req=>{const u=new URL(req.url());if(u.pathname==='/vendor/flat-browser.js')browserRequests.push([label,u.search,req.resourceType()]);});
  return page;
}
const readHash=(page,token)=>page.evaluate(async token=>{
 const response=await fetch('/vendor/flat-browser.js?v='+token);
 if(!response.ok)throw Error('asset '+response.status);
 return [...new Uint8Array(await crypto.subtle.digest('SHA-256',await response.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');
},token);
const docToken=page=>page.locator('script[type="module"][src^="app.mjs"]').getAttribute('src');
const mapReady=page=>page.waitForFunction(()=>{
 const c=document.querySelector('canvas.atlas-flat-preview');
 return c?.width&&c?.height&&c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data[3]===255;
},null,{timeout:18000});
const result={environment:'native Firefox, same loopback origin and one installed service worker, external network disabled; exact live HTML/app/bundle/worker replayed; fixture registers the worker explicitly because app auto-registration requires HTTPS',hashes:files.slice(0,4).map((p,i)=>[p,sha([newHTML,worker,newApp,newFlat][i])]),oldBundle:sha(oldFlat),browserRequests,requests,missing,consoleErrors};
try{
 const initial=watch(await ctx.newPage(),'old');
 await initial.goto(url,{waitUntil:'domcontentloaded',timeout:16000});
 assert.equal(await docToken(initial),'app.mjs?v='+old);
 await initial.evaluate(()=>navigator.serviceWorker.register('/sw.js').then(()=>true));
 await initial.waitForFunction(()=>navigator.serviceWorker.controller!==null,null,{timeout:17000});
 await mapReady(initial);result.old=await readHash(initial,old);assert.equal(result.old,sha(oldFlat));
 phase='after';
 const returning=watch(await ctx.newPage(),'online-return');
 await returning.goto(url,{waitUntil:'domcontentloaded',timeout:16000});
 assert.equal(await docToken(returning),'app.mjs?v='+fresh);
 assert.ok(await returning.evaluate(()=>!!navigator.serviceWorker.controller));await mapReady(returning);
 assert.ok(browserRequests.some(([label,q,type])=>label==='online-return'&&q==='?v='+fresh&&type==='script'),'application must itself load the new Canvas module');
 result.online=await readHash(returning,fresh);assert.equal(result.online,sha(newFlat));
 await ctx.setOffline(true);
 const offline=watch(await ctx.newPage(),'offline-return');
 await offline.goto(url,{waitUntil:'domcontentloaded',timeout:16000});assert.equal(await docToken(offline),'app.mjs?v='+fresh);await mapReady(offline);
 result.offline=await readHash(offline,fresh);result.oldStillOpen=await readHash(initial,old);
 assert.equal(result.offline,sha(newFlat));assert.equal(result.oldStillOpen,sha(oldFlat));
 assert.equal(requests.filter(([phase,path,q])=>phase==='after'&&path==='/vendor/flat-browser.js'&&q==='?v='+fresh).length,1);
 assert.equal(requests.filter(([phase,path,q])=>phase==='after'&&path==='/vendor/flat-browser.js'&&q==='?v='+old).length,0);
 result.passed=true;
}catch(err){result.error=err.message;throw err;}
finally{await writeFile('native-warm-result.json',JSON.stringify(result,null,2)+'\n');await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
