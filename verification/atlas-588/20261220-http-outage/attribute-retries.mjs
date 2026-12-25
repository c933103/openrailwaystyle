import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:https';
import {createHash} from 'node:crypto';
const {firefox}=await import(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const source=await readFile('./stock.js');
const pin='075b9c0a6ea11fd0ffc519e11f4fdb55b0190a1e';
assert.equal(createHash('sha1').update('blob '+source.length+'\0').update(source).digest('hex'),pin);
const row=[], replies=[];
const html='<!doctype html><html data-flat-entry="staged"><body><script type="module" src="app.mjs?v=fixture-release"></script></body></html>';
let gate='pass';
const srv=createServer({key:await readFile('key.pem'),cert:await readFile('cert.pem')},(req,res)=>{
  const u=new URL(req.url,'https://127.0.0.1'); const id=req.headers['x-atlas-replay'];
  if(id) row.push({id,gate,path:u.pathname,query:u.search});
  if(id&&gate==='reset') return req.socket.destroy();
  if(id&&gate==='http503') return res.writeHead(503,{'cache-control':'no-store'}).end('temporarily unavailable');
  const type=u.pathname==='/atlas/'?'text/html':'text/javascript';
  res.writeHead(200,{'content-type':type,'cache-control':'no-store'});
  return res.end(u.pathname==='/atlas/'?html:u.pathname==='/atlas/sw.js'?source:u.pathname.includes('fixture-full')?'verified fixture bytes':'/* fixture shell */');
});
await new Promise((ok,fail)=>srv.once('error',fail).listen(0,'127.0.0.1',ok));
const base='https://127.0.0.1:'+srv.address().port+'/atlas/';
const br=await firefox.launch({headless:!process.env.DISPLAY,executablePath:process.env.REAL_FIREFOX,firefoxUserPrefs:{'network.proxy.type':0}});
try{
 const ctx=await br.newContext({ignoreHTTPSErrors:true});
 // This fixture names no public dependencies. Browser routing is deliberately not used:
 // it can disable cache or intercept below the Service Worker.
 const page=await ctx.newPage();await page.goto(base);
 await page.evaluate(async()=>{await navigator.serviceWorker.register('sw.js');await navigator.serviceWorker.ready;});
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
 const exercise=async(g,path,n)=>{
  gate=g;
  const rows=await page.evaluate(async({g,path,n}) => {
   const record=[];
   for(let i=1;i<=n;i++){
    const id=g+'|'+path+'|'+i;
    try {
     const r=await fetch(path,{headers:{'x-atlas-replay':id}});
     record.push({id,status:r.status,body:await r.text()});
    }catch(e){record.push({id,error:e.name});}
   }
   return record;
  },{g,path,n});
  replies.push(...rows);
 };
 await exercise('pass','fixture-full.mjs?v=fixture-release',1);
 // The exact stock worker must have written this sentinel; the test does not insert it.
 assert.equal(await page.evaluate(async()=>(await (await caches.open('atlas-shell-135')).match(new URL('fixture-full.mjs',location.href)))?.text()),'verified fixture bytes');
 for(const g of ['reset','http503','pass']) for(const path of ['fixture-full.mjs','fixture-full.mjs?v=fixture-release','fixture-full.pbf']) await exercise(g,path,3);
 const units=replies.map(x=>({...x,originAttempts:row.filter(y=>y.id===x.id).length}));
 assert.ok(units.filter(x=>x.id.startsWith('reset|fixture-full.mjs|')).every(x=>x.body==='verified fixture bytes'&&x.originAttempts>=1));
 assert.ok(units.filter(x=>x.id.includes('mjs?v=fixture-release')&&!x.id.endsWith('|1')).every(x=>x.body==='verified fixture bytes'&&x.originAttempts===0));
 assert.ok(units.filter(x=>x.id.startsWith('http503|fixture-full.mjs|')).every(x=>x.status===503&&x.originAttempts===1));
 assert.ok(units.filter(x=>x.id.startsWith('reset|fixture-full.pbf')).every(x=>x.error&&x.originAttempts>=1));
 console.log(JSON.stringify({source:pin,browser:br.version(),units,origin:row},null,2));
}finally{await br.close();srv.closeAllConnections();await new Promise(r=>srv.close(r));}
