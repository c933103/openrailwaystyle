import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:https';
const {firefox}=await import(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const baseDir=process.env.WORKERS_DIR ?? '.';
const contexts=[];
const sw={old:await readFile(baseDir+'/baseline/styles/sw.js'),new:await readFile(baseDir+'/candidate/styles/sw.js')};
const priorShell=(token='old')=>'<!doctype html><html data-flat-entry="staged"><body><main data-edition="'+token+'">Atlas fixture</main><script type="module" src="app.mjs?v='+token+'"></script></body></html>';
const runContext={mode:'old',path:'/',status:200,edition:'old'};
const headers={'cache-control':'no-store'};
const seen=[];
const srv=createServer({key:await readFile('key.pem'),cert:await readFile('cert.pem')},(req,res)=>{
 const u=new URL(req.url,'https://127.0.0.1');
 const p=u.pathname.slice(runContext.path.length);
 if(!u.pathname.startsWith(runContext.path)) return res.writeHead(404).end();
 if(!p||p==='index.html') seen.push([runContext.mode,runContext.path,runContext.status,p]);
 if(!p||p==='index.html'){
   if(!runContext.status){req.socket.destroy();return;}
   res.writeHead(runContext.status,{...headers,'content-type':'text/html'});
   return res.end(runContext.status===200?priorShell(runContext.edition):'<html><body><main data-edition="error">Origin error</main></body></html>');
 }
 if(p==='sw.js') return res.writeHead(200,{...headers,'content-type':'text/javascript'}).end(sw[runContext.mode]);
 if(p==='app.mjs') return res.writeHead(200,{...headers,'content-type':'text/javascript'}).end(
   'document.body.dataset.fixtureModule = '+JSON.stringify(runContext.edition)+';');
 return res.writeHead(200,{...headers,'content-type':'text/javascript'}).end('/* preload fixture */');
});
await new Promise((ok,fail)=>srv.once('error',fail).listen(0,'127.0.0.1',ok));
const base='https://127.0.0.1:'+srv.address().port;
const br=await firefox.launch({headless:!process.env.DISPLAY,executablePath:process.env.REAL_FIREFOX,firefoxUserPrefs:{'network.proxy.type':0}});
const result=[];
try{
 for(const mode of ['old','new']) for(const path of ['/','/atlas/']){
  Object.assign(runContext,{mode,path,status:200,edition:'old'});
  const ctx=await br.newContext({ignoreHTTPSErrors:true});contexts.push(ctx);
  const page=await ctx.newPage();await page.goto(base+path);
  await page.evaluate(async()=>{await navigator.serviceWorker.register('sw.js');await navigator.serviceWorker.ready;});
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  for(const [status,navPath,edition] of [[503,'','different'],[502,'index.html','different'],[410,'','different'],[0,'','different'],[200,'','next']]){
   Object.assign(runContext,{status,edition});
   const begin=seen.length;
   const r=await page.goto(base+path+navPath);
   const observed=await page.evaluate(()=>({edition:document.querySelector('main').dataset.edition,module:document.body.dataset.fixtureModule??null}));
   const navRequests=seen.slice(begin).length;
   result.push({mode,path,navPath,status,observed,navRequests,http:r.status()});
   const shouldKeep = status===0 || (mode==='new' && [502,503].includes(status));
   assert.equal(observed.edition,shouldKeep?'old':status===200?'next':'error');
   assert.equal(observed.module,shouldKeep?'old':status===200?'next':null);
   assert.equal(r.status(),shouldKeep?200:status);
   assert.ok(navRequests>=1);
  }
  await ctx.close();
 }
 console.log(JSON.stringify({firefox:br.version(),runs:result},null,2));
}finally{for(const c of contexts) await c.close().catch(()=>{});await br.close();srv.closeAllConnections();await new Promise(r=>srv.close(r));}
