import assert from 'node:assert/strict';
import {createHash,createPublicKey} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createServer as http} from 'node:http';
import {createServer as https} from 'node:https';
import {connect} from 'node:net';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {extname,resolve,sep,join} from 'node:path';
import {tmpdir} from 'node:os';
import geojsonvt from 'geojson-vt';
import {chromium} from 'playwright';
import {BROWSER_ARGS} from './browser.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {pmtilesFixtureResponse} from './pmtiles-browser-fixture.mjs';
const root=resolve(process.env.ATLAS_NATIVE_STYLES??'styles'), scratch=await mkdtemp(join(tmpdir(),'atlas-test-tls-'));
const keyPath=join(scratch,'key'), certPath=join(scratch,'cert');
const certResult=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1','-subj','/CN=atlas-fixture.invalid','-addext','subjectAltName=IP:127.0.0.1,DNS:openrailwaymap.app,DNS:*.openrailwaymap.app,DNS:papers.reearth.land,DNS:tuiles.enliberte.fr,DNS:*.basemaps.cartocdn.com,DNS:ibasemaps-api.arcgis.com,DNS:tiles.maps.eox.at,DNS:tile.openstreetmap.org','-keyout',keyPath,'-out',certPath],{encoding:'utf8'});
assert.equal(certResult.status,0,certResult.stderr);
const [key,cert,glyphs]=await Promise.all([readFile(keyPath),readFile(certPath),readFile('tests/fixtures/browser-glyphs/0-255.pbf')]);
const spki=createHash('sha256').update(createPublicKey(key).export({type:'spki',format:'der'})).digest('base64');
const origin=[.00275,-.00275], station='MotionStop';
const feature=(type,coordinates,properties)=>({type:'Feature',geometry:{type,coordinates},properties});
const vec=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:20,extent:4096,buffer:64});
const features={
 railway_line_high:vec([feature('LineString',[[-.08,origin[1]],[.08,origin[1]]],{osm_id:487,feature:'rail',railway:'rail',state:'present',usage:'main'})]),
 standard_railway_text_stations:vec([feature('Point',origin,{osm_id:542,feature:'station',railway:'station',state:'present',station:'train',station_size:'large',name:station})]),
};
const center=path=>/\/16\/32768\/32768$/.test(path)&&path.startsWith('/railway_line_high,');
const json=(data,status=200)=>({type:'application/json',body:Buffer.from(JSON.stringify(data)),status});
const ext={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.geojson':'application/geo+json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAACGQHP9HokdgAAAABJRU5ErkJggg==','base64');
const resources=new Map(), socketSet=new Set(), requests=[], tunnels=[], rejects=[];
let phase='', base, fixturePort, publicKind='enabled', holdImageryResolve; const holdImageryEvents=[]; const detailHold=[]; let holdDetail=false;
const empty={type:'FeatureCollection',features:[]};
const cacheHeader='max-age=600'; // Same max-age as the four first-party sampled live headers; fixture supports its own ETag.
async function materialize(local,path,req){
 if(!local) {
   if(path.endsWith('.pmtiles')){
     const out=pmtilesFixtureResponse(req.headers.range);return {body:Buffer.from(out.body??''),status:out.status??200,headers:out.headers??{},type:out.contentType??'application/octet-stream'};
   }
   if(path.includes('/fonts/'))return {type:'application/x-protobuf',body:glyphs};
   if(/\.(png|jpg|jpeg|webp)$/.test(path))return {type:'image/png',body:png};
   const tile=ormVectorFixture(path,features,undefined,{emptyLayers:true});
   if(tile)return {type:tile.contentType,body:tile.body};
   if(/\/\d+\/\d+\/\d+(?:\.pbf)?$/.test(path))return {type:'application/x-protobuf',body:Buffer.alloc(0)};
   return json({tilejson:'3.0.0',minzoom:0,maxzoom:16,tiles:[new URL('/synthetic/{z}/{x}/{y}',`https://${req.headers.host}`).href.replace(/%7B/g,'{').replace(/%7D/g,'}') ]});
 }
 if(path.startsWith('/data/')){
   if(path.includes('/polar/')||path.endsWith('/manifest.json'))return json({},404);
   return json({tiles:[],features:[],countries:{}});
 }
 if(path==='/major-stations.geojson')return {type:'application/geo+json',body:Buffer.from(JSON.stringify(empty))};
 const file=resolve(root,'.'+(path==='/'?'/index.html':path));
 if(!file.startsWith(root+sep))return json({},403);
 if(resources.has(file))return resources.get(file);
 let out;
 try {out={type:ext[extname(file)]??'application/octet-stream',body:await readFile(file)};}
 catch {return json({},404);}
 resources.set(file,out);return out;
}
const srv=https({key,cert},async(req,res)=>{
 try {
  const host=req.headers.host??'', local=host===`127.0.0.1:${fixturePort}`, u=new URL(req.url,'https://fixture.invalid'), path=decodeURIComponent(u.pathname);
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405).end();return;}
  if(local&&publicKind==='dropped'){requests.push({phase,local,host,path:u.pathname,search:u.search,status:'dropped',bytes:0,at:performance.now()});req.socket.destroy();return;}
  if(local&&process.env.ATLAS_MEASURE_HELD_CONFIG&&path==='/imagery-config.json'&&phase.endsWith(':native-warm')) {
    const held={phase,heldAt:performance.now()};
    holdImageryEvents.push(held);
    await new Promise(resolve=>{holdImageryResolve=resolve;});
    held.releaseAt=performance.now();
  }
  if (holdDetail && !local && host==='openrailwaymap.app' && /\/(17|18)\/\d+\/\d+$/.test(path)) {
    if(res.destroyed) return;
    const item={path,phase,arrivedAt:performance.now(),closedAt:null,releasedAt:null};
    detailHold.push(item);
    const reason=await new Promise(resolve=>{
      item.release=()=>{item.releasedAt=performance.now();resolve('release');};
      res.once('close',()=>{item.closedAt=performance.now(); resolve('close');});
    });
    if(reason==='close'||res.destroyed) return;
  }
  const out=await materialize(local,path,req);
  const status=out.status??200, tag='"'+createHash('sha256').update(out.body).digest('hex').slice(0,20)+'"';
  const final=status===200&&req.headers['if-none-match']===tag?304:status;
  const n=final===304||req.method==='HEAD'?0:out.body.length;
  requests.push({phase,local,host,path:u.pathname,search:u.search,status:final,bytes:n,at:performance.now(),etagMatch:final===304});
  res.writeHead(final,{'content-type':out.type,'access-control-allow-origin':'*','access-control-expose-headers':'content-range,accept-ranges,etag','cache-control':status===200?cacheHeader:'no-store','etag':tag,'vary':'Accept-Encoding',...out.headers,...(final===304?{}:{'content-length':out.body.length})});
  res.end(n?out.body:undefined);
 }catch(error){console.error('fixture error',error.message);res.writeHead(500).end();}
});
await new Promise(r=>srv.listen(0,'127.0.0.1',r));fixturePort=srv.address().port;base=`https://127.0.0.1:${fixturePort}/`;
// Never forward traffic upstream: Chromium's non-loopback HTTP proxy replies
// locally, and CONNECT pipes are allowed only into our synthetic TLS server.
const hosts=new Set(['openrailwaymap.app','papers.reearth.land','tuiles.enliberte.fr','ibasemaps-api.arcgis.com','tiles.maps.eox.at','tile.openstreetmap.org',...['a','b','c','d'].map(s=>s+'.basemaps.cartocdn.com')]);
const proxy=http((req,res)=>{rejects.push([phase,'HTTP',req.headers.host??'']);res.writeHead(502).end();});
proxy.on('connect',(req,socket,head)=>{
 const m=/^([a-z0-9.-]+):443$/i.exec(req.url);
 if(!m||!hosts.has(m[1])){rejects.push([phase,'CONNECT',req.url]);socket.end('HTTP/1.1 502 Unavailable\r\nConnection: close\r\n\r\n');return;}
 tunnels.push([phase,m[1]]);
 const target=connect(fixturePort,'127.0.0.1',()=>{
   socket.write('HTTP/1.1 200 Connection established\r\n\r\n');
   if(head.length)target.write(head);socket.pipe(target);target.pipe(socket);
 });
 for(const s of [socket,target]){socketSet.add(s);s.on('close',()=>socketSet.delete(s));s.on('error',()=>{socket.destroy();target.destroy();});}
});
await new Promise(r=>proxy.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:[...BROWSER_ARGS,'--disable-quic','--disable-background-networking','--ignore-certificate-errors-spki-list='+spki,`--proxy-server=http://127.0.0.1:${proxy.address().port}`]});
const result=[];
const cachePaths=new Set(['/app.mjs','/world.style.json','/app.css','/vendor/maplibre-gl-5.24.0-atlas.6.js','/vendor/maplibre-gl-5.24.0-atlas.5.js','/vendor/flat-browser.js']);
const background=process.env.ATLAS_STARTUP_BACKGROUND??'map';
const url=base+'?background='+background+'&mode=infrastructure&language=en&relief=0&trackCounts=0&detail=0&stations=1&names=1&transport=0&destinations=0&constraints=0';
const hash='#16/'+origin[1]+'/'+origin[0];
async function measure(ctx,renderer,stage,viewport,repeat) {
 phase=[renderer,viewport.width,repeat,stage].join(':');const from=requests.length,p=await ctx.newPage(), errs=[],c=await ctx.newCDPSession(p),net=new Map();
 p.on('pageerror',e=>errs.push(e.message));
 await c.send('Network.enable');
 const outage=stage==='sw-shell-connection-drop';
 if(outage)await c.send('Network.setCacheDisabled',{cacheDisabled:true});
 c.on('Network.requestWillBeSent',e=>net.set(e.requestId,{url:e.request.url,kind:e.type,cache:false,fromDisk:false,sw:false,bytes:null}));
 c.on('Network.requestServedFromCache',e=>{const row=net.get(e.requestId);if(row)row.cache=true;});
 c.on('Network.responseReceived',e=>{const row=net.get(e.requestId);if(row){row.fromDisk=e.response.fromDiskCache;row.sw=e.response.fromServiceWorker;row.status=e.response.status;}});
 c.on('Network.loadingFinished',e=>{const row=net.get(e.requestId);if(row)row.bytes=e.encodedDataLength;});
 const status=(await p.goto(url+(outage?'&localShellOutage=1':'')+hash,{waitUntil:'domcontentloaded',timeout:15000}))?.status();
 const canvas=p.locator(renderer==='canvas'?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas');
 await canvas.waitFor({timeout:12000});
 if(renderer==='webgl'){
   await p.evaluate(async()=>{
    const m=(await import(document.querySelector('script[type=module]').src)).map;
    window.fixtureMap=m;
    m.on('render',()=>window.__motion?.paints.push(performance.now()));
    function observe(){
      const r=m.queryRenderedFeatures();if(window.__paint.rail===null&&r.some(f=>f.layer.id==='infrastructure-tracks'&&Number(f.properties.osm_id)===487))window.__paint.rail=performance.now();
      if(window.__paint.station===null&&r.some(f=>Number(f.properties.osm_id)===542))window.__paint.station=performance.now();
      window.__paint.visibleStationLayers=[...new Set(r.filter(f=>Number(f.properties.osm_id)===542).map(f=>f.layer.id+':'+f.layer.type))];
    }
    m.on('render',observe);observe();
   });
 }
 await p.waitForFunction(()=>window.__paint.rail!==null,null,{timeout:13000});
 await p.waitForFunction(()=>window.__paint.station!==null,null,{timeout:8500});
 if(stage==='native-warm'&&process.env.ATLAS_MEASURE_HELD_CONFIG) {
   const h=holdImageryEvents.at(-1);
   assert.ok(h?.phase===phase&&holdImageryResolve,'wind-up must hold the actual config transfer');
   h.before=await p.evaluate(()=>({ready:document.body.dataset.mapReady??null,canvas:!!document.querySelector('canvas.maplibregl-canvas,canvas.atlas-flat-preview'),rail:window.__paint.rail,station:window.__paint.station,style:performance.getEntriesByType('resource').some(e=>e.name.includes('/world.style.json?v=')),imagery:performance.getEntriesByType('resource').some(e=>e.name.includes('/imagery-config.json'))}));
   assert.ok(h.before.canvas&&h.before.rail!==null&&h.before.station!==null&&h.before.style&&!h.before.imagery,JSON.stringify(h.before));
   h.releaseNavMs=await p.evaluate(()=>performance.now());
   holdImageryResolve();holdImageryResolve=undefined;
   await p.waitForFunction(()=>performance.getEntriesByType('resource').some(e=>e.name.includes('/imagery-config.json')));
   console.log(JSON.stringify({heldConfig:renderer,background,viewport,before:h.before,releaseNavMs:h.releaseNavMs}));
 }
 await p.waitForFunction(()=>performance.now()-Math.max(window.__paint.station,window.__paint.rail)>=400,null,{timeout:4000});
 const snapshot=await p.evaluate(async()=>{
    const e=performance.getEntriesByType('navigation')[0];
    return {secure:isSecureContext,appVersion:new URL(document.querySelector('script[type=module]').src).searchParams.get('v'),viewport:[innerWidth,innerHeight,devicePixelRatio],controller:navigator.serviceWorker?.controller?.scriptURL??null,nav:{ms:e.domContentLoadedEventEnd,transfer:e.transferSize},paint:window.__paint,resources:performance.getEntriesByType('resource').filter(x=>x.name.startsWith(location.origin)).map(x=>({url:x.name,transfer:x.transferSize,encoded:x.encodedBodySize,decoded:x.decodedBodySize,workerStart:x.workerStart})),caches:await caches.keys()};
 });
 const raster=()=>spawnSync('python3',['-c','import io,sys,hashlib,json\nfrom PIL import Image\np=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGB")\nw,h=p.size\nr=p.crop((int(w*.18),int(h*.35),int(w*.82),int(h*.65)))\nprint(json.dumps([sum(b>100 and b-r>=55 and b-g>=35 for r,g,b in r.getdata()), hashlib.sha256(r.tobytes()).hexdigest()]))'],{input:canvasBytes,encoding:'utf8'});
 let canvasBytes=await canvas.screenshot();
 const firstRoi=raster();assert.equal(firstRoi.status,0,firstRoi.stderr);
 let prev=JSON.parse(firstRoi.stdout), final=prev, stable=false;
 for(let i=0;i<4;i++){
    await new Promise(r=>setTimeout(r,250));
    canvasBytes=await canvas.screenshot();const out=raster();assert.equal(out.status,0,out.stderr);
    final=JSON.parse(out.stdout);if(prev[1]===final[1]){stable=true;break;}prev=final;
 }
 const [railInk,roiHash]=final, verifiedAt=await p.evaluate(()=>performance.now());
 assert.ok(railInk>25);assert.deepEqual(errs,[]);
 const eligible=[...net.values()].filter(r=>r.url.startsWith(base)||r.url.startsWith('https://openrailwaymap.app/'));
 const row={renderer,stage,viewport,repeat,status,railInk,roiHash,stable,verifiedAt,snapshot,requests:requests.slice(from).filter(x=>x.phase===phase),net:eligible,tunnels:tunnels.filter(x=>x[0]===phase),rejects:rejects.filter(x=>x[0]===phase),browser:browser.version()};
 result.push(row);
 console.log(JSON.stringify({renderer,stage,viewport,repeat,status,railInk,stable,verifiedAt,paint:{rail:snapshot.paint.rail,station:snapshot.paint.station,layers:snapshot.paint.visibleStationLayers},secure:snapshot.secure,sw:!!snapshot.controller,server:row.requests.length,core:row.requests.filter(x=>x.local&&cachePaths.has(x.path)).map(r=>[r.path,r.status,r.bytes]),central:row.requests.filter(x=>!x.local&&center(x.path)).map(r=>[r.status,r.bytes]),cached:[...eligible].filter(x=>x.cache||x.fromDisk).length,workerResponses:eligible.filter(x=>x.sw).length}));
 return p;
}
async function context(r,serviceWorkers,viewport) {
 const ctx=await browser.newContext({viewport,deviceScaleFactor:1,reducedMotion:'reduce',serviceWorkers});
 await ctx.addInitScript(r=>{
  localStorage.setItem('atlas_disable_webgl',r==='canvas'?'1':'0');
  const fetch=window.fetch.bind(window);
  window.fetch=(input,init)=>new URL(input,location.href).pathname==='/imagery-config.json'
    ? fetch(input,{...init,signal:undefined}) : fetch(input,init);
  window.__paint={rail:null,station:null,long:[],raf:[]};
  const frame=t=>{if(t<12000)window.__paint.raf.push(t);requestAnimationFrame(frame);};requestAnimationFrame(frame);
  try{new PerformanceObserver(l=>window.__paint.long.push(...l.getEntries().map(x=>[x.startTime,x.duration]))).observe({type:'longtask',buffered:true});}catch{}
  if(r!=='canvas')return;
  const p=CanvasRenderingContext2D.prototype, stroke=p.stroke,fillText=p.fillText, clear=p.clearRect;
  p.clearRect=function(...a){if(this.canvas.matches('canvas.atlas-flat-preview'))window.__motion?.paints.push(performance.now());return clear.apply(this,a);};
  p.stroke=function(...a){const result=stroke.apply(this,a);if(this.canvas.matches('canvas.atlas-flat-preview')&&this.strokeStyle==='#2356b6'&&window.__paint.rail===null)window.__paint.rail=performance.now();return result;};
  p.fillText=function(text,...a){const result=fillText.call(this,text,...a);if(this.canvas.matches('canvas.atlas-flat-preview')&&String(text).includes('MotionStop')&&window.__paint.station===null)window.__paint.station=performance.now();return result;};
 },r);
 return ctx;
}
const motions=[], detailTrace=[];
async function traceLeg(p,label,viewport,repeat,action){
  const session=await p.context().newCDPSession(p), events=[];
  session.on('Tracing.dataCollected',e=>events.push(...e.value));
  const done=new Promise(resolve=>session.once('Tracing.tracingComplete',resolve));
  await session.send('Tracing.start',{categories:'devtools.timeline,blink.user_timing,toplevel,cc,gpu',transferMode:'ReportEvents'});
  try{
    const count=await p.evaluate(label=>{
      const m=window.fixtureMap, button=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')?.startsWith('More detail:'));
      window.__traceRestore=[];
      const mark=n=>performance.mark('ATLAS:'+n);
      for(const key of ['setPixelRatio','resize','jumpTo','_resizeCanvas','_render','_update']){
        const fn=m?.[key];if(typeof fn!=='function')continue;
        m[key]=function(...a){mark(key+'-start');try{return fn.apply(this,a)}finally{mark(key+'-end');}};
        window.__traceRestore.push(()=>m[key]=fn);
      }
      const onClick=e=>{if(e.isTrusted)mark('trusted-detail-click')};
      button.addEventListener('click',onClick,{capture:true,once:true});
      window.__traceRestore.push(()=>button.removeEventListener('click',onClick,true));
      mark('trace-ready:'+label);
      return window.__traceRestore.length;
    },label);
    await action();
    await p.waitForTimeout(360);
    const state=await p.evaluate(()=>{
      const m=window.fixtureMap,c=m.getCanvas(),h=document.querySelector('#map').getBoundingClientRect();
      performance.mark('ATLAS:trace-finish');
      const d={px:[c.width,c.height],css:[h.width,h.height],zoom:m.getZoom(),labels:[...new Set(m.queryRenderedFeatures().map(x=>x.layer.id))]};
      window.__traceRestore.forEach(f=>f());return d;
    });
    assert.ok(count>3);
    await session.send('Tracing.end');await done;
    detailTrace.push({label,viewport,repeat,state,events});
  }finally{await session.detach();}
}
async function motion(p,renderer,viewport,repeat,stage) {
 const canvas=p.locator(renderer==='canvas'?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas');
 const box=await canvas.boundingBox();
 const motionNetwork=process.env.ATLAS_MOTION_NET?await p.context().newCDPSession(p):null;
 let networkRows=new Map();
 if(motionNetwork){
  await motionNetwork.send('Network.enable');
  const update=(e,fields)=>{const row=networkRows.get(e.requestId);if(row)Object.assign(row,fields);};
  motionNetwork.on('Network.requestWillBeSent',e=>{const u=new URL(e.request.url);if(u.hostname==='openrailwaymap.app'&&/\/\d+\/\d+\/\d+$/.test(u.pathname))networkRows.set(e.requestId,{path:u.pathname});});
  motionNetwork.on('Network.requestServedFromCache',e=>update(e,{browserCache:true}));
  motionNetwork.on('Network.responseReceived',e=>update(e,{status:e.response.status,diskCache:e.response.fromDiskCache,worker:e.response.fromServiceWorker}));
  motionNetwork.on('Network.loadingFinished',e=>update(e,{transferred:e.encodedDataLength}));
  motionNetwork.on('Network.loadingFailed',e=>update(e,{canceled:e.canceled===true}));
 }
 const x=box.x+box.width*.71,y=box.y+box.height*.65,d=Math.round(box.width*.34);
 async function capture(label) {
  const img=await canvas.screenshot();
  if(label)await writeFile(join(process.env.ATLAS_PNG_DIR, [renderer,viewport.width,repeat,label].join('-')+'.png'),img);
  const out=spawnSync('python3',['-c','import io,sys,hashlib,json\nfrom PIL import Image\np=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGB")\nw,h=p.size;r=p.crop((int(w*.1),int(h*.35),int(w*.9),int(h*.65)))\nprint(json.dumps([sum(b>100 and b-r>=55 and b-g>=35 for r,g,b in r.getdata()),hashlib.sha256(r.tobytes()).hexdigest()]))'],{input:img,encoding:'utf8'});
  assert.equal(out.status,0,out.stderr);
  const [railInk, roiHash]=JSON.parse(out.stdout);
  const camera=await p.evaluate(()=>({hash:location.hash,center:window.fixtureMap?.getCenter()?.toArray(),zoom:window.fixtureMap?.getZoom(),canvasCenter:document.querySelector('#map').getAttribute('data-flat-center'),readout:document.querySelector('.map-readout')?.textContent}));
  const paint=await p.evaluate(()=>{const m=window.fixtureMap;return m?{loaded:m.loaded(),tiles:m.areTilesLoaded(),ratio:m.getPixelRatio?.(),bounds:[m.getCanvas().width,m.getCanvas().height,m.getCanvas().clientWidth,m.getCanvas().clientHeight],project:m.project([.00275,-.00275]),buckets:(()=>{const t=m.style.tileManagers?.stations;return t?.getRenderableIds?.(true).map(id=>{const x=t._inViewTiles?.getTileById?.(id);const b=x?.buckets?.['station-detail-large-names'];const file=(arr)=>{if(!arr?.arrayBuffer)return null;const a=new Uint8Array(arr.arrayBuffer,0,Math.min(arr.length*arr.bytesPerElement,arr.arrayBuffer.byteLength));let h=2166136261;for(const y of a)h=Math.imul(h^y,16777619);return [a.length,h>>>0];};return [id,x?.tileID?.overscaledZ,x?.tileID?.canonical?.z,b?.zoom,b?.textSizeData?.minZoom,b?.textSizeData?.maxZoom,b?{layout:file(b.text.layoutVertexArray),dynamic:file(b.text.dynamicLayoutVertexArray),placed:file(b.text.placedSymbolArray),opa:file(b.text.opacityVertexArray),glyphOffset:file(b.glyphOffsetArray),fadeUntil:x?.symbolFadeFinished?.()??null,justSymbol:!t.getRenderableIds().includes(id),atlas:x?.glyphAtlasImage?[x.glyphAtlasImage.width,x.glyphAtlasImage.height]:null}:null]})??[]})(),features:m.queryRenderedFeatures().filter(f=>f.properties?.name==='MotionStop').map(f=>[f.layer.id,f.id,f.properties.name])}:null});
  return {railInk,roiHash,...camera,paint};
 }
 const hit=await p.evaluate(([x,y,d])=>[x,x-d].map(cx=>({tag:document.elementFromPoint(cx,y)?.tagName,classes:document.elementFromPoint(cx,y)?.className})),[x,y,d]);
 assert.ok(hit.every(e=>e.tag==='CANVAS'),JSON.stringify({viewport,hit}));
 if(process.env.ATLAS_FIXED_SYMBOL==='1'){
   await p.evaluate(()=>window.fixtureMap.setLayoutProperty('station-detail-large-names','text-size',17.5));
   await p.waitForFunction(()=>{const m=window.fixtureMap;return m.loaded()&&m.queryRenderedFeatures().some(f=>f.properties?.name==='MotionStop');});
 }
 const snapshots=[await capture('immediate')];
 await p.waitForTimeout(1100);
 const preCycle=await capture('baseline-settled');
 const center=o=>o.center??o.canvasCenter.split(',').map(Number);
 const seen=new Set(requests.filter(r=>r.phase===[renderer,viewport.width,repeat,stage].join(':')&&r.host==='openrailwaymap.app'&&/\/\d+\/\d+\/\d+$/.test(r.path)).map(r=>r.path));
 async function leg(label,gesture){
  phase=[renderer,viewport.width,repeat,stage,label].join(':');
  networkRows=new Map();
  await p.evaluate(()=>{window.__motion={paints:[],raf:[],longAt:window.__paint.long.length,start:performance.now()};
   const state=window.__motion;const tick=t=>{if(window.__motion!==state)return;state.raf.push(t);requestAnimationFrame(tick);};requestAnimationFrame(tick);});
  if(stage==='sw-repeat-path' && ['fractional-zoom','detail-plus-one'].includes(label))await traceLeg(p,label,viewport,repeat,gesture);else await gesture();
  const inputEnd=await p.evaluate(()=>performance.now());
  await p.waitForTimeout(650);
  const clock=await p.evaluate(inputEnd=>{const s=window.__motion;window.__motion=null;
   const beforeEnd=a=>a.filter(t=>t<=inputEnd);
   const deltas=a=>a.slice(1).map((t,i)=>t-a[i]);
   return {inputMs:inputEnd-s.start,paintFrames:s.paints.length,rafIntervalsMs:deltas(beforeEnd(s.raf)),paintIntervalsMs:deltas(s.paints),longTasks:window.__paint.long.slice(s.longAt),lastPaintFromInputMs:s.paints.length?s.paints.at(-1)-s.start:null};},inputEnd);
  const sample=await capture();snapshots.push(sample);
  const tileReads=requests.filter(r=>r.phase===phase&&r.host==='openrailwaymap.app'&&/\/\d+\/\d+\/\d+$/.test(r.path));
  const paths=[...new Set(tileReads.map(r=>r.path))],known=paths.filter(t=>seen.has(t));paths.forEach(t=>seen.add(t));
  const result={renderer,viewport,repeat,stage,label,...clock,sample,browserTiles:[...networkRows.values()],fixtureProvider:{requestCount:tileReads.length,unique:paths.length,seenInThisDocument:known.length,responseBodyBytes:tileReads.reduce((a,b)=>a+b.bytes,0),paths}};
  assert.ok(sample.railInk>25,JSON.stringify({label,sample}));
  motions.push(result);
  console.log(JSON.stringify({label,renderer,viewport,stage,railInk:sample.railInk,provider:result.fixtureProvider.requestCount,repeated:known.length,frames:clock.paintFrames,worstRaf:Math.max(0,...clock.rafIntervalsMs),hash:sample.hash}));
 }
 const drag=async(a,b)=>{await p.mouse.move(a,y);await p.mouse.down();await p.mouse.move(b,y,{steps:14});await p.mouse.up();};
 assert.equal(stage,'sw-race');
 const detailButton=p.getByRole('button',{name:/^More detail:/});
 const once=async(label,gesture)=>{phase=[renderer,viewport.width,repeat,label].join(':');await gesture();};
 const hasPending=z=>detailHold.some(r=>r.phase.startsWith([renderer,viewport.width,repeat].join(':'))&&r.path.includes('/'+z+'/')&&r.closedAt===null&&r.releasedAt===null);
 const waitPending=async z=>{const deadline=performance.now()+4200;while(!hasPending(z)&&performance.now()<deadline)await new Promise(r=>setTimeout(r,15));return hasPending(z);};
 holdDetail=true;
 let h17=false,h18=false,returnRead=null;
 try{
   await once('high',()=>detailButton.click());
   h17=await waitPending(17);
   await once('highest',()=>detailButton.click());
   h18=await waitPending(18);
   await once('reset',()=>detailButton.click());
   await p.waitForTimeout(350);
   returnRead=await capture('reset-held');
 } finally {
   holdDetail=false;
   for(const t of detailHold)if(!t.closedAt&&t.releasedAt===null)t.release();
 }
 await p.waitForTimeout(700);
 const last=await capture('after-700ms'), old=snapshots[0], prefix=[renderer,viewport.width,repeat].join(':');
 const rails=requests.filter(r=>r.phase.startsWith(prefix)&&r.path.startsWith('/railway_line_high,'));
 await p.waitForTimeout(900);
 const later=await capture('after-1600ms');
 const settled={renderer,viewport,repeat,old,preCycle,returnRead,last,later,h17,h18,button:await detailButton.getAttribute('title'),held:detailHold.filter(t=>t.phase.startsWith(prefix)).map(({release,...rest})=>rest),rails,browserTiles:[...networkRows.values()]};
 motions.push(settled);
 console.log(JSON.stringify({renderer,view:viewport.width,h17,h18,held: settled.held.length,preReleaseAborts:settled.held.filter(x=>x.closedAt!==null&&x.releasedAt===null).length,oldInk:old.railInk,resetInk:returnRead?.railInk,postInk:last.railInk,identical:old.roiHash===last.roiHash,button:settled.button,starts:rails.length}));
 assert.ok(last.railInk>25,'returned map must paint rails');
 assert.ok(Math.abs(center(last)[0]-center(old)[0])<.0002,'detail cycle must restore ground-camera longitude');
 await motionNetwork?.detach();

}

try {
 const views=(process.env.ATLAS_NATIVE_VIEWS??'1024x720').split(',').map(x=>{const [width,height]=x.split('x').map(Number);return {width,height};});
 for(const viewport of views)for(const r of (process.env.ATLAS_NATIVE_RENDERERS??'webgl,canvas').split(','))for(let repeat=1;repeat<=Number(process.env.ATLAS_NATIVE_REPEATS??1);repeat++){
   const pwa=await context(r,'allow',viewport);
   const si=await measure(pwa,r,'install',viewport,repeat);
   await si.waitForFunction(async()=>!!(await navigator.serviceWorker.getRegistration())?.active,null,{timeout:24000});
   await si.close();
   for (const stage of ['sw-race']) {
      const sw=await measure(pwa,r,stage,viewport,repeat);
      assert.ok(await sw.evaluate(()=>navigator.serviceWorker.controller));
      await motion(sw,r,viewport,repeat,stage);
      await sw.close();
   }
   await pwa.close();

 }
} finally {
 const output=process.env.ATLAS_NATIVE_OUTPUT??'/tmp/atlas-native-cache.json';
 await writeFile(output,JSON.stringify({result,motions,requests,tunnels,rejects,holdImageryEvents,detailTrace})+'\n');
 holdImageryResolve?.();await browser.close();for(const s of socketSet)s.destroy();
 srv.closeAllConnections();await Promise.all([new Promise(r=>srv.close(r)),new Promise(r=>proxy.close(r))]);await rm(scratch,{recursive:true,force:true});
}
