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
let phase='', base, fixturePort, publicKind='enabled', holdImageryResolve; const holdImageryEvents=[];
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
const controls=[];
async function test(page,view){
  await page.evaluate(()=>{
    const m=window.fixtureMap, orig=m.resize;
    window.testResize=[];
    m.resize=function(...a){
      const observed=Array.isArray(a[0])&&a[0].some(x=>x.target===this.getContainer());
      const [w,h]=this._containerDimensions(), ratio=this._getClampedPixelRatio(w,h), c=this.getCanvas();
      const same=this.transform.width===w&&this.transform.height===h&&c.width===Math.floor(w*ratio)&&c.height===Math.floor(h*ratio);
      window.testResize.push({observed,same,target:[w,h],ratio,suppressed:observed&&same});
      if(observed&&same)return this;
      return orig.apply(this,a);
    };
  });
  await page.getByRole('button',{name:/^More detail:/}).click();
  await page.waitForFunction(()=>window.testResize.some(x=>x.observed&&x.same&&x.suppressed));
  await page.evaluate(()=>{window.trueBoundary=window.testResize.length});
  await page.setViewportSize({width:view.width+37,height:view.height+29});
  await page.waitForFunction(()=>window.testResize.slice(window.trueBoundary).some(x=>x.observed&&!x.same&&!x.suppressed));
  await page.waitForFunction(()=>window.fixtureMap.queryRenderedFeatures().some(f=>f.layer.id==='infrastructure-tracks'));
  const state=await page.evaluate(()=>{
    const m=window.fixtureMap,c=m.getCanvas(),div=m.getContainer(),rect=div.getBoundingClientRect();
    return {backing:[c.width,c.height],viewport:[rect.width,rect.height],css:[div.clientWidth,div.clientHeight],transform:[m.transform.width,m.transform.height],events:window.testResize};
  });
  assert.deepEqual(state.backing,[view.width+37,view.height+29]);
  assert.deepEqual(state.viewport,state.backing);
  assert.deepEqual(state.css,state.transform);
  await page.evaluate(()=>window.fixtureMap.resize());
  assert.deepEqual(await page.evaluate(()=>window.testResize.at(-1).suppressed),false);
  state.explicitEqualResizePreserved=true;
  controls.push({view,state});
}
try {
 const views=(process.env.ATLAS_NATIVE_VIEWS??'1024x720,390x700').split(',').map(z=>{const [width,height]=z.split('x').map(Number);return {width,height};});
 for(const v of views){
  const ctx=await context('webgl','allow',v);
  const p=await measure(ctx,'webgl','real-size-control',v,1);
  await test(p,v);
  await ctx.close();
 }
} finally {
 const output=process.env.ATLAS_NATIVE_OUTPUT??'/tmp/atlas-real-size.json';
 await writeFile(output,JSON.stringify({controls},null,2)+'\n');
 holdImageryResolve?.();await browser.close();for(const s of socketSet)s.destroy();
 srv.closeAllConnections();await Promise.all([new Promise(r=>srv.close(r)),new Promise(r=>proxy.close(r))]);await rm(scratch,{recursive:true,force:true});
}
