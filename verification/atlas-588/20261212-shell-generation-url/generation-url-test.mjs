import {chromium, firefox} from 'playwright';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const hash=x=>createHash('sha256').update(x).digest('hex');
const app=`
const release=new URL(import.meta.url).searchParams.get("v");
const style=await (await fetch("/style.json?v="+release)).text();
globalThis.observed={url:import.meta.url, release, style};
globalThis.lazy=()=>new Promise((yes,no)=>{ const w=new Worker("/lazy.mjs?v="+release,{type:"module"}); w.onmessage=e=>{yes(e.data);w.terminate();}; w.onerror=no; });
`;
const root=n=>`<!doctype html><script type="module" src="/app.mjs?v=${n}"></script>`;
const files=n=>[['/',root(n),'text/html'],['/app.mjs?v='+n,app,'text/javascript'],['/style.json?v='+n,'style-'+n,'application/json'],['/lazy.mjs?v='+n,`postMessage("${n}");`,'text/javascript']];
const filesets=Object.fromEntries([1,2].map(n=>[n,files(n).map(([p,b,t])=>({p,h:hash(b),t,src:p.startsWith('/app.')?'/source/app.mjs?v=1':p==='/'?'/shell-html?v='+n:p}))]));
const sw=`
const manifest=${JSON.stringify(filesets)};
const metadata='atlas-index-experiment';
const key='/active';
const legacy='atlas-shell-1';
const generation='atlas-generation-experiment-2';
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const old=await caches.open(legacy); await stage(1,old,false);
 const meta=await caches.open(metadata); await meta.put(key,new Response("1"));
 await self.skipWaiting();
})()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
async function stage(n,c,fail){
  let count=0;
  for(const e of manifest[n]){
    const fetched=await fetch(self.location.search==='?stock' && e.p.startsWith('/app.mjs')?e.p:e.src,{cache:'no-store'});
    if(!fetched.ok || fetched.headers.get('content-type')!==e.t)throw Error('metadata mismatch');
    const buf=await fetched.clone().arrayBuffer();
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",buf)),b=>b.toString(16).padStart(2,"0")).join("");
    if(digest!==e.h)throw Error('digest mismatch');
    if(fail && ++count===3)throw new DOMException('injected mid-stage quota','QuotaExceededError');
    await c.put(e.p,fetched);
  }
}
async function swap(fail){
 const c=await caches.open(generation);
 try{await stage(2,c,fail); await (await caches.open(metadata)).put(key,new Response("2"));}
 catch(e){await caches.delete(generation);throw e;}
}
self.onmessage=e=>e.waitUntil((async()=>{
 try{if(e.data==='rollback')await (await caches.open(metadata)).put(key,new Response('1'));
 else await swap(e.data==='quota');
 e.ports[0].postMessage('ok');
 }catch(err){e.ports[0].postMessage(err.name);}
})());
self.addEventListener("fetch",e=>{
 const u=new URL(e.request.url);
 if(u.pathname!=='/'&&!['/app.mjs','/style.json','/lazy.mjs'].includes(u.pathname))return;
 e.respondWith((async()=>{
 const meta=await caches.open(metadata);
 const current=Number(await (await meta.match(key)).text());
 const n=Number(u.searchParams.get('v'))||current;
 const hit=await caches.match(e.request,{cacheName:n===1?legacy:generation});
 if(!hit)return fetch(e.request);
 // Baseline / old tab uses a real network response from that exact URL.
 // Negative deliberately returns digest-identical bytes with a different URL list.
 if(u.pathname==='/app.mjs'&&self.location.search==='?stock')return hit;
 if(n===2&&u.pathname==='/app.mjs'&&self.location.search==='?raw')return hit;
 return new Response(hit.body,{status:hit.status,headers:hit.headers});
 })());
});
`;
let offline=false, network=[];
const http=createServer((req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1');
 network.push(u.pathname+u.search);
 function send(t,b){res.writeHead(200,{'content-type':t,'cache-control':'no-store'});res.end(b);}
 if(offline)return res.writeHead(503).end();
 if(u.pathname==='/sw.js')return send('text/javascript',sw);
 if(u.pathname==='/setup')return send('text/html','<!doctype html>');
 const path=u.pathname==='/shell-html'?'/':u.pathname==='/source/app.mjs'?'/app.mjs':u.pathname;
 const n=Number(u.searchParams.get('v'))||1;
 const f=files(n).find(([p])=>p.split('?')[0]===path);
 if(f)return send(f[2],f[1]);
 res.writeHead(404).end();
});
await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+http.address().port;
const entries=[];
try{
 for(const name of (process.argv[3]?[process.argv[3]]:['chromium','firefox'])){
 const args=name==='chromium'?{executablePath:process.env.CHROME_BIN||'/usr/bin/chromium',args:['--no-sandbox']}:{headless:!process.env.HEADED,executablePath:process.env.FIREFOX_BIN,firefoxUserPrefs:{'network.proxy.type':1,'network.proxy.http':'127.0.0.1','network.proxy.http_port':1,'network.proxy.ssl':'127.0.0.1','network.proxy.ssl_port':1,'network.proxy.no_proxies_on':'127.0.0.1,localhost'}};
 const engine=name==='firefox'&&process.env.FIREFOX_PLAYWRIGHT?createRequire(import.meta.url)(process.env.FIREFOX_PLAYWRIGHT).firefox:({chromium,firefox}[name]);
 const browser=await engine.launch(args);
 try{for(const arm of ['stock','raw','reconstructed']){
  offline=false;network=[];
  const context=await browser.newContext({serviceWorkers:'allow'});
  const setup=await context.newPage();
  await setup.goto(origin+'/setup');
  await setup.evaluate(async arm=>{
   const ready=new Promise(r=>navigator.serviceWorker.addEventListener('controllerchange',r,{once:true}));
   await navigator.serviceWorker.register('/sw.js?'+arm); await ready;
  },arm);
  const send=async message=>setup.evaluate(m=>new Promise(resolve=>{
    const {port1,port2}=new MessageChannel();port1.onmessage=e=>resolve(e.data);
    navigator.serviceWorker.controller.postMessage(m,[port2]);
  }),message);
  const state=async()=>setup.evaluate(async()=>{
    const c=await caches.open('atlas-index-experiment');
    return {pointer:await (await c.match('/active')).text(),keys:await caches.keys()};
  });
  const read=async p=>{
   await p.goto(origin+'/');
   await p.waitForFunction(()=>!!globalThis.observed,{},{timeout:8000});
   const v=await p.evaluate(()=>globalThis.observed);
   return {...v,url:v.url.replace(origin,'')};
  };
  const old=await context.newPage();
  assert.deepEqual(await read(old),{url:'/app.mjs?v=1',release:'1',style:'style-1'});
  assert.equal(await send('quota'),'QuotaExceededError');
  const failed=await state();
  assert.equal(failed.pointer,'1');assert(!failed.keys.includes('atlas-generation-experiment-2'));
  offline=true;network=[];
  const fallback=await context.newPage();const failResult=await read(fallback);
  assert.equal(failResult.release,'1');
  const failNet=network.filter(x=>/^\/(app|style|lazy|shell-html|source)/.test(x));
  assert.deepEqual(failNet,[]);
  offline=false;
  assert.equal(await send('swap'),'ok');
  assert.equal((await state()).pointer,'2');
  offline=true;network=[];
  const fresh=await context.newPage();const next=await read(fresh);
  const lazyOld=await old.evaluate(()=>globalThis.lazy());
  const lazyNew=await fresh.evaluate(()=>globalThis.lazy());
  assert.deepEqual([lazyOld,lazyNew],['1',arm==='raw'?'1':'2']);
  assert.equal(next.style,arm==='raw'?'style-1':'style-2');
  const newNet=network.filter(x=>/^\/(app|style|lazy|shell-html|source)/.test(x));
  assert.deepEqual(newNet,[]);
  if(arm!=='raw')assert.deepEqual(next,{url:'/app.mjs?v=2',release:'2',style:'style-2'});
  else assert.equal(next.url,'/source/app.mjs?v=1','negative control must detect wrong effective module URL despite exact digest');
  assert.equal(await send('rollback'),'ok');
  const restored=await context.newPage();const rollback=await read(restored);
  assert.deepEqual(rollback,{url:'/app.mjs?v=1',release:'1',style:'style-1'});
  const lazyAfterRollback=await fresh.evaluate(()=>globalThis.lazy());
  assert.equal(lazyAfterRollback,arm==='raw'?'1':'2');
  entries.push({browser:name,version:browser.version(),arm,appDigest:hash(app),failed,failResult,failNet,next,lazyOld,lazyNew,newNet,rollback,lazyAfterRollback});
  await context.close();
 }}finally{await browser.close();}
 }
 await writeFile(process.argv[2],JSON.stringify(entries,null,2)+'\n');
 console.log(JSON.stringify(entries,null,2));
}finally{http.close();}
