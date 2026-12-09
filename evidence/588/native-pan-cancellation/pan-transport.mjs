import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {chromium} from 'playwright';
import {BROWSER_ARGS,launchBrowser} from './scripts/browser.mjs';
const intercepted=process.env.INTERCEPTED==='1', retained=process.env.RETAINED==='1';
import vtpbf from 'vt-pbf';
import {build} from 'esbuild';
const canvasMode=process.env.RENDERER==='canvas';
const canvasJS=canvasMode?(await build({bundle:true,write:false,format:'iife',globalName:'fixtureCanvas',stdin:{resolveDir:process.cwd(),contents:
 `export {flatCamera} from './styles/flat-camera.mjs';
 export {planFlatSourceTiles} from './styles/flat-source-plan.mjs';
 export {createFlatTileRequests} from './styles/flat-tile-requests.mjs';
 export {flatVectorTile} from './styles/flat-vector.mjs';`}})).outputFiles[0].contents:null;
const pkg=process.env.BASELINE||'styles/vendor/maplibre-gl-5.24.0-atlas.7.js';
const body=await readFile(pkg), admitted=[],release=new Map();
const evt=(type,tile)=>admitted.push({type,tile});
const host=createServer((req,res)=>{
 const path=req.url;
 if(path==='/')return res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'unsafe-inline'; worker-src blob:; connect-src 'self'"}).end('<!doctype html><div id="map" style="position:absolute;inset:0"></div><script src="/vendor.js"></script>'+ (canvasMode?'<script src="/canvas.js"></script>':''));
 if(path==='/canvas.js'&&canvasJS)return res.writeHead(200,{'Content-Type':'text/javascript'}).end(canvasJS);
 if(path==='/vendor.js')return res.writeHead(200,{'Content-Type':'text/javascript'}).end(body);
 if(path==='/pool.mjs'||path==='/byte-cache.mjs'||path==='/retry-after.mjs'){
  const p=path==='/pool.mjs'?'request-pool.mjs':path.slice(1);
  return void readFile('styles/'+p).then(b=>res.writeHead(200,{'Content-Type':'text/javascript'}).end(b));
 }
 if(!/^\/tile\/4\/\d+\/6$/.test(path))return res.writeHead(404).end();
 const x=+path.split('/')[3];evt('start',x);
 const write=()=>{if(res.destroyed)return;evt('response',x);const bytes=vtpbf.fromGeojsonVt({fixture:{features:[{type:1,geometry:[[2048,2048]],tags:{tile:x}}]}});res.writeHead(200,{'Content-Type':'application/vnd.mapbox-vector-tile','Cache-Control':'no-store'}).end(bytes);};
 res.on('close',()=>{if(!res.writableEnded)evt('closed',x)});
 if([9,10,11,12,13,14].includes(x)){if(!release.has(x))release.set(x,[]);release.get(x).push(write);return;}
 write();
});
await new Promise(r=>host.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+host.address().port;
const browser=await (intercepted?launchBrowser:chromium.launch.bind(chromium))({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||'/usr/bin/chromium',args:['--no-zygote','--single-process','--in-process-gpu',...BROWSER_ARGS]});
const wait=async fn=>{for(let i=0;i<80;i++){if(fn())return true;await new Promise(r=>setTimeout(r,30));}return false;};
try{
 const context=await browser.newContext({viewport:{width:480,height:240},deviceScaleFactor:1,serviceWorkers:'block'});
 const blocked=[];
 if(!intercepted){
  await context.route('**/*',r=>{if(new URL(r.request().url()).origin===base)return r.continue();blocked.push(r.request().url());return r.abort('blockedbyclient');});
  await context.routeWebSocket('**/*',s=>{blocked.push(s.url());s.close();});
 }
 const page=await context.newPage();
 let jsErrors=[];page.on('pageerror',e=>jsErrors.push(String(e)));
 await page.goto(base);
 await page.evaluate(async canvasMode=>{
  const {createRequestPool}=await import('/pool.mjs');
  const pool=createRequestPool({concurrency:2,perOrigin:2,retries:[],timeout:10000});
  const lon=x=>x/16*360-180,lat=y=>Math.atan(Math.sinh(Math.PI*(1-2*y/16)))*180/Math.PI;
  window.fixtureErrors=[];window.reads=[];
  const read=async(params,controller)=>{
   const p=params.url.slice('atlasrail://'.length);
   reads.push({type:'enter',path:p});
   try{return {data:await pool.get(location.origin+'/'+p,controller.signal)};}
   finally{reads.push({type:controller.signal.aborted?'abort':'end',path:p});}
  };
  window.stats=()=>pool.stats();
  window.retain11=()=>{window.shared11=null;void pool.get(location.origin+'/tile/4/11/6',undefined,{priority:5}).then(b=>window.shared11=b.byteLength,e=>window.shared11=String(e));};
  if(canvasMode){
   const el=document.createElement('canvas');el.width=480;el.height=240;document.querySelector('#map').append(el);
   const ctx=el.getContext('2d'),source={type:'vector',minzoom:4,maxzoom:4,bounds:[lon(7.999),lat(7),lon(15),lat(6)]};
   let camera;
   const paint=()=>{
    ctx.clearRect(0,0,el.width,el.height);window.canvasVisible=[];
    const snapshot=scheduler.snapshot();window.fixtureErrors=[...snapshot.errors.values()].flat().map(x=>String(x.error));
    for(const value of snapshot.frame.get('rail')??[]){
     const [tx,ty,,,dx,dy]=camera.tileTransform(value.tile);
     for(const f of value.vector.layer('fixture')){
      const {x,y}=f.paths[0][0],sx=dx+x/f.extent*tx,sy=dy+y/f.extent*tx;
      if(sx<0||sx>=el.width||sy<0||sy>=el.height)continue;
      ctx.fillStyle='#00e000';ctx.beginPath();ctx.arc(sx,sy,9,0,2*Math.PI);ctx.fill();window.canvasVisible.push(f.properties.tile);
     }
    }
   };
   const scheduler=fixtureCanvas.createFlatTileRequests({concurrency:2,changed:paint,load:async({canonical:q,controller})=>({vector:fixtureCanvas.flatVectorTile((await read({url:'atlasrail://tile/'+[q.z,q.x,q.y].join('/')},controller)).data)})});
   window.toX=x=>{camera=fixtureCanvas.flatCamera({center:[lon(x),lat(6.5)],zoom:4,width:480,height:240});scheduler.update(new Map([['rail',{revision:'one',tiles:fixtureCanvas.planFlatSourceTiles(camera,source)}]]));paint();};
   window.visible=()=>window.canvasVisible;
   window.green=()=>{const a=ctx.getImageData(0,0,el.width,el.height).data;let n=0;for(let i=0;i<a.length;i+=4)if(a[i]<50&&a[i+1]>175&&a[i+2]<50)n++;return n;};
   toX(8.5);return;
  }
  maplibregl.addProtocol('atlasrail',read);
  window.m=new maplibregl.Map({container:'map',center:[lon(8.5),lat(6.5)],zoom:4,minZoom:4,maxZoom:4,renderWorldCopies:false,
   fadeDuration:0,attributionControl:false,canvasContextAttributes:{preserveDrawingBuffer:true},style:{version:8,sources:{rail:{type:'vector',minzoom:4,maxzoom:4,tiles:['atlasrail://tile/{z}/{x}/{y}'],bounds:[lon(7.999),lat(7),lon(15),lat(6)]}},layers:[{id:'dots',type:'circle',source:'rail','source-layer':'fixture',paint:{'circle-radius':9,'circle-color':'#00e000'}}]}});
  // Matches the app's active-read bridge; the actual pooled URLs are loopback.
  m._atlasRetainTileRead=url=>pool.retainActive(location.origin+'/'+url.slice('atlasrail://'.length));
  m.on('error',e=>fixtureErrors.push(e.error?.message||String(e.error)));
  window.toX=x=>m.jumpTo({center:[lon(x),lat(6.5)]});
  window.visible=()=>m.queryRenderedFeatures({layers:['dots']}).map(f=>f.properties.tile);
  window.green=()=>new Promise(resolve=>{m.once('render',()=>{const c=m.getCanvas(),gl=c.getContext('webgl2')||c.getContext('webgl'),a=new Uint8Array(4*c.width*c.height);gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,a);let n=0;for(let i=0;i<a.length;i+=4)if(a[i]<50&&a[i+1]>175&&a[i+2]<50)n++;resolve(n);});m.triggerRepaint();});
 },canvasMode);
 await page.waitForFunction(()=>visible().includes(8));
 await page.evaluate(()=>toX(10.99));
 assert.ok(await wait(()=>release.has(10)&&release.has(11)),'outbound holds both lanes');
 if(retained)await page.evaluate(()=>retain11());
 const first=await page.evaluate(()=>({visible:visible(),stats:stats(),reads:[...reads]}));
 await page.evaluate(()=>toX(11.55));
 await page.waitForFunction(()=>reads.some(x=>x.type==='abort'&&x.path.endsWith('/10/6')),null,{timeout:1300}).catch(()=>{});
 const overlap=await page.evaluate(()=>({visible:visible(),stats:stats(),reads:[...reads]}));
 const overlappedAbort=admitted.some(a=>a.type==='closed'&&a.tile===10);
 await page.evaluate(()=>toX(9.50));
 // Release only the true return's new tile. The obsolete reads are not released here.
 const returnAdmission=await wait(()=>release.has(9));
 if(returnAdmission)for(const f of release.get(9))f();
 const returnFrame=await page.waitForFunction(()=>visible().includes(9),null,{timeout:2100}).then(()=>true,()=>false);
 const beforeCleanup=await page.evaluate(async()=>({visible:visible(),greenPixels:await green(),stats:stats(),reads:[...reads],errors:[...fixtureErrors]}));
 const beforeWire=[...admitted];
 let shared11=null;
 if(retained){
  assert.equal(beforeWire.filter(x=>x.type==='start'&&x.tile===11).length,1);
  assert.equal(beforeWire.filter(x=>x.type==='closed'&&x.tile===11).length,0);
  for(const fn of release.get(11))fn();
  await page.waitForFunction(()=>typeof window.shared11==='number'&&window.shared11>0);
  shared11=await page.evaluate(()=>window.shared11);
 }
 const printed={renderer:canvasMode?'canvas':'webgl',retained,shared11,transport:intercepted?'intercepted':'native',browser:browser.version(),vendor:createHash('sha256').update(body).digest('hex'),first,overlap,overlappedAbort,returnAdmission,returnFrame,beforeCleanup,wire:[...admitted],jsErrors,blocked};
 console.log(JSON.stringify(printed,null,2));
 for(const callbacks of release.values())for(const f of callbacks)f();
 assert.ok(returnFrame&&beforeCleanup.greenPixels>100);
 assert.equal(overlap.reads.filter(x=>x.path.endsWith('/11/6')&&x.type==='enter').length,1);
 assert.ok(!overlap.reads.some(x=>x.path.endsWith('/11/6')&&x.type==='abort'));
 assert.equal(beforeCleanup.stats.cancelled,retained?2:3);
 assert.equal(beforeCleanup.stats.coalesced,retained?1:0);
 if(!intercepted)assert.deepEqual(printed.wire.filter(x=>x.type==='closed').map(x=>x.tile).sort(),retained?[10,12]:[10,11,12]);
 else assert.equal(printed.wire.filter(x=>x.type==='closed').length,0);
 assert.deepEqual(blocked,[]);
 assert.deepEqual(jsErrors,[]);
 await context.close();
}finally{await browser.close();host.closeAllConnections();host.close();}
