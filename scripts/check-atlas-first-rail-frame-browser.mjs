import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import geojsonvt from 'geojson-vt';
import {launchBrowser} from './browser.mjs';
import {createPreviewServer} from './serve.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';

const server=createPreviewServer(process.env.ATLAS_STARTUP_STYLES?{root:process.env.ATLAS_STARTUP_STYLES}:{});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/';
const origin=[.00275,-.00275];
const feature=(type,coordinates,properties)=>({type:'Feature',geometry:{type,coordinates},properties});
const tile=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:20,extent:4096,buffer:64});
const vector={
 railway_line_high:tile([feature('LineString',[[.0022,origin[1]],[.0033,origin[1]]],{osm_id:487,feature:'rail',railway:'rail',state:'present',usage:'main'})]),
 standard_railway_text_stations:tile([feature('Point',origin,{osm_id:542,feature:'station',railway:'station',state:'present',station:'train',station_size:'large',name:'MotionStop'})])
};
const mapURL=base+'?background=plain&mode=infrastructure&language=en&relief=0&trackCounts=0&detail=0&stations=0&names=0&transport=0&destinations=0&constraints=0#16/'+origin[1]+'/'+origin[0];
const providerTile=path=>/\/\d+\/\d+\/\d+$/.test(path);
const signal=path=>path.startsWith('/railway_signals/');
const rail=path=>path.startsWith('/railway_line_high,');
const primary=path=>providerTile(path)&&(signal(path)||rail(path));
const waitUntil=async(fn,hint,timeout=7000)=>{
 const start=performance.now();
 while(!fn()){ if(performance.now()-start>timeout)throw new Error(hint);await new Promise(r=>setTimeout(r,25));}
};
const browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
const results=[];
async function open(renderer,viewport,holds=[]) {
 const ctx=await browser.newContext({viewport,deviceScaleFactor:1,reducedMotion:'reduce',serviceWorkers:'block'});
 const events=[],errors=[],release={}; let phase='start';
 const gates=Object.fromEntries(holds.map(path=>[path,new Promise(r=>release[path]=r)]));
 await installEmptyMapProviders(ctx,base);
 await ctx.route('https://openrailwaymap.app/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(primary(path))events.push({action:'start',path,phase,at:performance.now()});
  if(gates[path]&&phase==='start'){events.push({action:'held',path,phase,at:performance.now()});await gates[path];}
  try {await route.fulfill(ormVectorFixture(path,vector,undefined,{emptyLayers:true})??{status:404,body:''});}
  catch(error){if(!gates[path])throw error;}
 });
 await ctx.addInitScript(renderer=>{
  localStorage.setItem('atlas_disable_webgl',renderer==='canvas'?'1':'0');
  window.__firstRailFrame=null;
  window.__baseline={release:null,raf:[],longTasks:[]};
  function frame(t){if(window.__baseline.release!==null&&window.__baseline.raf.length<180)window.__baseline.raf.push(t);requestAnimationFrame(frame);}
  requestAnimationFrame(frame);
  try{new PerformanceObserver(list=>window.__baseline.longTasks.push(...list.getEntries().map(e=>({start:e.startTime,duration:e.duration})))).observe({type:'longtask',buffered:true});}catch{}
  if(renderer!=='canvas')return;
  const p=CanvasRenderingContext2D.prototype, stroke=p.stroke, clear=p.clearRect;
  window.__atlasFrameRail=0;window.__atlasFrameTimes=[];
  p.clearRect=function(...args){if(this.canvas.matches('canvas.atlas-flat-preview')){window.__atlasFrameRail=0;if(window.__atlasRecord)window.__atlasFrameTimes.push(performance.now());}return clear.apply(this,args);};
  p.stroke=function(...args){const result=stroke.apply(this,args);if(this.canvas.matches('canvas.atlas-flat-preview')&&this.strokeStyle==='#2356b6'){window.__atlasFrameRail++;if(window.__baseline.release!==null&&window.__firstRailFrame===null)window.__firstRailFrame=performance.now();}return result;};
 },renderer);
 const page=await ctx.newPage();
 for(const [event,action] of [['requestfailed','failed'],['requestfinished','finished']])page.on(event,r=>{
  const u=new URL(r.url());
  if(u.hostname==='openrailwaymap.app'&&primary(u.pathname))events.push({action,path:u.pathname,phase,at:performance.now(),cause:r.failure()?.errorText});
 });
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(mapURL,{waitUntil:'domcontentloaded'});
 const selector=renderer==='canvas'?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas';
 const pane=page.locator(selector);
 await pane.waitFor({timeout:12000});
 if(renderer==='webgl')await page.evaluate(async()=>{
  window.fixtureMap=(await import(document.querySelector('script[type="module"]').src)).map;
  window.__atlasFrameTimes=[];
  window.fixtureMap.on('render',()=>{
    if(window.__baseline.release===null||window.__firstRailFrame!==null)return;
    const map=window.fixtureMap,layer='infrastructure-tracks';
    if(map.getLayer(layer)&&map.queryRenderedFeatures({layers:[layer]}).some(f=>Number(f.properties.osm_id)===487))
      window.__firstRailFrame=performance.now();
  });
 });
 return {ctx,page,events,errors,release,changePhase:v=>phase=v};
}

const widths=[{width:1024,height:720},{width:450,height:800}];
const observation=[];
try{
 for(const viewport of widths)for(const renderer of ['webgl','canvas'])for(let repeat=1;repeat<=Number(process.env.STARTUP_REPEATS??'1');repeat++){
   // Derive the exact centre URL rather than guessing layer order.
   const control=await open(renderer,viewport);
   await waitUntil(()=>control.events.some(e=>e.action==='start'&&rail(e.path)&&e.path.endsWith('/16/32768/32768')),'centre source missing',13000);
   const target=control.events.find(e=>e.action==='start'&&rail(e.path)&&e.path.endsWith('/16/32768/32768')).path;
   await control.ctx.close();
   const trial=await open(renderer,viewport,[target]);
   await waitUntil(()=>trial.events.some(e=>e.action==='held'&&e.path===target),'centre source not held',13000);
   const pre=await trial.page.evaluate(()=>{
      const m=window.fixtureMap,l='infrastructure-tracks';
      return {ready:document.body.dataset.mapReady??null,visible:m?.getLayer(l)?m.queryRenderedFeatures({layers:[l]}).length:(window.__atlasFrameRail??0),
        nav:performance.now(),version:new URL(document.querySelector('script[type=module]').src).searchParams.get('v')};
   });
   assert.equal(pre.visible,0,'tile hold must be a real no-rail control');
   await trial.page.evaluate(()=>{window.__baseline.release=performance.now();});
   trial.changePhase('release');
   trial.release[target]();
   await trial.page.waitForFunction(()=>window.__firstRailFrame!==null,null,{timeout:12000});
   const sample=await trial.page.evaluate(()=>{
     const {release,raf,longTasks}=window.__baseline;
     return {release,first:window.__firstRailFrame,raf:raf.filter(t=>t>=release),longTasks:longTasks.filter(t=>t.start>=release)};
   });
   const png=await trial.page.locator(renderer==='canvas'?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas').screenshot();
   const raster=spawnSync('python3',['-c',`import io,sys
from PIL import Image
p=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('RGB')
w,h=p.size
print(sum(b>100 and b-r>=55 and b-g>=35 for r,g,b in p.crop((int(w*.18),int(h*.35),int(w*.82),int(h*.65))).getdata()))`],{input:png,encoding:'utf8'});
   assert.equal(raster.status,0,raster.stderr);
   const railInk=Number(raster.stdout);
   assert.ok(railInk>25,'the presented canvas must have rail-colored pixels');
   assert.ok(sample.first>=sample.release);
   assert.deepEqual(trial.errors,[]);
   const row={renderer,viewport,repeat,pre,target,railInk,sample,releaseToRailMs:sample.first-sample.release,
     providerStarts:trial.events.filter(e=>e.action==='start').length,physicalTargetStarts:trial.events.filter(e=>e.action==='start'&&e.path===target).length,
     physicalTargetFinishes:trial.events.filter(e=>e.action==='finished'&&e.path===target).length,browser:browser.version()};
   observation.push(row);console.log(JSON.stringify(row));
   await trial.ctx.close();
 }
}finally{
 await mkdir('browser-review',{recursive:true});
 await writeFile(process.env.ATLAS_STARTUP_OUTPUT??'browser-review/atlas-588-rail-first-paint.json',JSON.stringify(observation,null,2)+'\n');
 await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));
}
