import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const repo=process.cwd(),load=p=>import(pathToFileURL(resolve(repo,p)));
const {default:geojsonvt}=await load('node_modules/geojson-vt/src/index.js');
const {launchBrowser}=await load('scripts/browser.mjs');
const {installEmptyMapProviders}=await load('scripts/browser-renderer-fixture.mjs');
const {ormVectorFixture}=await load('scripts/orm-vector-fixture.mjs');
const {createPreviewServer}=await load('scripts/serve.mjs');
const exactStyle=await readFile('styles/world.style.json','utf8');
assert.equal(createHash('sha1').update('blob '+Buffer.byteLength(exactStyle)+'\0').update(exactStyle).digest('hex'),'7db066bdf0fe958dd7d67629d93445ebedc88cfe');
const style=JSON.parse(exactStyle),curated=structuredClone(style.sources.stationMajor.data.features.find(x=>x.properties.id==='node-566997277'));
const [lon,lat]=curated.geometry.coordinates,locations={curated:[lon,lat],duplicate:[lon+1.15,lat],distinct:[lon+1.15,lat+.47]};
const id='node-566997277',other='way-566997277';
const f=(key,coordinates,patch={})=>({type:'Feature',geometry:{type:'Point',coordinates},properties:{id:key,feature:'station',state:'present',station:'train',station_size:'normal',name:'Station Sample',...patch}});
style.sources.stationMajor.data={type:'FeatureCollection',features:[curated]};
const split=process.env.FIXTURE_LAYOUT!=='overlap';
const vt=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:16,tolerance:0,extent:4096,buffer:0});
const vector={
  standard_railway_text_stations_low:vt([f(id,split?locations.duplicate:locations.curated),f(other,locations.distinct)]),
  standard_railway_text_stations_med:vt([f(id,locations.duplicate),f(other,locations.distinct)]),
  standard_railway_text_stations:vt([f(id,locations.curated)]),
};
const server=createPreviewServer({root:resolve(repo,'styles')});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+'/';
const b=await launchBrowser({executablePath:process.env.CHROME});
let admit; const gate=new Promise(r=>{admit=r});
try{
 const ctx=await b.newContext({viewport:{width:990,height:670},reducedMotion:'reduce'});
 await installEmptyMapProviders(ctx,base);
 await ctx.route(base+'world.style.json*', r=>r.fulfill({json:style}));
 const requested=[]; let held=0;
 await ctx.route('https://openrailwaymap.app/**', async route=>{
   const url=new URL(route.request().url()),m=url.pathname.match(/^\/([\w,]+)$/);
   if(m){const layer=m[1];return route.fulfill({json:{tilejson:'3.0.0',minzoom:0,maxzoom:16,tiles:['https://openrailwaymap.app/'+layer+'/{z}/{x}/{y}']}});}
   
   const segments=url.pathname.split('/');
   if(segments[2]==='8'&&segments[1]?.split(',').includes('standard_railway_text_stations')){held++; await gate;}
   const response=ormVectorFixture(url.pathname,vector,x=>requested.push(x),{emptyLayers:true});return route.fulfill(response??{status:404,body:''});
 });
 const p=await ctx.newPage(),errs=[];
 p.on('pageerror',e=>errs.push(e.message));
 await p.goto(base+'?background=plain&mode=infrastructure&language=en&stations=1&names=1&relief=0&trackCounts=0&detail=0&autoGlobe=0#6.7/'+lat+'/'+lon,{waitUntil:'domcontentloaded'});
 await p.waitForSelector('body[data-map-ready="true"]',{state:'attached',timeout:14000});
 await p.evaluate(async({id,other})=>{
   window.m=(await import(document.querySelector('script[type=module][src]').src)).map;
   window.take=()=>{const all=m.queryRenderedFeatures().filter(x=>[id,other].includes(x.properties.id)); const rows=all.filter(x=>x.layer.type==='symbol').map(x=>[x.layer.id,x.properties.id,x.properties.atlas_language??null,x.properties.atlas_name??null]);return {
     zoom:m.getZoom(),center:m.getCenter().toArray(), renderer:m.getCanvas().className,rows:rows.sort(),
     curatedSourceEligible:m.querySourceFeatures('stationMajor').some(f=>f.properties.id===id&&f.properties.atlas_language==='en'&&f.properties.atlas_name==='Station Sample'),
     obstacle:m.getLayer('atlas-fixture-obstacle')?m.queryRenderedFeatures({layers:['atlas-fixture-obstacle']}).length:0,
     dots:all.filter(x=>x.layer.type==='circle').map(x=>[x.layer.id,x.properties.id]).sort(),
     source:m.isSourceLoaded('stationLow')
   }};
 },{id,other});
 const sample=async()=>{await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));return p.evaluate(()=>take());};
 const labels=(v,k)=>new Set(v.rows.filter(x=>x[1]===k).map(x=>x[0]));
 let pending;
 try {
   await p.waitForFunction(id=>take().rows.some(x=>x[1]===id&&x[0].includes('stationLow')),id,{timeout:10000});
   for(let i=0;i<30&&held===0;i++)await new Promise(r=>setTimeout(r,100));
   assert.ok(held>0,'held z8 naming source request');
   pending=await sample();
   assert.equal(labels(pending,id).size,1);
   assert.ok(!pending.rows.some(x=>x[0].startsWith('station-major')));
 }finally{admit();}


 try {
   await p.waitForFunction(([id,other,split])=>{const v=take(),rows=v.rows;return v.source&&rows.some(x=>x[1]===id&&x[0].startsWith('station-major'))&&rows.some(x=>x[1]===other)&&(!split||rows.some(x=>x[1]===id&&x[0].includes('stationLow')));},[id,other,split],{timeout:12000});
 }catch(e){console.log(JSON.stringify({diagnostic:await sample(),requests:requested.slice(-100),errs}));throw e;}
 const initial=await sample(),out={browser:b.version(),split,pending,initial};
 assert.ok(initial.renderer.includes('maplibregl'));
 assert.equal(labels(initial,id).size,2);
 assert.equal(labels(initial,other).size,1);
 await p.evaluate(([lon,lat])=>m.jumpTo({center:[lon+.19,lat+.06],zoom:6.85}),[lon,lat]);
 await p.waitForFunction(()=>take().zoom>6.8&&take().source);
 out.panned=await sample();
 assert.equal(labels(out.panned,id).size,2);
 // Keep a real, current-language feature in the source and the label
 // layer enabled. A later/higher-priority ordinary label takes its collision
 // space before the station packing decision. Provider is spatially separate.
 await p.evaluate(([lon,lat])=>{
   m.addSource('atlas-fixture-obstacle',{type:'geojson',data:{type:'FeatureCollection',features:[{type:'Feature',geometry:{type:'Point',coordinates:[lon,lat]},properties:{}}]}});
   m.addLayer({id:'atlas-fixture-obstacle',type:'symbol',source:'atlas-fixture-obstacle',layout:{'text-field':'BLOCK','text-font':['Noto Sans Bold'],'text-size':33,'text-padding':20,'text-allow-overlap':true,'text-ignore-placement':false}});
 },[lon,lat]);
 try{
   await p.waitForFunction(id=>{const t=take();return t.obstacle&&t.curatedSourceEligible&&t.rows.some(x=>x[1]===id&&x[0].includes('stationLow'))&&!t.rows.some(x=>x[1]===id&&x[0].startsWith('station-major'));},id,{timeout:6500});
 }catch(e){console.log(JSON.stringify({when:'collision',last:await sample(),errs}));throw e;}
 out.occupied=await sample();
 assert.equal(labels(out.occupied,id).size,1);
 assert.equal(labels(out.occupied,other).size,1);
 assert.deepEqual(out.occupied.dots,out.panned.dots);
 // Negative control: filtering on an identity present in the source would
 // delete the single surviving label while its alternative fails placement.
 await p.evaluate(id=>{
  const p='station-stationLow-normal-names';
  window.originalProviderFilter=m.getFilter(p);
  m.setFilter(p,['all',window.originalProviderFilter??true,['!=',['get','id'],id]]);
 },id);
 await p.waitForFunction(([id,other])=>take().rows.some(x=>x[1]===other)&&!take().rows.some(x=>x[1]===id),[id,other],{timeout:6500});
 out.sourceFilterNegative=await sample();
 assert.ok(out.sourceFilterNegative.curatedSourceEligible&&out.sourceFilterNegative.obstacle);
 assert.equal(labels(out.sourceFilterNegative,id).size,0);
 assert.deepEqual(out.sourceFilterNegative.dots,out.panned.dots);
 await p.evaluate(()=>m.setFilter('station-stationLow-normal-names',window.originalProviderFilter));
 await p.waitForFunction(id=>take().rows.some(x=>x[1]===id&&x[0].includes('stationLow')),id);
 out.providerRestored=await sample();
 assert.equal(labels(out.providerRestored,id).size,1);

 await p.evaluate(()=>{m.removeLayer('atlas-fixture-obstacle');m.removeSource('atlas-fixture-obstacle')});
 await p.waitForFunction(()=>take().rows.some(x=>x[0].startsWith('station-major')));
 out.unoccupied=await sample();
 assert.equal(labels(out.unoccupied,id).size,2);
 // A permanent source-wide ID denylist would erase the name in this
 // controlled case: remove only the curated symbol, leaving both sources.
 await p.evaluate(()=>m.setLayoutProperty('station-major-3-names','visibility','none'));
 await p.waitForFunction(id=>take().rows.some(x=>x[1]===id&&x[0].includes('stationLow'))&&!take().rows.some(x=>x[0].startsWith('station-major')),id);
 out.curatedHidden=await sample();
 assert.equal(labels(out.curatedHidden,id).size,1);
 assert.deepEqual(out.curatedHidden.dots,out.panned.dots);
 assert.equal(labels(out.curatedHidden,other).size,1);
 await p.evaluate(()=>m.setLayoutProperty('station-major-3-names','visibility','visible'));
 await p.waitForFunction(()=>take().rows.some(x=>x[0].startsWith('station-major')));
 out.restored=await sample();
 assert.equal(labels(out.restored,id).size,2);
 await p.evaluate(()=>m.jumpTo({zoom:7.1}));
 await p.waitForFunction(id=>take().rows.some(x=>x[1]===id&&x[0].includes('stationMed')),id);
 out.handoff=await sample();
 assert.equal(labels(out.handoff,id).size,1);
 assert.ok(!out.handoff.rows.some(x=>x[0].startsWith('station-major')));
 assert.deepEqual(errs,[]);
 console.log(JSON.stringify({...out,tiles:requested.length,stationWire:requested.filter(x=>x.layer==='standard_railway_text_stations')},null,2));
}finally{admit();await b.close();await new Promise(r=>server.close(r));}
