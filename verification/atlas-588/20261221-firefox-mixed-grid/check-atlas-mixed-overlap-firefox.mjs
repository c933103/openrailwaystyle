import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import geojsonvt from 'geojson-vt';
import {launchBrowser} from './browser.mjs';
import {createPreviewServer} from './serve.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';

const server=createPreviewServer();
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
const browser=await launchBrowser({engine:'firefox',executablePath:process.env.FIREFOX_EXECUTABLE,headless:false,firefoxUserPrefs:{'webgl.force-enabled':true,'webgl.disabled':false}});
const results=[];
async function open(renderer,viewport,holds=[]) {
 const ctx=await browser.newContext({viewport:null,reducedMotion:'reduce',serviceWorkers:'block'});
 const events=[],errors=[],release={}; let phase='start'; const startAt=performance.now();
 const record=e=>events.push({...e,ms:Number((performance.now()-startAt).toFixed(2))});
 const gates=Object.fromEntries(holds.map(path=>[path,new Promise(r=>release[path]=r)]));
 await installEmptyMapProviders(ctx,base);
 await ctx.route('https://openrailwaymap.app/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(primary(path))record({action:'start',path,phase});
  if(gates[path]&&phase==='start'){record({action:'held',path,phase});await gates[path];}
  try {
   const removeRail=process.env.ATLAS_NEGATIVE_DROP_RAIL==='1'&&phase==='release'&&rail(path);
   await route.fulfill(ormVectorFixture(path,removeRail?{}:vector,undefined,{emptyLayers:true})??{status:404,body:''});
  }
  catch(error){if(!gates[path])throw error;}
 });
 await ctx.addInitScript(renderer=>{
  localStorage.setItem('atlas_disable_webgl',renderer==='canvas'?'1':'0');
  if(renderer!=='canvas')return;
  const p=CanvasRenderingContext2D.prototype, stroke=p.stroke, clear=p.clearRect;
  window.__atlasFrameRail=0;window.__atlasFrameTimes=[];
  p.clearRect=function(...args){if(this.canvas.matches('canvas.atlas-flat-preview')){window.__atlasFrameRail=0;if(window.__atlasRecord)window.__atlasFrameTimes.push(performance.now());}return clear.apply(this,args);};
  p.stroke=function(...args){if(this.canvas.matches('canvas.atlas-flat-preview')&&this.strokeStyle==='#2356b6')window.__atlasFrameRail++;return stroke.apply(this,args);};
 },renderer);
 const page=await ctx.newPage();
 for(const [event,action] of [['requestfailed','failed'],['requestfinished','finished']])page.on(event,r=>{
  const u=new URL(r.url());
  if(u.hostname==='openrailwaymap.app'&&primary(u.pathname))record({action,path:u.pathname,phase,cause:r.failure()?.errorText});
 });
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(mapURL,{waitUntil:'domcontentloaded'});
 const selector=renderer==='canvas'?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas';
 const pane=page.locator(selector);
 await pane.waitFor({timeout:12000});
 if(renderer==='webgl')await page.evaluate(async()=>{
  window.fixtureMap=(await import(document.querySelector('script[type="module"]').src)).map;
  window.__atlasFrameTimes=[];
  window.fixtureMap.on('render',()=>{if(window.__atlasRecord)window.__atlasFrameTimes.push(performance.now());});
 });
 return {ctx,page,events,errors,release,size:await page.evaluate(()=>({width:innerWidth,height:innerHeight,pixelRatio:devicePixelRatio})),nowMs:()=>Number((performance.now()-startAt).toFixed(2)),changePhase:v=>phase=v};
}
const paths=(events,phase)=>[...new Set(events.filter(e=>e.action==='start'&&e.phase===phase).map(e=>e.path))].sort();
async function act(f,kind) {
 f.changePhase('change');
 await f.page.evaluate(()=>{window.__atlasRecord=true;});
 if(kind==='zoom')await f.page.getByRole('button',{name:'Zoom in',exact:true}).click();
 else await f.page.getByRole('button',{name:/^More detail:/}).click();
 await f.page.waitForTimeout(480);
 return f.page.evaluate(()=>({hash:location.hash,detail:document.querySelector('button[aria-label^="More detail:"]')?.getAttribute('aria-pressed'),
   nativeZoom:window.fixtureMap?.getZoom(),center:window.fixtureMap?window.fixtureMap.getCenter().toArray().join(','):document.querySelector('#map').getAttribute('data-flat-center')}));
}
const chosen=process.env.ATLAS_MIXED_ONLY?.split(',')??[];
try{
 for(const viewport of [{width:null,height:null}])
  for(const renderer of ['webgl','canvas'])
   for(const kind of ['zoom','detail']){
    if(chosen.length&&!chosen.includes(renderer+'-'+kind))continue;
    const control=await open(renderer,viewport);
    await waitUntil(()=>paths(control.events,'start').some(p=>signal(p)&&p.includes('/16/'))&&
      paths(control.events,'start').some(p=>rail(p)&&p.endsWith('/16/32768/32768')),'Cold baseline needs both source grids');
    const initial=paths(control.events,'start');
    const afterControl=await act(control,kind);
    await waitUntil(()=>paths(control.events,'change').some(p=>signal(p)&&p.includes('/17/')),'Changed signal grid missing on control');
    const changed=paths(control.events,'change');
    console.error(JSON.stringify({stage:'control',viewport,renderer,kind,initial,changed,afterControl}));
    await control.ctx.close();
    const center=initial.find(p=>rail(p)&&p.endsWith('/16/32768/32768'));
    const obsolete=initial.find(p=>signal(p));
    assert.ok(center&&obsolete,'Fixture needs a visible canonical rail tile and signal tile at z16');
    assert.ok(changed.some(p=>signal(p)&&p.includes('/17/')),'new signal grid must actually load');
    const tested=await open(renderer,viewport,[center,obsolete]);
    await waitUntil(()=>tested.events.filter(e=>e.action==='held').length>=2,'Both old-grid responses must be pending before input');
    const after=await act(tested,kind);
    assert.equal(after.nativeZoom,afterControl.nativeZoom,'same native zoom as control');
    assert.equal(after.center,afterControl.center,'same camera centre as control');
    assert.equal(after.detail,afterControl.detail);
    console.error(JSON.stringify({stage:'held-before-release',viewport,renderer,kind,paths:[center,obsolete],after,events:tested.events}));
    await waitUntil(()=>tested.events.some(e=>e.action==='failed'&&e.path===obsolete&&/ERR_ABORTED|NS_BINDING_ABORTED/.test(e.cause)),'Obsolete provider request did not abort');
    const before=tested.events.slice();
    const retainedWasAborted=before.some(e=>e.action==='failed'&&e.path===center);
    const obsoleteWasAborted=before.some(e=>e.action==='failed'&&e.path===obsolete&&/ERR_ABORTED|NS_BINDING_ABORTED/.test(e.cause));
    const retainedCount=before.filter(e=>e.action==='start'&&e.path===center).length;
    tested.changePhase('release');
    const releasedAtMs=tested.nowMs(); tested.release[center]();tested.release[obsolete]();
    await waitUntil(()=>tested.events.some(e=>e.action==='finished'&&e.path===center)||retainedWasAborted,'Retained original rail response should complete');
    await tested.page.waitForFunction(()=>{
      const map=window.fixtureMap;
      return map?.getLayer('infrastructure-tracks')?map.queryRenderedFeatures({layers:['infrastructure-tracks']}).length>0:window.__atlasFrameRail>0;
    },null,{timeout:6000});
    const firstRailObservedAtMs=tested.nowMs();
    const paint=await tested.page.evaluate(()=>{
      window.__atlasRecord=false;
      const map=window.fixtureMap;
      const count=map?.getLayer('infrastructure-tracks')?map.queryRenderedFeatures({layers:['infrastructure-tracks']}).length:window.__atlasFrameRail;
      const times=window.__atlasFrameTimes; return {count,frames:times.length,longestObservedFrameGapMs:times.length>1?Number(Math.max(...times.slice(1).map((v,i)=>v-times[i])).toFixed(2)):null};
    });
    const outcome={viewport:tested.size,browser:browser.version(),releasedAtMs,firstRailObservedAtMs,renderer,kind,after,center,obsolete,retainedWasAborted,obsoleteWasAborted,retainedCount,paint,
      startCount:initial.length,newCount:changed.length,testErrors:tested.errors,trace:tested.events};
    console.log(JSON.stringify(outcome));
    results.push(outcome);
    if(process.env.ATLAS_OVERLAP_OBSERVE_ONLY!=='1'){
      assert.equal(retainedWasAborted,false,'same canonical transport must survive replacement');
      assert.equal(retainedCount,1,'retained original HTTP request must not be repeated');
      assert.equal(obsoleteWasAborted,true,'abandon unrelated obsolete signal tile before test release');
      assert.equal(tested.events.filter(e=>e.action==='start'&&e.path===center).length,1,'no late replacement before the rail paints');
      assert.ok(tested.events.some(e=>e.action==='finished'&&e.path===center&&e.phase==='release'),'original physical rail response completes after deliberate release');
      assert.ok(paint.count>0,'the sole fixture railway visual must draw when remaining bytes arrive');
      assert.deepEqual(tested.errors,[]);
    }
    await tested.ctx.close();
   }
}finally{
 await mkdir('browser-review',{recursive:true});
 await writeFile('browser-review/atlas-588-mixed-overlap.json',JSON.stringify(results,null,2)+'\n');
 await browser.close();server.closeAllConnections(); await new Promise(r=>server.close(r));
}
