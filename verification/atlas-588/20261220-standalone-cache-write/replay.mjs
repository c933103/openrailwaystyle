import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:https';
const {firefox}=await import(process.env.PLAYWRIGHT_PATH??'playwright');
const Arm=process.env.WORKERS_DIR??'.';
const workers=Object.fromEntries(await Promise.all(['base','next'].map(async arm=>[arm,await readFile(Arm+'/'+arm+'/styles/sw.js','utf8')])));
const fixturePath='feature-inspector.mjs', pin=fixturePath+'?v=active';
const injector=`
const testPut = Cache.prototype.put;
Cache.prototype.put = async function(key, response) {
  const url = new URL(key.url ?? key, self.registration.scope);
  if (url.pathname.endsWith('/feature-inspector.mjs') &&
      (await (await caches.open('fixture-write-fault')).match(new URL('arm',self.registration.scope).href))) {
    throw new DOMException('fixture quota at Cache.put', 'QuotaExceededError');
  }
  return testPut.call(this, key, response);
};
`;
const config={arm:'base',scope:'/'};const hits=[];
const srv=createServer({key:await readFile('key.pem'),cert:await readFile('cert.pem')},(req,res)=>{
  const url = new URL(req.url,'https://127.0.0.1'); const path = url.pathname.slice(config.scope.length);
  if (!url.pathname.startsWith(config.scope)) return res.writeHead(404).end();
  if (!path) return res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'}).end('<!doctype html><html data-flat-entry="staged"><body><script type="module" src="app.mjs?v=active"></script></body></html>');
  const head={'content-type':'text/javascript','cache-control':'no-store'};
  if(path==='sw.js') return res.writeHead(200,head).end(injector+workers[config.arm]);
  if(path===fixturePath){hits.push({arm:config.arm,scope:config.scope,query:url.search});return res.writeHead(200,head).end('export const fixture = "usable origin module";');}
  return res.writeHead(200,head).end('/* fixture placeholder */');
});
await new Promise((ok,bad)=>srv.once('error',bad).listen(0,'127.0.0.1',ok));
const browser=await firefox.launch({headless:!process.env.DISPLAY,executablePath:process.env.REAL_FIREFOX,firefoxUserPrefs:{'network.proxy.type':0}});
const results=[];
try {
  for(const arm of ['base','next']) for(const scope of ['/','/maps/']) for(const fault of [false,true]){
    Object.assign(config,{arm,scope});
    const ctx=await browser.newContext({ignoreHTTPSErrors:true});
    try {
      const page=await ctx.newPage();
      await page.goto('https://127.0.0.1:'+srv.address().port+scope);
      await page.evaluate(async()=>{await navigator.serviceWorker.register('sw.js');await navigator.serviceWorker.ready;});
      await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
      const lost=await page.evaluate(async([fault,path,pin])=>{
        const name=(await caches.keys()).find(k=>k.startsWith('atlas-shell-'));
        const cache=await caches.open(name);
        const absolute=p=>new URL(p,location.href).href;
        const removed=[await cache.delete(absolute(path)),await cache.delete(absolute(pin))];
        if(fault){const control=await caches.open('fixture-write-fault'); await control.put(absolute('arm'),new Response('on'));}
        return removed;
      },[fault,fixturePath,pin]);
      assert.deepEqual(lost,[true,true]);
      const start=hits.length;
      const observed=await page.evaluate(async pin=>{
        try{return (await import('./'+pin)).fixture;}catch(err){return 'import failed: '+err.name;}
      },pin);
      const requests=hits.slice(start);
      assert.deepEqual(requests,[{arm,scope,query:'?v=active'}]);
      assert.equal(observed,arm==='base'&&fault?'import failed: TypeError':'usable origin module');
      const saved=await page.evaluate(async path=>!!await caches.match(new URL(path,location.href).href),pin);
      assert.equal(saved,!fault);
      results.push({arm,scope,fault,observed,saved,requests});
    }finally{await ctx.close();}
  }
  console.log(JSON.stringify({firefox:browser.version(),results},null,2));
}finally{await browser.close();srv.closeAllConnections();await new Promise(ok=>srv.close(ok));}
