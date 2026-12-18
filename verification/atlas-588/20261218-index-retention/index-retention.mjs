import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium, firefox} from 'playwright';
const exact=await readFile(new URL('./main-sw.js',import.meta.url),'utf8');
const slot='  if (page) await cache.put(new URL(\'./\', self.registration.scope).href, page);';
assert.equal(exact.split(slot).length,2);
const candidate=exact.replace(slot,`  const pageKey = new URL('./', self.registration.scope).href;
  const previousPage = page && await cache.match(pageKey);
  const previousVersion = previousPage ? pageVersion(await previousPage.text()) : null;
  if (page) await cache.put(pageKey, page);`).replace('[version, ...known.filter(v => v !== version)].slice(0, KEEP_VERSIONS)','[...new Set([version, ...(previousVersion ? [previousVersion] : []), ...known])].slice(0, KEEP_VERSIONS)');
const shim=`
let failIndex=false;
let faults=0;
self.addEventListener('message', event => {
  if (event.data?.fixture !== undefined) {
    failIndex=event.data.fixture;
    event.ports[0].postMessage(faults);
  }
});
const put=Cache.prototype.put;
Cache.prototype.put=function(key,value) {
  if(failIndex && new URL(key.url || key).pathname === '/__versions') {
    faults++;
    return Promise.reject(new DOMException('Injected index update refusal','QuotaExceededError'));
  }
  return put.call(this,key,value);
};`;
const results=[];
const useFirefox=process.env.ENGINE==='firefox';
for(const [implementation,source] of [['stock',exact],['candidate',candidate]]) for(const indexFailure of [true,false]) {
  let version='A',offline=false,offlineRequests=0;
  const http=createServer((req,res)=>{
    if(offline){offlineRequests++;return req.socket.destroy();}
    const {pathname}=new URL(req.url,'http://127.0.0.1');
    res.setHeader('cache-control','no-store');
    if(pathname==='/'){res.setHeader('content-type','text/html; charset=utf-8');return res.end('<html data-flat-entry="staged"><p id="generation">'+version+'</p><script type="module" src="app.mjs?v='+version+'"></script><script>navigator.serviceWorker.register("/sw.js")</script></html>');}
    if(pathname==='/sw.js'){res.setHeader('content-type','text/javascript');return res.end(shim+source);}
    res.setHeader('content-type','text/javascript');
    res.end('/* '+pathname+':'+version+' */');
  });
  await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+http.address().port;
  const browser=useFirefox?await firefox.launch({executablePath:process.env.FIREFOX_EXECUTABLE,firefoxUserPrefs:{'network.http.speculative-parallel-limit':0}}):await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-zygote','--single-process']});
  try{
    const context=await browser.newContext({serviceWorkers:'allow'});
    const a=await context.newPage(), b=await context.newPage(), c=await context.newPage();
    const nav=async(page,generation)=>{await page.goto(base+'/',{waitUntil:'domcontentloaded',timeout:12000});assert.equal(await page.locator('#generation').textContent(),generation);};
    const flag=(page,enabled)=>page.evaluate(enabled=>new Promise(resolve=>{const ch=new MessageChannel();ch.port1.onmessage=e=>resolve(e.data);navigator.serviceWorker.controller.postMessage({fixture:enabled},[ch.port2]);}),enabled);
    const keys=(page)=>page.evaluate(async()=>{const name=(await caches.keys()).find(key=>key.startsWith('atlas-shell-'));const cache=await caches.open(name);const entry=await cache.match('/__versions');return {kept:entry?await entry.json():[], modules:(await cache.keys()).map(r=>new URL(r.url)).filter(u=>u.pathname==='/feature-inspector.mjs'&&u.search).map(u=>u.searchParams.get('v')).sort()};});
    const lazy=(page,v)=>page.evaluate(async v=>{try{const response=await fetch('/feature-inspector.mjs?v='+v);return await response.text();}catch{return null;}},v);
    await nav(a,'A');
    await a.waitForFunction(()=>navigator.serviceWorker.controller,null,{timeout:12000});
    assert.deepEqual((await keys(a)).kept,['A']);
    assert.equal(await flag(a,indexFailure),0);
    version='B';
    await nav(b,'B');
    await b.waitForFunction(()=>navigator.serviceWorker.controller,null,{timeout:12000});
    assert.equal(await flag(b,false), indexFailure?1:0);
    assert.deepEqual((await keys(b)).kept,indexFailure?['A']:['B','A']);
    version='C';
    await nav(c,'C');
    await c.waitForFunction(()=>navigator.serviceWorker.controller,null,{timeout:12000});
    offline=true;
    const target=implementation==='stock'&&indexFailure?'A':'B';
    const outcome=await keys(c);
    assert.deepEqual(outcome.kept,['C',target]); assert.deepEqual(outcome.modules,[target,'C']);
    const oldTab=await lazy(b,'B'), current=await lazy(c,'C');
    assert.equal(oldTab,target==='B'?'/* /feature-inspector.mjs:B */':null);
    assert.equal(current,'/* /feature-inspector.mjs:C */');
    await nav(c,'C');
    assert.ok(offlineRequests>0);
    results.push({browser:browser.version(),implementation,indexFailure,...outcome,oldTab,current,offlineRequests});
  }finally{await browser.close();http.closeAllConnections();await new Promise(r=>http.close(r));}
}
console.log(JSON.stringify(results,null,2));
