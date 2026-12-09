import {withinDeadline,closeBrowser,armWatchdog} from './mainline-browser-deadlines.mjs';
import {mainlineRunnerWitness} from './mainline-runner-witness.mjs';
import {mainlineAtlasSample} from './mainline-atlas-sample.mjs';
import {mainlineAtlasDiagnostics} from './mainline-atlas-diagnostics.mjs';
import {mainlineOutageVisible} from './mainline-outage-check.mjs';
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {launchBrowser} from './browser.mjs';
import {rendererFixture,installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {BROWSER_LIBRARIES} from './browser-libraries.mjs';
import {MAINLINE_CONTROLS,MAINLINE_REGIONS,sha256} from './mainline-coverage.mjs';
import {mainlineRegion,mainlineTiles} from './mainline-overview.mjs';
import {startMainlineReplayObservation} from './mainline-replay-observation.mjs';
let checkpoint={phase:'preparation'};
const stopWatchdog=armWatchdog(()=>checkpoint);
const evaluate=(page,fn,arg)=>withinDeadline(()=>page.evaluate(fn,arg),`browser evaluation ${JSON.stringify(checkpoint)}`);
const screenshot=(page,options)=>withinDeadline(()=>page.screenshot({...options,timeout:5000}),'failure/snapshot capture',5000);
const base=(process.env.MAP_BASE_URL||'http://127.0.0.1:4173/').replace(/\/?$/,'/');
const published=process.argv.includes('--published');
const observationMode=process.env.MAINLINE_REPLAY_DIAGNOSTIC;
if(observationMode){
 assert.ok(published,'Replay requires the reviewed archived reference data');
 assert.equal(new URL(base).origin,'http://127.0.0.1:4173');
}
const style=published?await (await fetch(new URL('world.style.json',base))).json():JSON.parse(await readFile('styles/world.style.json'));
// One neutral and one Infrastructure layer per mapped classification; the
// compiled style starts with only the Infrastructure strokes visible.
const layers=style.layers.filter(l=>l.source==='railReference');assert.equal(layers.length,6);
assert.deepEqual(layers.filter(l=>l.layout?.visibility!=='none').map(l=>l.id).sort(),
 ['infrastructure-reference-branch','infrastructure-reference-main','infrastructure-reference-unknown']);
const readerModule=new URL('mainline-reference.mjs',base).href;
const renderer=published?new Map():await rendererFixture(base);
const librarySpec=BROWSER_LIBRARIES.find(l=>l.package==='maplibre-gl'&&l.target.endsWith('.js'));
const library=new URL(librarySpec.target,base).href;
const paths=new Map(),requests=[],samples=[],profiles=[],appSamples=[];
let controls,manifest;
if(published){
 const actualLibrary=Buffer.from(await (await fetch(library)).arrayBuffer());
 assert.equal(sha256(actualLibrary),librarySpec.sha256,'Published renderer must match the reviewed pinned bytes');
 manifest=await (await fetch(new URL('data/mainline-reference/manifest.json',base))).json();
 assert.equal(manifest.complete,true);assert.equal(manifest.sources.length,8);
 const response=await fetch(new URL(`data/mainline-reference/generations/${manifest.generation}/coverage-audit.json`,base));
 assert.ok(response.ok);const auditBytes=Buffer.from(await response.arrayBuffer());
 assert.equal(sha256(auditBytes),manifest.coverageAuditSha256,'Published coverage audit must match the versioned generation');
 controls=JSON.parse(auditBytes);assert.equal(controls.length,MAINLINE_CONTROLS.length);
 for(const c of controls)assert.ok(c.chainIdsByZoom&&c.feature.properties.osm_version>0);
}else{
 // Synthetic country viewpoints validate rendering only. Never source proof.
 const features=mainlineRegion({elements:MAINLINE_CONTROLS.map((c,i)=>({type:'way',id:1000+i,version:1,
  tags:{railway:'rail',usage:'main'},geometry:[{lon:c.center[0]-1,lat:c.center[1]},{lon:c.center[0]+1,lat:c.center[1]}]}))});
 const data=mainlineTiles(features),generation='f'.repeat(24);
 const index=JSON.stringify({schema:1,complete:true,generation,tiles:[...data.tiles].map(([key,bytes])=>({key,bytes:bytes.length,sha256:sha256(bytes)}))});
 manifest={...data.manifest,complete:true,generation,oldestSource:'2026-10-09T20:00:00Z',newestSource:'2026-10-09T20:00:00Z',
  sources:MAINLINE_REGIONS.map(region=>({region,source:'synthetic renderer fixture'})),indexSha256:sha256(index)};
 paths.set('manifest.json',Buffer.from(JSON.stringify(manifest)));paths.set(`generations/${generation}/index.json`,Buffer.from(index));
 for(const [key,bytes] of data.tiles)paths.set(`generations/${generation}/${key}.pbf.gz`,bytes);
 controls=MAINLINE_CONTROLS.map((c,i)=>({...c,chainIdsByZoom:Object.fromEntries(Array.from({length:7},(_,z)=>[z,[`way-${1000+i}`]]))}));
}
await mkdir('browser-review',{recursive:true});
if(observationMode){
 assert.equal(manifest.generation,'b0bbe9ea2e5243c366465d72');
 assert.equal(manifest.indexSha256,'4b49aeb763808b100cbafa3e08584ab1475b2a0332f82a527eff9d64353f97d4');
 assert.equal(manifest.coverageAuditSha256,'de191e1baebd01e9a8d5e3913ec4e1488ced84e7d9b116b88ae2b5d82bb1f015');
 const rawManifest=Buffer.from(await (await fetch(new URL('data/mainline-reference/manifest.json',base))).arrayBuffer());
 assert.equal(sha256(rawManifest),'f839ce3a43ef8c52277db169a394846d99342dd54b48e04b0f1d5364a3e55b49');
}
const observation=observationMode?await startMainlineReplayObservation({base,mode:observationMode,sha256}):null;
const leadingProfiles=observation&&process.env.MAINLINE_REPLAY_INCLUDE_LEADING_PROFILES==='1';
const lastObserved=controls.findIndex(c=>c.name==='Germany–Berlin');
if(observation)assert.ok(lastObserved>=0);
// Compact world viewports permit an actual negative Mercator camera zoom;
// taller-than-world Mercator viewports clamp zoom upward in MapLibre.
for(const profile of [{name:'desktop',engine:'chromium',width:800,height:450},
 {name:'android',engine:'chromium',width:360,height:450},
 {name:'safari',engine:'webkit',width:390,height:450}].filter(p=>!observation||leadingProfiles||p.engine==='webkit')){
 const witnessed=Boolean(observation&&profile.engine==='webkit');
 if(observation)observation.mark('profile-start',{profile:profile.name,witnessed});
 checkpoint={phase:'profile setup',profile:profile.name};
 const browser=await launchBrowser({engine:profile.engine}),page=await browser.newPage({viewport:{width:profile.width,height:profile.height}});
 const witness=mainlineRunnerWitness({base,profile:profile.name});witness.observe({browser,page});
 let closing=false,primaryError;
 if(!published)await page.route(library,route=>route.fulfill(renderer.get(library)));
 if(observation)await page.context().route(url=>['http:','https:'].includes(url.protocol)&&
   url.origin!==new URL(base).origin&&url.origin!==new URL(observation.endpoint).origin,route=>route.abort());
 if(profile.engine==='webkit'){
  await page.addInitScript(()=>{
   window.referenceBlobs=new Map();const create=URL.createObjectURL.bind(URL);
   URL.createObjectURL=blob=>{const url=create(blob);referenceBlobs.set(url,blob);return url};
  });
  if(observationMode!=='native-witness')await page.context().route(`blob:${new URL(base).origin}/**`,async route=>{
   const id=witness.workerBegin();let outcome='failed';
   try{
    const body=await evaluate(page,async url=>referenceBlobs.get(url)?.text()??null,route.request().url());
    assert.notEqual(body,null,'Only actual recorded renderer Blob workers can be replayed');
    const checked=observationMode==='legacy-witness'?observation.workerContent(body):body;
    observation?.mark('legacy-blob-replayed',{rawSha256:sha256(body)});
    const result=await route.fulfill({body:checked,contentType:'text/javascript'});outcome='fulfilled';return result;
   }catch(error){if(closing&&/closed/i.test(error.message)){outcome='closing';return route.abort().catch(()=>{})}throw error}
   finally{witness.workerEnd(id,outcome)}
  });
 }
 if(!published)await page.route(new URL('data/mainline-reference/**',base).href,route=>{
  const key=route.request().url().split('/data/mainline-reference/')[1],body=paths.get(key);requests.push({key,bytes:body?.length||0});
  return body?route.fulfill({body,contentType:key.endsWith('.gz')?'application/octet-stream':'application/json'}):route.fulfill({status:404,body:''});
 });
 // Explicit fixture outage for a live thematic overview. No public ORM egress.
 await page.route('https://mainline-fixture.invalid/**',route=>route.fulfill({status:503,body:'upstream unavailable'}));
 await page.route(new URL('mainline-test.html',base).href,route=>route.fulfill({contentType:'text/html',body:'<html><body></body></html>'}));
 try{
  await page.goto(new URL('mainline-test.html',base).href);
  await page.setContent(`<html><body style="margin:0"><div id="test-map" style="width:${profile.width}px;height:${profile.height}px"></div></body></html>`);
  await page.addScriptTag({url:library});
  if(witnessed){
   await observation.installPage(page,evaluate);
   if(observationMode==='native-witness'){
    const workerBody=await evaluate(page,async()=>{const blobs=[...referenceBlobs.values()];if(blobs.length!==1)throw Error('Expected one original MapLibre Blob');return blobs[0].text();});
    await writeFile('styles/atlas-replay-native-worker.js',observation.workerContent(workerBody));
    observation.mark('native-worker-ready',{rawSha256:sha256(workerBody)});
    await evaluate(page,workerUrl=>maplibregl.setWorkerUrl(workerUrl),new URL('atlas-replay-native-worker.js',base).href);
   }
  }
  await evaluate(page,async({layers,base,module})=>{
   const {createReferenceReader}=await import(module),reader=createReferenceReader({root:new URL('data/mainline-reference/',base)});
   window.referenceReader=reader;window.referenceLayers=layers;
   maplibregl.addProtocol('mainlinetiles',async(p,c)=>({data:await reader.tile(p.url.slice('mainlinetiles://'.length),c.signal)}));
   window.testMap=new maplibregl.Map({container:'test-map',minZoom:-2,maxZoom:9,center:[139.75,35.68],zoom:6,fadeDuration:0,
    canvasContextAttributes:{preserveDrawingBuffer:true},style:{version:8,sources:{
     railReference:{type:'vector',tiles:['mainlinetiles://{z}/{x}/{y}'],minzoom:0,maxzoom:6,promoteId:'id'},
     missingLive:{type:'vector',tiles:['https://mainline-fixture.invalid/{z}/{x}/{y}'],minzoom:0,maxzoom:6}},
    layers:[{id:'background',type:'background',paint:{'background-color':'#fafafa'}},...layers,
     {id:'missing-live',type:'line',source:'missingLive','source-layer':'missing',paint:{'line-color':'red'}}]}});
   window.sourceErrors=[];testMap.on('error',e=>sourceErrors.push({source:e.sourceId,message:e.error?.message}));
  },{layers,base,module:readerModule});
  await page.waitForFunction(()=>testMap.isStyleLoaded(),null,{timeout:30000});
  for(const projection of witnessed?['mercator']:['mercator','globe'])for(const c of witnessed?controls.slice(0,lastObserved+1):controls)for(const zoom of [-.1,0,3,4,5,6,7]){
   checkpoint={phase:'source readiness',profile:profile.name,projection,name:c.name,zoom};
   observation?.mark('case-start',checkpoint);
    console.log('MAINLINE_CASE_START',JSON.stringify({...checkpoint,at:new Date().toISOString()}));
   const expected=c.chainIdsByZoom[Math.min(6,Math.max(0,Math.floor(zoom)))],started=Date.now();
   await evaluate(page,({center,zoom,projection,expected})=>{
    testMap.setProjection({type:projection});testMap.jumpTo({center,zoom});
    // Globe queryRenderedFeatures uses a planar approximation in this pinned
    // renderer. Isolate exact expected chains, then check their painted pixels.
    for(const layer of referenceLayers)testMap.setFilter(layer.id,['all',layer.filter,['in',['get','id'],['literal',expected]]]);
   },{center:c.center,zoom,projection,expected});
   try{await withinDeadline(()=>page.waitForFunction(expected=>testMap.loaded()&&testMap.isSourceLoaded('railReference')&&
    testMap.querySourceFeatures('railReference',{sourceLayer:'atlas_mainline_overview',filter:['in',['get','id'],['literal',expected]]}).length,
    expected,{timeout:30000}),`source readiness ${JSON.stringify(checkpoint)}`,35000)}
   catch(error){
    observation?.mark('source-timeout',checkpoint);
    let diagnostic;
    try{diagnostic=await withinDeadline(()=>evaluate(page,()=>({zoom:testMap.getZoom(),center:testMap.getCenter(),loaded:testMap.loaded(),
     sourceLoaded:testMap.isSourceLoaded('railReference'),errorCount:sourceErrors.length,errors:sourceErrors.filter(e=>e.source!=='missingLive').slice(-10),
     rendered:testMap.queryRenderedFeatures({layers:['infrastructure-reference-main','infrastructure-reference-unknown']}).slice(0,30).map(f=>({id:f.properties.id,properties:f.properties}))})), 'source failure diagnostics',5000)}
    catch(diagnosticError){diagnostic={unavailable:diagnosticError.message}}
    const failure={profile:profile.name,projection,name:c.name,zoom,expected,diagnostic,runner:witness.snapshot()};
    console.error('MAINLINE_RENDER_FAILURE',JSON.stringify(failure));
    await writeFile('browser-review/mainline-failure.json',JSON.stringify(failure,null,2)+'\n');
    await screenshot(page,{path:'browser-review/mainline-failure.png'}).catch(captureError=>console.error('MAINLINE_CAPTURE_FAILURE',captureError.message));throw error;
   }
   observation?.mark('source-ready',checkpoint);
   checkpoint={...checkpoint,phase:'render and pixel evidence'};
   const result=await evaluate(page,async expected=>{
    await new Promise(resolve=>{testMap.once('render',resolve);testMap.triggerRepaint()});
    const found=testMap.querySourceFeatures('railReference',{sourceLayer:'atlas_mainline_overview',filter:['in',['get','id'],['literal',expected]]});
    const canvas=testMap.getCanvas(),gl=canvas.getContext('webgl2');gl.finish();
    const scale=canvas.width/testMap.getContainer().clientWidth;let painted=0;
    for(const f of found){
     const lines=f.geometry.type==='LineString'?[f.geometry.coordinates]:f.geometry.coordinates;
     for(const points of lines)for(const coordinate of [...points,...points.slice(1).flatMap((b,i)=>[.25,.5,.75].map(t=>[points[i][0]+t*(b[0]-points[i][0]),points[i][1]+t*(b[1]-points[i][1])]))]){
      const p=testMap.project(coordinate),x=Math.round(p.x*scale),y=canvas.height-Math.round(p.y*scale);
      if(x<5||y<5||x>canvas.width-5||y>canvas.height-5)continue;
      const pixels=new Uint8Array(9*9*4);gl.readPixels(x-4,y-4,9,9,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]&&Math.min(pixels[i],pixels[i+1],pixels[i+2])<230)painted++;
      if(painted)break;
     }
     if(painted)break;
    }
    return {ids:[...new Set(found.map(f=>f.properties.id))],painted,zoom:testMap.getZoom(),errors:sourceErrors.length};
   },expected);
   assert.ok(result.ids.length&&result.painted>0,`${profile.name} ${projection} ${c.name} z${zoom}: actual reference stroke must paint`);
   assert.ok(Math.abs(result.zoom-zoom)<.001,`${profile.name} ${projection}: verify the actual camera zoom, not a clamped request`);
   const sample={profile:profile.name,projection,name:c.name,zoom,cameraZoom:result.zoom,latencyMs:Date.now()-started,ids:result.ids,painted:result.painted};
    samples.push(sample);
    observation?.mark('case-painted',sample);
    console.log('MAINLINE_CASE_END',JSON.stringify({...sample,at:new Date().toISOString()}));
  }
  assert.ok(await evaluate(page,()=>sourceErrors.some(e=>e.source==='missingLive')),'reference success cannot conceal live provider outage');
  profiles.push({...profile,...await evaluate(page,()=>referenceReader.statistics())});
  await screenshot(page,{path:`browser-review/mainline-${profile.name}.png`});
 }catch(error){
  primaryError=error;
  observation?.mark('profile-failure',{...checkpoint,message:error.message});
  console.error('MAINLINE_PROFILE_FAILURE',profile.name,error.stack||error.message);
  await writeFile('browser-review/mainline-profile-failure.json',JSON.stringify({...checkpoint,profile:profile.name,message:error.message,stack:error.stack,runner:witness.snapshot()},null,2)+'\n');
  await screenshot(page,{path:'browser-review/mainline-profile-failure.png'}).catch(captureError=>console.error('MAINLINE_CAPTURE_FAILURE',captureError.message));
  throw error;
 }finally{closing=true;try{await closeBrowser(page.context(),browser,{primaryError})}finally{if(witnessed||primaryError)observation?.close();}}
}
if(observation){
 const expectedCases=(lastObserved+1)*7+(leadingProfiles?2*2*controls.length*7:0);
 assert.equal(samples.length,expectedCases);
 const trace=(await readFile('browser-review/mainline-replay-witness.jsonl','utf8')).trim().split('\n').map(JSON.parse);
 assert.ok(!trace.some(r=>r.type==='trace-overflow'));
 if(observationMode!=='legacy-control')for(const kind of ['page','raf','worker'])
  assert.ok(trace.some(r=>r.type==='clock'&&r.kind===kind),`Missing diagnostic clock: ${kind}`);
 await writeFile('browser-review/mainline-replay-success.json',JSON.stringify({mode:observationMode,leadingProfiles:Boolean(leadingProfiles),generation:manifest.generation,samples},null,2)+'\n');
 stopWatchdog();
 process.exit(0); // Never produce a publisher acceptance report for a diagnostic subset.
}
const latencies=samples.map(s=>s.latencyMs).sort((a,b)=>a-b);
// Exercise the actual Atlas module and theme selection too. This catches a
// missing protocol registration or a runtime visibility override that the
// isolated renderer test cannot detect. External providers stay fixtures.
{
 let primaryError;
 checkpoint={phase:'actual Atlas setup'};
 const browser=await launchBrowser(),context=await browser.newContext({viewport:{width:1000,height:700}});
 await installEmptyMapProviders(context,base,{firstParty:'network'});
 const page=await context.newPage(),c=controls.find(c=>c.name==='Japan–Tokyo');
 const witness=mainlineRunnerWitness({base,profile:'actual-atlas'});witness.observe({browser,page});
 const browserErrors=[];
 page.on('console',message=>{if(message.type()==='error'){browserErrors.push(message.text().slice(0,2000));if(browserErrors.length>50)browserErrors.shift();}});
 page.on('pageerror',error=>{browserErrors.push(error.message.slice(0,2000));if(browserErrors.length>50)browserErrors.shift();});
 if(!published)await page.route(new URL('data/mainline-reference/**',base).href,route=>{
  const key=route.request().url().split('/data/mainline-reference/')[1],body=paths.get(key);
  return body?route.fulfill({body,contentType:key.endsWith('.gz')?'application/octet-stream':'application/json'}):route.fulfill({status:404,body:''});
 });
 await page.route('https://openrailwaymap.app/**',route=>route.fulfill({status:503,body:'explicit thematic-provider outage'}));
 try{
  await page.goto(base+'?language=en&relief=0&inactive=0&transport=0&destinations=0&constraints=0#6/35.68/139.75');
  await page.waitForSelector('body[data-map-ready="true"]',{timeout:90000});
  await evaluate(page,async()=>{window.atlasMap=(await import(document.querySelector('script[type="module"]').src)).map;});
  for(const mode of ['infrastructure','speed','electrification','control','gauge','loading','axle','owner','service'])for(const zoom of [6,7]){
   checkpoint={phase:'actual Atlas mode',mode,zoom};
   await page.locator(`[data-mode="${mode}"]`).click();
   await evaluate(page,({center,zoom})=>{atlasMap.setProjection({type:'mercator'});atlasMap.jumpTo({center,zoom});},{center:c.center,zoom});
   // The Infrastructure view draws the reference in its own mapped-tag
   // colours; every other view draws the neutral strokes. Never both.
   const prefix=mode==='infrastructure'?'infrastructure-reference-':'rail-reference-';
   const shown=[`${prefix}main`,`${prefix}unknown`],hidden=[prefix==='rail-reference-'?'infrastructure-reference-main':'rail-reference-main'];
   const handle=await page.waitForFunction(mainlineAtlasSample,
    {ids:c.chainIdsByZoom[6],shown,hidden,zoom,settleMs:3000,token:`${mode}:${zoom}`},{timeout:30000});
   const sample=await handle.jsonValue();await handle.dispose();
   checkpoint.sample=sample;
   assert.deepEqual(sample.unstableDrops,[],`${mode} z${zoom}: reference disappeared after initial settling`);
   assert.deepEqual(sample.hidden,['none'],`${mode} z${zoom}: ${hidden[0]} must not draw in this view`);
   appSamples.push({mode,zoom,...sample});
  }
  await page.waitForFunction(mainlineOutageVisible,null,{timeout:30000});
  await screenshot(page,{path:'browser-review/mainline-actual-atlas-outage.png'});
 }catch(error){
  primaryError=error;
  console.error('MAINLINE_ATLAS_FAILURE',JSON.stringify(checkpoint),error.stack||error.message);
  const runtime=await withinDeadline(()=>evaluate(page,mainlineAtlasDiagnostics),'Atlas failure diagnostics',5000)
   .catch(diagnosticError=>({diagnosticError:diagnosticError.message}));
  console.error('MAINLINE_ATLAS_STATE',JSON.stringify({runtime,browserErrors,runner:witness.snapshot()}));
  await writeFile('browser-review/mainline-atlas-failure.json',JSON.stringify({...checkpoint,message:error.message,stack:error.stack,runtime,browserErrors,runner:witness.snapshot()},null,2)+'\n');
  await screenshot(page,{path:'browser-review/mainline-atlas-failure.png'}).catch(captureError=>console.error('MAINLINE_CAPTURE_FAILURE',captureError.message));
  throw error;
 }finally{await closeBrowser(context,browser,{primaryError})}
}
const report={scope:published?'Actual OSM generation; exact chain identities':'Synthetic renderer fixtures; no OSM completeness claim',assetBase:base,
 generation:manifest.generation,samples,appSamples,profiles,assetRequests:profiles.reduce((n,p)=>n+p.assetRequests,0),
 requestBytes:profiles.reduce((n,p)=>n+p.assetBytes,0),
 timing:{medianMs:latencies[Math.floor(latencies.length*.5)],p95Ms:latencies[Math.floor(latencies.length*.95)]},providerRequests:0};
await writeFile('browser-review/mainline-reference.json',JSON.stringify(report,null,2)+'\n');
stopWatchdog();
console.log('PASS: independent reference with unavailable thematic provider',JSON.stringify({samples:samples.length,timing:report.timing,generation:manifest.generation}));
