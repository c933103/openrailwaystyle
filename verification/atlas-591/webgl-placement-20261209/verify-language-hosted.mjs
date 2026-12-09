import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from '../../../scripts/browser.mjs';
import {installEmptyMapProviders, rendererFixture, syntheticProviderTileJson} from '../../../scripts/browser-renderer-fixture.mjs';
import {serveAtlasAppFixture} from '../../../scripts/atlas-app-browser-fixture.mjs';
import {ormVectorFixture} from '../../../scripts/orm-vector-fixture.mjs';
import {stationLanguageStyleReady} from '../../../scripts/rail-fixture-readiness.mjs';
import {candidateLanguageSource} from './language-fence.mjs';
import {stationPlacementPrototype} from './prototype.mjs';
import geojsonvt from 'geojson-vt';

const fence=process.argv.includes('--fence'),place=process.argv.includes('--placement'),pixels=process.argv.includes('--pixels');
const centre=[106.9,47.9],zoom=6.5, id='9898901', other='9898902';
const geom=coordinates=>({type:'Point',coordinates});
const props=(id,osm_type='node')=>({id:osm_type+'-'+id+'-train-station',osm_id:id,osm_type,
  feature:'station',station:'train',state:'present',station_size:'normal',
  name:'Steppe Central','name:en':'Steppe Central','name:fr':'Gare des steppes'});
const feature=(geometry,properties)=>({type:'Feature',geometry,properties});
const curatedGeom=geom([105.5,48.55]);
const cp={...props(id),id:'node-'+id,osm_ids:'node-'+id,tier:3,rank:0};
const curated=name=>feature(curatedGeom,{...cp,...name});
const data=features=>({type:'FeatureCollection',features});
const hubs=data([curated({name:'',atlas_name:''})]);
const provider=data([feature(geom([108.55,48.45]),props(id)),
    feature(geom([108.35,47.25]),props(id,'way')),feature(geom([105.6,47.2]),props(other))]);
const index=geojsonvt(provider,{maxZoom:12,indexMaxZoom:8,buffer:64,extent:4096});
const layers=Object.fromEntries(['standard_railway_text_stations','standard_railway_text_stations_low','standard_railway_text_stations_med'].map(key=>[key,index]));
const server=await serveAtlasAppFixture(),base=server.origin+'/';
const engine=process.argv.find(v=>v.startsWith('--engine='))?.slice(9)||'chromium';
assert.ok(['chromium','webkit'].includes(engine),'engine must be local Chromium or WebKit');
const localChromium=engine==='chromium'&&process.env.CHROMIUM_EXECUTABLE;
const browser=await launchBrowser({engine,...(localChromium?
 {executablePath:localChromium,args:['--no-zygote','--single-process','--in-process-gpu']}:{})});
try{
 const context=await browser.newContext({viewport:{width:980,height:690},serviceWorkers:'block'});
 if(pixels)await context.addInitScript(()=>{
  const raw=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(type,options){
   return raw.call(this,type,/^webgl2?$/.test(type)?{...options,preserveDrawingBuffer:true}:options);
  };
 });
 const assets=await rendererFixture(base);
 if(place){
  const key=[...assets.keys()].find(k=>k.includes('/maplibre-gl-')&&k.endsWith('.js'));
  assert.ok(key,'pinned MapLibre browser script');
  const a=assets.get(key);
  assets.set(key,{...a,body:Buffer.from(stationPlacementPrototype(a.body.toString('utf8'),
    '270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038',{atomic:true}))});
 }
 const providerRoutes={blob:0,http:0,https:0,other:0};
 const legacyCatchAll=process.argv.includes('--legacy-provider-route');
 const replayBlobs=engine==='webkit'&&!legacyCatchAll;
 let fulfilledWorkerBlobs=0;
 if(replayBlobs)await context.addInitScript(()=>{
  const create=URL.createObjectURL.bind(URL),objects=new Map();
  window.fixtureRendererBlobs=objects;
  URL.createObjectURL=function(value){
   const url=create(value);
   if(value instanceof Blob&&value.size>0&&value.size<=2*1024*1024)
    objects.set(url,value);
   return url;
  };
 });
 await installEmptyMapProviders(context,base,{rendererAssets:assets,legacyCatchAll,onRoute:protocol=>{
  const key=protocol.slice(0,-1);
  if(['http','https','blob'].includes(key))providerRoutes[key]++;
  else providerRoutes.other++;
 }});
 await context.addInitScript(tileJson=>{
  window.stationFixtureErrors=[];
  window.stationFixtureWorkers=[];
  const NativeWorker=window.Worker;
  window.Worker=new Proxy(NativeWorker,{construct(target,args,newTarget){
   const instance=Reflect.construct(target,args,newTarget);
   const url=new URL(args[0],location.href);
   const state={kind:url.protocol==='blob:'?'blob':url.pathname,received:0,sent:0,errors:[]};
   window.stationFixtureWorkers.push(state);
   instance.addEventListener('message',()=>{state.received++;});
   const postMessage=instance.postMessage;
   instance.postMessage=function(...args){state.sent++;return postMessage.apply(this,args);};
   instance.addEventListener('error',e=>state.errors.push({message:e.message,lineno:e.lineno,colno:e.colno}));
   if(url.protocol==='blob:')void fetch(url).then(r=>r.text()).then(source=>{
    state.length=source.length;
    state.preamble=source.startsWith('var sharedModule = {}; (')?'MapLibre':null;
    state.tileJsonMatch=source===tileJson;
    if(!state.tileJsonMatch)try{state.tileJsonMatch=JSON.stringify(JSON.parse(source))===tileJson;}catch{}
   },e=>{state.sourceError=String(e);});
   return instance;
  }});
  window.addEventListener('error',event=>{
   const source=event.filename||event.target?.src;
   const cleanSource=source?.split(/[?#]/,1)[0];
   window.stationFixtureErrors.push({message:event.message,source:cleanSource,line:event.lineno,
    column:event.colno,stack:event.error?.stack});
  },true);
 },JSON.stringify(syntheticProviderTileJson));
 const page=await context.newPage(), errors=[], pageErrorStacks=[], tileRequests=new Set(), recentFailures=[];
 // WebKit exposes local worker Blob requests to Playwright. Fulfill only
 // exact objects registered by this page; never allow network transport.
 if(replayBlobs)await context.route(url=>url.protocol==='blob:'&&url.origin===server.origin,async route=>{
  const body=await page.evaluate(url=>window.fixtureRendererBlobs?.get(url)?.text()??null,route.request().url());
  if(typeof body!=='string'||!body.startsWith('var sharedModule = {}; ('))return route.abort('blockedbyclient');
  fulfilledWorkerBlobs++;
  return route.fulfill({body,contentType:'text/javascript'});
 });
 page.on('requestfailed',request=>{
  const url=new URL(request.url());
  recentFailures.push([url.origin+url.pathname,request.resourceType(),request.failure()?.errorText]);
  if(recentFailures.length>24)recentFailures.shift();
 });
 page.on('pageerror',e=>{errors.push(String(e));pageErrorStacks.push(e.stack);});
 const fullStyle=JSON.parse(await readFile('styles/world.style.json','utf8'));
 fullStyle.sources.stationMajor.data=hubs;

 await page.route('**/world.style.json*',route=>route.fulfill({json:fullStyle}));
 await page.route('**/major-stations.geojson*',route=>route.fulfill({json:hubs}));
 await page.route('**/data/station-points/manifest.json',route=>route.fulfill({json:{complete:false}}));
 await page.route('https://openrailwaymap.app/**',route=>{
  const u=new URL(route.request().url()); if(u.pathname.includes('text_stations'))tileRequests.add(u.pathname+' '+u.search);
  const response=ormVectorFixture(u.pathname,layers);
  return response?route.fulfill(response):route.fallback();
 });
 if(fence)for(const module of ['app.mjs','map-model.mjs']){
  const code=candidateLanguageSource(module,await readFile('styles/'+module));
  await page.route(base+module+'*',route=>route.fulfill({contentType:'text/javascript',body:code}));
 }
 await page.goto(base+'?mode=infrastructure&language=en&relief=0&stations=1&autoGlobe=0#'+zoom+'/'+centre[1]+'/'+centre[0]);
 await page.waitForSelector('body[data-map-ready="true"]',{timeout:25000});
 await page.evaluate(async()=>{window.stationMap=(await import(document.querySelector('script[type="module"]').src)).map;
  window.rendered=()=>{
   const m=stationMap,l=m.getStyle().layers.filter(l=>l.id.startsWith('station-')&&l.type==='symbol'&&['stationMajor','stationLow','stationMed','stations'].includes(l.source)).map(l=>l.id);
   return [...new Map(m.queryRenderedFeatures({layers:l})
     .map(f=>[f.source,f.properties.osm_type,f.properties.osm_id,f.properties.atlas_language,f.properties.atlas_name])
     .map(x=>[JSON.stringify(x),x])).values()].sort();
  };
 });
 const switchTo=async lang=>{
  if(await page.locator('#language').inputValue()!==lang){
   await page.evaluate(()=>{window.fixturePinned=null;});
   await page.selectOption('#language',lang);
  }
  try{
   await page.waitForFunction(stationLanguageStyleReady,lang,{timeout:20000});
  }catch(error){
   const state=await page.evaluate(()=>{
    const m=window.stationMap,style=m?.getStyle(),raw=m?.style;
    const states=Object.entries(raw?.tileManagers??{}).map(([id,cache])=>({
     id,used:cache.used,metadata:cache._sourceLoaded,loaded:cache.loaded?.(),
     tiles:(cache._inViewTiles?.getAllTiles?.()??[]).reduce((counts,tile)=>{
      counts[tile.state]=(counts[tile.state]??0)+1;return counts;
     },{})
    })).filter(s=>s.loaded===false || Object.keys(s.tiles).length);
    return {
     selection:document.querySelector('#language')?.value,
     ready:document.body.dataset.mapReady,
     status:document.querySelector('#map-status')?.textContent,
     renderer:m?.constructor?.name,webgl:!!m?.painter?.context?.gl,
     languageURL:style?.sources?.openmaptiles?.url,
     styleLoaded:m?.isStyleLoaded?.(),tilesLoaded:m?.areTilesLoaded?.(),
     camera:m?.getCenter?.(),zoom:m?.getZoom?.(),states,
     styleMetadata:raw?._loaded,pendingSources:Object.keys(raw?._updatedSources??{}),
     imagesLoaded:raw?.imageManager?.isLoaded?.(),
     windowErrors:window.stationFixtureErrors?.slice(-12),workers:window.stationFixtureWorkers,
     sources:Object.keys(style?.sources??{}).length
    };
   }).catch(e=>({snapshotError:String(e)}));
   console.error('station-language-readiness '+JSON.stringify({
    engine,fence,place,pixels,lang,state,providerRoutes,fulfilledWorkerBlobs,pageErrors:errors,pageErrorStacks,recentFailures,tileRequests:tileRequests.size
   }));
   throw error;
  }
  await page.waitForFunction(([lang,id])=>rendered().some(([src,type,k,g])=>src==='stationLow'&&type==='node'&&k===id&&g===lang),[lang,other],{timeout:5000}).catch(async error=>{
   console.error([...tileRequests].slice(-24));
   console.error(await page.evaluate(()=>{
    const m=stationMap, l=m.getStyle().layers.filter(l=>l.id.includes('station')&&l.type==='symbol').map(l=>[l.id,l.layout?.visibility]);
    return {z:m.getZoom(), centre:m.getCenter(), rendered:rendered(), l,
      low:m.querySourceFeatures('stationLow',{sourceLayer:'standard_railway_text_stations_low'}).slice(0,4).map(f=>f.properties)};
   })); throw error;
  });
 };
 const stage=async (scenario,props,lang)=>{
  await page.evaluate(features=>{
   const source=stationMap.getSource('stationMajor');
   if(window.fixtureSource!==source){
    const commit=source.setData.bind(source);
    window.fixtureSource=source;window.fixtureCommit=commit;
    // Freeze only this deliberately replayed input for the sample. The real
    // worker, style, renderer and late provider requests run unchanged.
    source.setData=(...args)=>window.fixturePinned===source?source:commit(...args);
   }
   window.fixturePinned=source;
   window.fixtureCommit({type:'FeatureCollection',features});
  },[curated(props)]);
  // Verify that the tested stale/current payload reached the real GeoJSON
  // worker, then wait through the renderer's unchanged fade interval.
  await page.waitForFunction(({language,caption})=>stationMap.querySourceFeatures('stationMajor').some(f=>
    f.properties.atlas_language===language&&f.properties.atlas_name===caption),{language:props.atlas_language,caption:props.atlas_name},{timeout:12000});
  await page.waitForTimeout(600);
  let ink;
  if(pixels){
   ink=await page.evaluate(async ({x,y})=>{
    const m=stationMap;
    m.setPaintProperty('station-major-3-names','text-color','#e100b3');
    await new Promise((resolve,reject)=>{
     const timer=setTimeout(()=>reject(new Error('no frame for curated paint sample')),5000);
     m.once('render',()=>{clearTimeout(timer);resolve();});m.triggerRepaint();
    });
    const gl=m.painter.context.gl,canvas=m.getCanvas();
    const lng=x+360*Math.round((m.getCenter().lng-x)/360);
    const pt=m.project([lng,y]),scale=canvas.width/canvas.clientWidth;
    const left=Math.max(0,Math.round((pt.x-115)*scale)),right=Math.min(canvas.width,Math.round((pt.x+115)*scale));
    const bottom=Math.max(0,canvas.height-Math.round((pt.y+65)*scale)),top=Math.min(canvas.height,canvas.height-Math.round((pt.y-65)*scale));
    const w=right-left,h=top-bottom;
    if(w<8||h<8)throw new Error('curated paint sample is not on screen');
    const d=new Uint8Array(w*h*4),old=gl.getParameter(gl.FRAMEBUFFER_BINDING);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    try{gl.readPixels(left,bottom,w,h,gl.RGBA,gl.UNSIGNED_BYTE,d);}
    finally{gl.bindFramebuffer(gl.FRAMEBUFFER,old);}
    let hit=0;for(let k=0;k<d.length;k+=4)if(d[k]>170&&d[k+1]<65&&d[k+2]>125&&d[k+2]<215)hit++;
    return hit;
   },{x:105.5,y:48.55});
  }
  return page.evaluate(({scenario,id,other,lang,ink})=>{
   const features=rendered();
   return {scenario,lang,ink,zoom:stationMap.getZoom(),centre:stationMap.getCenter().lng,names:features.filter(([,type,k])=>type==='node'&&k===id),
    otherName:features.find(([,type,k])=>type==='node'&&k===other)?.[3],
    equalIdOtherType:features.some(([,type,k])=>type==='way'&&k===id),
    dot:stationMap.queryRenderedFeatures({layers:['station-major-dots']}).some(f=>f.properties.osm_id===id)};
  },{scenario,id,other,lang,ink});
 };
 const samples=[];
 for(const [lang,stale] of [['en','fr'],['fr','en'],['en','fr']]){
  await switchTo(lang);
  samples.push(await stage('stale localized payload',{atlas_language:stale,atlas_name:'Wrong language name'},lang));
  samples.push(await stage('raw caption without owned translation',{name:'Raw stale name',atlas_language:lang,atlas_name:''},lang));
  samples.push(await stage('current localized payload',{atlas_language:lang,atlas_name:lang==='fr'?'Gare des steppes':'Steppe Central'},lang));
 }
 // Drive the real camera between zoom fractions and through an alternate
 // world copy. The location marker is independent of either label owner.
 if(process.argv.includes('--camera'))for(const [lon,z] of [[107.06,6.27],[466.84,6.55],[106.9,6.5]]){
  await page.evaluate(({lon,z})=>{
   window.fixturePinned=null;
   stationMap.setProjection({type:'mercator'});
   stationMap.jumpTo({center:[lon,47.9],zoom:z});
  },{lon,z});
  await switchTo('en');
  const state=await page.evaluate(()=>[stationMap.getZoom(),stationMap.getCenter().lng]);
  assert.ok(Math.abs(state[0]-z)<.001,'the alternate camera zoom was actually selected');
  assert.ok(Math.abs(state[1]-lon)<.05,'the alternate longitude was actually selected');
  samples.push(await stage('stale localized payload',{atlas_language:'fr',atlas_name:'Wrong language name'},'en'));
  samples.push(await stage('current localized payload',{atlas_language:'en',atlas_name:'Steppe Central'},'en'));
 }
 const workers=await page.evaluate(()=>window.stationFixtureWorkers);
 console.log(JSON.stringify({engine,fence,place,samples,errors,workers,providerRoutes,fulfilledWorkerBlobs,recentFailures},null,2));
 for(const row of samples){
  assert.equal(row.otherName,row.lang,'independent provider label remains current');
  assert.ok(row.equalIdOtherType,'equal numeric ID, different OSM type remains');
  assert.ok(row.dot,'curated marker stays painted');
  if(row.scenario==='current localized payload'){
   assert.ok(row.names.some(([source,,,lang])=>source==='stationMajor'&&lang===row.lang));
   if(place)assert.equal(row.names.length,1,'placed current label owns its typed aliases');
   if(pixels)assert.ok(row.ink>15,'current curated label leaves visible ink');
  }else{
   if(pixels)assert.equal(row.ink,0,'stale or unlocalized curated text leaves no silent ink');
   assert.deepEqual(row.names.map(([source,,,lang])=>[source,lang]),[['stationLow',row.lang]],'stale/raw curated label cannot replace or duplicate the provider fallback');
  }
 }
 assert.deepEqual(errors,[]);
} finally {await browser.close();await server.close();}
