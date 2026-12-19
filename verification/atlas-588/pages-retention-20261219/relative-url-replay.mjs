// Standalone browser smoke-test draft for #588. Node >= 20.
// Run with FIREFOX=/path/to/firefox or CHROMIUM=/path/to/chromium;
// with neither set, open the printed URL in an independent local browser.
// Root-only check: static import and computed worker/data URLs, not worker execution.
// Local headless Firefox did not reach the loopback server; no pass claimed.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const main = `import {marker} from './lazy.mjs'; export default {marker, moduleURL:import.meta.url,workerURL:new URL('vendor/terrain-3d-worker.js?v=old',import.meta.url).href,dataURL:new URL('./data/mainline-reference/',import.meta.url).href};`;
const sw = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 if(u.pathname!='/app.mjs'||!['raw','bound'].includes(u.searchParams.get('test')))return;
 e.respondWith(fetch('/_objects/app').then(r=>u.searchParams.get('test')==='raw'?r:new Response(r.body,{status:r.status,headers:r.headers})));
});`;
const script=`<script type=module>
try {
 await navigator.serviceWorker.register('/sw.js');
 if(!navigator.serviceWorker.controller) await new Promise(ok=>navigator.serviceWorker.addEventListener('controllerchange',ok,{once:true}));
 const raw=(await import('/app.mjs?v=old&test=raw')).default;
 const bound=(await import('/app.mjs?v=old&test=bound')).default;
 await fetch('/result',{method:'POST',body:JSON.stringify({raw,bound,ua:navigator.userAgent})});
} catch(e){ await fetch('/result',{method:'POST',body:JSON.stringify({error:String(e)})}); }
</script>`;
let resolve;
const result=new Promise(r=>resolve=r),requests=[];
const server=createServer(async(req,res)=>{
 const p=new URL(req.url,'http://localhost').pathname;
 requests.push([req.method,p]);
 res.setHeader('Cache-Control','no-store');
 if(p==='/result'&&req.method==='POST'){let b='';for await(const c of req)b+=c;resolve(JSON.parse(b));return res.end('ok');}
 if(p==='/'){res.setHeader('Content-Type','text/html');return res.end(script);}
 res.setHeader('Content-Type','text/javascript');
 if(p==='/sw.js')return res.end(sw);
 if(p==='/_objects/app')return res.end(main);
 if(p==='/lazy.mjs')return res.end('export const marker="logical-release";');
 if(p==='/_objects/lazy.mjs')return res.end('export const marker="object-namespace";');
 res.statusCode=404; res.end('missing');
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const base='http://127.0.0.1:'+server.address().port;
if(!process.env.FIREFOX && !process.env.CHROMIUM){console.log(base);await result.then(x=>console.log(JSON.stringify({x,requests})));server.close();}else{
const profile=await mkdtemp(join(tmpdir(),'atlas-objects-'));
const exe=process.env.FIREFOX||process.env.CHROMIUM;
const child=spawn(exe,process.env.FIREFOX?['--headless','--no-remote','--profile',profile,base]:['--headless','--disable-dev-shm-usage','--user-data-dir='+profile,base],{stdio:['ignore','ignore','inherit']});
let timer;
try{
 const actual=await Promise.race([result,new Promise((_,fail)=>timer=setTimeout(()=>fail(Error('Timed out before result; requests='+JSON.stringify(requests))),25000))]);
 assert.equal(actual.error,undefined);
 assert.equal(actual.raw.marker,'object-namespace');
 assert.equal(actual.bound.marker,'logical-release');
 assert.equal(new URL(actual.raw.moduleURL).pathname,'/_objects/app');
 assert.equal(new URL(actual.bound.moduleURL).pathname,'/app.mjs');
 assert.equal(new URL(actual.raw.workerURL).pathname,'/_objects/vendor/terrain-3d-worker.js');
 assert.equal(new URL(actual.bound.workerURL).pathname,'/vendor/terrain-3d-worker.js');
 assert.equal(new URL(actual.bound.dataURL).pathname,'/data/mainline-reference/');
 console.log(JSON.stringify({actual,requests}));
}finally{clearTimeout(timer);child.kill('SIGTERM');server.close();await rm(profile,{recursive:true,force:true}).catch(()=>{});}
}
