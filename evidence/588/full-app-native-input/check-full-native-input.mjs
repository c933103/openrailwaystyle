import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import geojsonvt from 'geojson-vt';
import {chromium} from 'playwright';
import {BROWSER_ARGS,launchBrowser} from './browser.mjs';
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
const fixtures=new Map();let contextId=0;
const preview=server.listeners('request')[0];
server.removeAllListeners('request');
server.on('request',(req,res)=>{
 const found=/^\/wire\/(\d+)(\/.*)$/.exec(req.url);
 if(!found)return preview(req,res);
 const fixture=fixtures.get(found[1]);
 if(!fixture||req.method!=='GET')return res.writeHead(404).end();
 return fixture(found[2],res);
});
const signal=path=>path.startsWith('/railway_signals/');
const rail=path=>path.startsWith('/railway_line_high,');
const primary=path=>providerTile(path)&&(signal(path)||rail(path));
const waitUntil=async(fn,hint,timeout=7000)=>{
 const start=performance.now();
 while(!fn()){ if(performance.now()-start>timeout)throw new Error(hint);await new Promise(r=>setTimeout(r,25));}
};
const intercepted=process.env.INTERCEPTED==='1';
const options={headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,
  args:[...BROWSER_ARGS,'--no-zygote','--single-process','--in-process-gpu']};
const browser=await (intercepted?launchBrowser:chromium.launch.bind(chromium))(options);
const sha=async path=>createHash('sha256').update(await readFile(path)).digest('hex');
const hashes=Object.fromEntries(await Promise.all(['app.mjs','world.style.json','vendor/maplibre-gl-5.24.0-atlas.7.js','vendor/tile-labels.js','vendor/flat-browser.js'].map(async p=>[p,await sha('styles/'+p)])));
const results=[];
async function open(renderer,viewport,holds=[]) {
 const ctx=await browser.newContext({viewport,deviceScaleFactor:1,reducedMotion:'reduce',serviceWorkers:'block'});
 const events=[],errors=[],release={}, unexpected=[]; let phase='start';
 const opened=performance.now(), record=event=>events.push({...event,ms:+(performance.now()-opened).toFixed(2)});
 const id=String(++contextId), wire='/wire/'+id;
 await installEmptyMapProviders(ctx,base);
 if(!intercepted){
   const exactOrigin=new URL(base).origin;
   // This independent test context may use native HTTP ONLY for the one
   // bound preview+fixture origin. Other reads go to fixture response mocks.
   await ctx.route('**/*',route=>new URL(route.request().url()).origin===exactOrigin &&
     new URL(route.request().url()).pathname.startsWith(wire+'/') ? route.continue() : route.fallback());
   await ctx.routeWebSocket('**/*',ws=>{unexpected.push('websocket');ws.close();});
 }
 await ctx.route('https://openrailwaymap.app/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(providerTile(path)){unexpected.push(path);return route.abort('blockedbyclient');}
   return route.fulfill({status:404,body:''});
 });
 fixtures.set(id,(path,res)=>{
   const trace=primary(path);
   if(trace)record({action:'start',path,phase});
   res.on('close',()=>{if(trace&&!res.writableEnded)record({action:'closed',path,phase});});
   const respond=()=>{
     if(res.destroyed)return;
     const v=ormVectorFixture(path,vector,undefined,{emptyLayers:true});
     if(trace)record({action:'respond',path,phase,bytes:v?.body.length??0});
     res.writeHead(v?200:404,{'Content-Type':v?.contentType??'text/plain','Cache-Control':'no-store'}).end(v?.body);
   };
   if(holds.includes(path)&&phase==='start'){
      if(release[path])throw Error('Unexpected duplicate held transport: '+path);
      record({action:'held',path,phase});release[path]=respond;
   }else respond();
 });
 await ctx.addInitScript(({renderer,wire})=>{
  // Redirect the test's provider URL at the Fetch boundary only. Keep the
  // original request signal and options, let Chromium own the local socket.
  const real=window.fetch;
  window.fetch=(url,options)=>{
   const dest=new URL(typeof url==='string'||url instanceof URL?String(url):url?.url??location.href,location.href);
   if(dest.origin==='https://openrailwaymap.app'&&/\/\d+\/\d+\/\d+(?:\.pbf)?$/.test(dest.pathname)){
      if(url instanceof Request)throw Error('Unexpected Request-object provider call');
      return real.call(window,location.origin+wire+dest.pathname+dest.search,{...options,redirect:'error'});
   }
   return real.call(window,url,options);
  };
  localStorage.setItem('atlas_disable_webgl',renderer==='canvas'?'1':'0');
  if(renderer!=='canvas')return;
  const p=CanvasRenderingContext2D.prototype, stroke=p.stroke, clear=p.clearRect;
  window.__atlasFrameRail=0;window.__atlasFrameTimes=[];
  p.clearRect=function(...args){if(this.canvas.matches('canvas.atlas-flat-preview')){window.__atlasFrameRail=0;if(window.__atlasRecord)window.__atlasFrameTimes.push(performance.now());}return clear.apply(this,args);};
  p.stroke=function(...args){if(this.canvas.matches('canvas.atlas-flat-preview')&&this.strokeStyle==='#2356b6')window.__atlasFrameRail++;return stroke.apply(this,args);};
 },{renderer,wire});
 const page=await ctx.newPage();
 for(const [event,action] of [['requestfailed','failed'],['requestfinished','finished']])page.on(event,r=>{
  const u=new URL(r.url());
  if(u.origin===new URL(base).origin&&u.pathname.startsWith(wire)&&primary(u.pathname.slice(wire.length)))events.push({action,path:u.pathname.slice(wire.length),phase,cause:r.failure()?.errorText});
 });
 page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE',e.message)});
 page.on('response',r=>{if(r.status()>=400) console.error('HTTP',r.status(),new URL(r.url()).pathname);});
 page.on('console',m=>{if(m.type()==='error')console.error('CONSOLE',m.text().slice(0,400));});
 await page.goto(mapURL,{waitUntil:'domcontentloaded'});
 const selector=renderer==='canvas'?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas';
 const pane=page.locator(selector);
 await pane.waitFor({timeout:12000});
 if(renderer==='webgl')await page.evaluate(async()=>{
  window.fixtureMap=(await import(document.querySelector('script[type="module"]').src)).map;
  window.__atlasFrameTimes=[];
  window.fixtureMap.on('render',()=>{if(window.__atlasRecord)window.__atlasFrameTimes.push(performance.now());});
 });
 return {ctx,page,events,errors,release,unexpected,changePhase:v=>phase=v};
}
const paths=(events,phase)=>[...new Set(events.filter(e=>e.action==='start'&&e.phase===phase).map(e=>e.path))].sort();
async function act(f,kind) {
 f.changePhase('change');
 await f.page.evaluate(()=>{window.__atlasRecord=true;});
 if(kind==='zoom')await f.page.getByRole('button',{name:'Zoom in',exact:true}).click();
 else await f.page.getByRole('button',{name:/^More detail:/}).click();
 await f.page.waitForTimeout(480);
 return f.page.evaluate(()=>({readout:document.querySelector('.map-readout')?.textContent??'',hash:location.hash,detail:document.querySelector('button[aria-label^="More detail:"]')?.getAttribute('aria-pressed'),
   nativeZoom:window.fixtureMap?.getZoom(),center:window.fixtureMap?window.fixtureMap.getCenter().toArray().join(','):document.querySelector('#map').getAttribute('data-flat-center')}));
}
const chosen=process.env.ATLAS_MIXED_ONLY?.split(',')??[];
try{
 for(const viewport of [{width:1024,height:720},{width:450,height:800}])
  for(const renderer of ['webgl','canvas'])
   for(const kind of ['zoom','detail']){
    if(process.env.ATLAS_VIEWPORT && viewport.width!==+process.env.ATLAS_VIEWPORT)continue;
    if(chosen.length&&!chosen.includes(renderer+'-'+kind))continue;
    const control=await open(renderer,viewport);
    await waitUntil(()=>paths(control.events,'start').some(p=>signal(p)&&p.includes('/16/'))&&
      paths(control.events,'start').some(p=>rail(p)&&p.endsWith('/16/32768/32768')),'Cold baseline needs both source grids');
    const initial=paths(control.events,'start');
    const afterControl=await act(control,kind);
    await waitUntil(()=>paths(control.events,'change').some(p=>signal(p)&&p.includes('/17/')),'Changed signal grid missing on control');
    const changed=paths(control.events,'change');
    console.error(JSON.stringify({stage:'control',viewport,renderer,kind,initial,changed,afterControl}));
    await control.page.close();
    const center=initial.find(p=>rail(p)&&p.endsWith('/16/32768/32768'));
    const obsolete=initial.find(p=>signal(p));
    assert.ok(center&&obsolete,'Fixture needs a visible canonical rail tile and signal tile at z16');
    assert.ok(changed.some(p=>signal(p)&&p.includes('/17/')),'new signal grid must actually load');
    const tested=await open(renderer,viewport,[center,obsolete]);
    await waitUntil(()=>tested.events.filter(e=>e.action==='held').length>=2,'Both old-grid responses must be pending before input');
    const after=await act(tested,kind);
    assert.equal(after.nativeZoom,afterControl.nativeZoom,'same native zoom as control');
    assert.equal(after.readout,afterControl.readout,'same displayed zoom and detail as control');
    if(renderer==='canvas')assert.match(after.readout,kind==='detail'?/zoom 16\.0.*tile detail: high/:/zoom 17\.0/,'Canvas camera zoom must be independent of detail');
    if(renderer==='webgl'&&kind==='zoom')assert.equal(after.nativeZoom,17);
    assert.equal(after.center,afterControl.center,'same camera centre as control');
    assert.equal(after.detail,afterControl.detail);
    console.error(JSON.stringify({stage:'held-before-release',viewport,renderer,kind,paths:[center,obsolete],after,events:tested.events}));
    await waitUntil(()=>tested.events.some(e=>e.action==='failed'&&e.path===obsolete&&e.cause==='net::ERR_ABORTED'),'Obsolete provider request did not abort');
    if(!intercepted)await waitUntil(()=>tested.events.some(e=>e.action==='closed'&&e.path===obsolete),'Native held socket did not close');
    const before=tested.events.slice();
    const retainedWasAborted=before.some(e=>e.action==='failed'&&e.path===center);
    const obsoleteWasAborted=before.some(e=>e.action==='failed'&&e.path===obsolete&&e.cause==='net::ERR_ABORTED');
    const retainedCount=before.filter(e=>e.action==='start'&&e.path===center).length;
    tested.changePhase('release');
    tested.release[center]();tested.release[obsolete]();
    await waitUntil(()=>tested.events.some(e=>e.action==='finished'&&e.path===center)||retainedWasAborted,'Retained original rail response should complete');
    await tested.page.waitForFunction(()=>{
      const map=window.fixtureMap;
      return map?.getLayer('infrastructure-tracks')?map.queryRenderedFeatures({layers:['infrastructure-tracks']}).length>0:window.__atlasFrameRail>0;
    },null,{timeout:6000});
    const paint=await tested.page.evaluate(()=>{
      window.__atlasRecord=false;
      const map=window.fixtureMap;
      const count=map?.getLayer('infrastructure-tracks')?map.queryRenderedFeatures({layers:['infrastructure-tracks']}).length:window.__atlasFrameRail;
      const spans=window.__atlasFrameTimes.slice(1).map((t,i)=>+(t-window.__atlasFrameTimes[i]).toFixed(2));
      return {count,frames:window.__atlasFrameTimes.length,maxFrameGapMs:spans.length?Math.max(...spans):null};
    });
    const outcome={viewport,renderer,kind,after,center,obsolete,retainedWasAborted,obsoleteWasAborted,retainedCount,paint,obsoleteClosed:before.some(e=>e.action==='closed'&&e.path===obsolete),retainedClosed:before.some(e=>e.action==='closed'&&e.path===center),unexpected:tested.unexpected,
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
      assert.deepEqual(tested.unexpected,[]);
      assert.equal(outcome.retainedClosed,false);
      assert.equal(outcome.obsoleteClosed,!intercepted);
    }
    await tested.page.close();
   }
}finally{
 await mkdir('browser-review',{recursive:true});
 await writeFile(process.env.ATLAS_RECEIPT||'browser-review/atlas-588-full-native.json',JSON.stringify({transport:intercepted?'proxy':'native',browser:browser.version(),hashes,results},null,2)+'\n');
 await browser.close();server.closeAllConnections(); await new Promise(r=>server.close(r));
}
