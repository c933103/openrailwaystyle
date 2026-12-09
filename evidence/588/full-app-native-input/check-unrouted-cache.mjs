import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import geojsonvt from 'geojson-vt';
import {BROWSER_ARGS} from './browser.mjs';
import {createPreviewServer} from './serve.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {emptyReferenceFixture} from './checks/browser-renderer-fixture.mjs';
const renderer=process.env.RENDERER||'webgl', cache=process.env.CACHE_MODE||'public';
const pth='/railway_line_high,railway_text_km/16/32768/32768';
const rail=geojsonvt({type:'FeatureCollection',features:[{type:'Feature',
 geometry:{type:'LineString',coordinates:[[.0022,-.00275],[.0033,-.00275]]},
 properties:{osm_id:487,feature:'rail',railway:'rail',state:'present',usage:'main'}}]},{maxZoom:20});
const root=JSON.parse(await readFile('styles/world.style.json','utf8'));
root.sources.stationMajor.data={type:'FeatureCollection',features:[]};
const server=createPreviewServer();
const preview=server.listeners('request')[0];
server.removeAllListeners('request');
let phase='cold', received=[];
server.on('request',(req,res)=>{
 const path=new URL(req.url,'http://127.0.0.1').pathname;
 res.setHeader('Content-Security-Policy',["default-src 'self'","connect-src 'self'","img-src 'self' data: blob:","font-src 'self' data: blob:","script-src 'self' 'wasm-unsafe-eval'","style-src 'self' 'unsafe-inline'","worker-src 'self' blob:","frame-src 'none'","object-src 'none'","base-uri 'self'"].join('; '));
 if(path.startsWith('/wire/')){
   const tile=path.slice(5), v=ormVectorFixture(tile,{railway_line_high:rail},undefined,{emptyLayers:true});
   received.push({phase,path:tile,bytes:v?.body.length??0});
   return res.writeHead(v?200:404,{'Content-Type':v?.contentType||'text/plain',
    'Cache-Control':cache==='public'?'public,max-age=3600':'no-store'}).end(v?.body);
 }
 if(path==='/world.style.json')return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(root));
 const reference=emptyReferenceFixture(path);
 if(reference)return res.writeHead(200,{'Content-Type':reference.contentType||'application/json'}).end(reference.json??reference.body);
 if(path.includes('/data/polar/'))return res.writeHead(404).end();
 if(path.startsWith('/data/'))return res.writeHead(200,{'Content-Type':'application/json'}).end('{"tiles":[],"features":[],"countries":{}}');
 return preview(req,res);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+'/';
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,
 args:[...BROWSER_ARGS,'--no-zygote','--single-process','--in-process-gpu','--proxy-server=direct://','--disable-quic','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
try{
 const ctx=await browser.newContext({viewport:{width:1024,height:720},serviceWorkers:'block',reducedMotion:'reduce'});
 await ctx.addInitScript(mode=>{
   localStorage.setItem('atlas_disable_webgl',mode==='canvas'?'1':'0');
   const real=window.fetch;
   window.fetch=(url,opts)=>{
     const dest=new URL(typeof url==='string'||url instanceof URL?String(url):url?.url??location.href,location.href);
     if(dest.origin===location.origin)return real.call(window,url,opts);
     if(dest.origin==='https://openrailwaymap.app'&&/\/\d+\/\d+\/\d+$/.test(dest.pathname)){
       if(url instanceof Request)throw Error('Unexpected Request-object provider call');
       return real.call(window,location.origin+'/wire'+dest.pathname+dest.search,{...opts,redirect:'error'});
     }
     return Promise.resolve(new Response(null,{status:404}));
   };
   if(mode==='canvas'){
     const p=CanvasRenderingContext2D.prototype, stroke=p.stroke, clear=p.clearRect;
     window.paint=0;
     p.clearRect=function(...a){if(this.canvas.matches('canvas.atlas-flat-preview'))window.paint=0;return clear.apply(this,a);};
     p.stroke=function(...a){if(this.canvas.matches('canvas.atlas-flat-preview')&&this.strokeStyle==='#2356b6')window.paint++;return stroke.apply(this,a);};
   }
 },renderer);
 const page=await ctx.newPage(); const errors=[];
 const logs=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('response',r=>{if(r.status()>=400)logs.push({s:r.status(),url:new URL(r.url()).pathname});});
 const cdp=await ctx.newCDPSession(page); await cdp.send('Network.enable');
 const requests=new Map(), cached=new Set(), responses=[];
 cdp.on('Network.requestWillBeSent',e=>{
   if(e.request.url.startsWith(base+'wire')) requests.set(e.requestId,{phase,url:new URL(e.request.url).pathname.slice(5)});
 });
 cdp.on('Network.requestServedFromCache',e=>cached.add(e.requestId));
 cdp.on('Network.responseReceived',e=>{
   if(requests.has(e.requestId))responses.push({...requests.get(e.requestId),disk:e.response.fromDiskCache||false,cached:cached.has(e.requestId),serviceWorker:e.response.fromServiceWorker||false});
 });
 const url=base+'?background=plain&mode=infrastructure&language=en&relief=0&trackCounts=0&detail=0&stations=0&names=0&transport=0&destinations=0&constraints=0#16/-.00275/.00275';
 const measures=[];
 const verify=async()=>{
   if(renderer==='webgl'){
      await page.locator('canvas.maplibregl-canvas').waitFor({timeout:12000});
      await page.evaluate(async()=>{window.fixtureMap=(await import(document.querySelector('script[type="module"]').src)).map;});
   }
   await page.waitForFunction(()=>window.fixtureMap?window.fixtureMap.queryRenderedFeatures({layers:['infrastructure-tracks']}).some(f=>f.properties.osm_id===487):window.paint>0,null,{timeout:8000});
   await page.waitForTimeout(400);
   return page.evaluate(()=>performance.getEntriesByType('resource').filter(e=>new URL(e.name).pathname.startsWith('/wire/')).map(e=>({path:new URL(e.name).pathname.slice(5),transfer:e.transferSize,payload:e.decodedBodySize})));
 };
 try {
   await page.goto(url,{waitUntil:'domcontentloaded'});
   measures.push({phase,resources:await verify()});
   if(process.env.IN_APP==='1'){
     const move=async(a,b)=>{
       await page.mouse.move(a,360); await page.mouse.down();
       await page.mouse.move(b,360,{steps:14}); await page.waitForTimeout(180);
       await page.mouse.up(); await page.waitForTimeout(240);
     };
     const visible=()=>page.evaluate(()=>window.fixtureMap
       ?window.fixtureMap.queryRenderedFeatures({layers:['infrastructure-tracks']}).some(f=>f.properties.osm_id===487)
       :window.paint>0);
     const center=()=>page.evaluate(()=>window.fixtureMap?window.fixtureMap.getCenter().lng
       :+document.querySelector('#map').dataset.flatCenter.split(',')[0]);
     const origin=await center();
     phase='in-app-away';
     await move(450,910); await move(450,910);
     assert.ok((await center())<-.0068,'first rail location should be well offscreen');
     assert.equal(await visible(),false,'must not treat a still-visible tile as a warm return');
     phase='in-app-return';
     await move(910,450); await move(910,450);
     await verify();
     assert.ok(Math.abs(origin-await center())<.000005,'same original centre on return');
     measures.push({phase,center:await center(),painted:await visible()});
   }
   phase='warm-new-document';
   // A normal navigation to a distinct document, not force-reload or bfcache.
   // Same exact tile URL, new document and fresh JavaScript maps and caches.
   await page.goto(url.replace('?','?testVisit=2&'),{waitUntil:'domcontentloaded'});
   measures.push({phase,resources:await verify()});
 }catch(e){errors.push(String(e));}
 const out={renderer,cache,received,responses,measures,errors,logs};
 await writeFile(process.env.RECEIPT||'cache.json',JSON.stringify(out,null,2)+'\n');
 assert.deepEqual(errors,[]);
 if(process.env.IN_APP==='1')assert.equal(received.filter(x=>x.phase==='in-app-return'&&x.path===pth).length,0,'warm in-app rail must be retained even when HTTP is no-store');
 assert.equal(received.filter(x=>x.phase==='cold'&&x.path===pth).length,1);
 assert.equal(received.filter(x=>x.phase===phase&&x.path===pth).length,cache==='public'?0:1);
 const after=measures.at(-1).resources.find(x=>x.path===pth);
 assert.ok(after?.payload>0);
 assert.equal(after.transfer===0,cache==='public');
 console.log(JSON.stringify({renderer,cache,sourceWire:received.filter(x=>x.path===pth),resource:after,
  cdp:responses.filter(x=>x.url===pth),allCold:received.filter(x=>x.phase==='cold').length,
  allWarm:received.filter(x=>x.phase===phase).length}));
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
