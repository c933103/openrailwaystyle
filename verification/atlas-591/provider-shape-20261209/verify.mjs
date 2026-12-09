import assert from 'node:assert/strict';
import {stationPlacementPrototype} from './prototype.mjs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {launchBrowser} from '../../../scripts/browser.mjs';
import {rendererFixture} from '../../../scripts/browser-renderer-fixture.mjs';
import {readPackagedMapLibreAssets} from '../../../scripts/packaged-maplibre-fixture.mjs';
import {flatCamera} from '../../../styles/flat-camera.mjs';
import {curatedStationLabelExpression} from '../../../styles/map-model.mjs';
import {localizeTile,readTile} from '../../../styles/tile-labels.mjs';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';

const server=createServer((req,res)=>{
 if(req.url!=='/'){res.writeHead(404).end();return;}
 res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><div id="map" style="position:absolute;inset:0"></div>');
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/',assets=await rendererFixture(base);
const lib=new URL((await readPackagedMapLibreAssets()).script,base).href;
const viewportCopy=process.argv.includes('--viewport-copy');
const wraps=process.argv.includes('--world-wrap');
const refresh=process.argv.includes('--held-refresh');
const atomic=process.argv.includes('--atomic-prototype');
const prototype=process.argv.includes('--prototype')||atomic;
const nativeFade=process.argv.includes('--native-fade');
const canonical=process.argv.includes('--canonical');
const expectDuplicate=process.argv.includes('--expect-duplicate');
const pixels=process.argv.includes('--pixels');
const explicit=process.argv.includes('--explicit');
const conflict=process.argv.includes('--conflict');
const alias=process.argv.includes('--alias');
const style=JSON.parse(await readFile('styles/world.style.json','utf8'));
const secondViewport=process.argv.includes('--second-viewport');
const centre=wraps?[179.85,47.9]:secondViewport?[139.77,35.68]:[106.91,47.9],z=secondViewport?6.05:6.7,width=930,height=650;
const cam=flatCamera({center:centre,zoom:z,width,height});
const exact=[566997277,'node'],other=[566997277,'way'],sameName=[566997278,'node'];
const props=([id,type])=>({id:type+'-'+id+'-train-station',osm_id:String(id),osm_type:type,
    feature:'station',station:'train',state:'present',station_size:'normal',name:'Ulaanbaatar',atlas_name:'Ulaanbaatar',atlas_language:'en'});
const wrappedCoordinate=xy=>{
 const [lng,lat]=cam.unproject(xy);
 return [wraps?((lng+180)%360+360)%360-180:lng,lat];
};
const point=(id,xy,p=props(id))=>({type:'Feature',geometry:{type:'Point',coordinates:wrappedCoordinate(xy)},properties:p});
const fc=features=>({type:'FeatureCollection',features});
const providerPrimary=alias?[566997279,'node']:exact;
const curated=point(exact,[275,215],{...props(exact),id:'node-'+exact[0],tier:3,rank:1,osm_ids:'node-'+exact[0]+(alias?';node-'+providerPrimary[0]:'')});
const unnamed={...curated,properties:{...curated.properties,name:'',atlas_name:''}};
function providerProps(id,primary=false){
 const p=props(id);
 delete p.atlas_language; delete p.atlas_name;
 if(!explicit){delete p.osm_id;delete p.osm_type;}
 if(primary&&conflict){p.osm_type='way';p.osm_id=String(id[0]);}
 return p;
}
const provider=fc([point(providerPrimary,[624,210],providerProps(providerPrimary,true)),point(other,[646,440],providerProps(other)),point(sameName,[240,441],providerProps(sameName))]);
const tiles=geojsonvt(provider,{maxZoom:8,indexMaxZoom:8,indexMaxPoints:0,extent:4096,buffer:64});
const world=point(exact,[430,332],{...props(exact),station:'train'});
const offscreen={...curated,geometry:{type:'Point',coordinates:wrappedCoordinate([-71,215])}};
const otherAtProvider=point([566997280,'node'],[624,210],{...props([566997280,'node']),name:'Separate stop'});

const shapes=[],tileKeys=new Set();
let resumeRefresh,refreshStarts=0,refreshCompletes=0;
const heldRefresh=new Promise(resolve=>{resumeRefresh=resolve;});
const engine=process.argv.find(v=>v.startsWith('--engine='))?.slice(9)||'chromium';
assert.ok(['chromium','webkit'].includes(engine));
const errors=[];
let browser;
try {
 const executablePath=engine==='chromium'&&process.env.CHROMIUM_EXECUTABLE;
 browser=await launchBrowser({engine,...(executablePath?{executablePath,args:['--no-zygote','--single-process','--in-process-gpu']}: {})});
 const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1});
 let workerBlobs=0;
 if(engine==='webkit')await context.addInitScript(()=>{
  const create=URL.createObjectURL.bind(URL),objects=new Map();
  window.fixtureRendererBlobs=objects;
  URL.createObjectURL=function(value){
   const url=create(value);
   if(value instanceof Blob&&value.size>0&&value.size<=2*1024*1024)objects.set(url,value);
   return url;
  };
 });
 const page=await context.newPage();page.on('pageerror',error=>errors.push(String(error)));
 if(engine==='webkit')await context.route(url=>url.protocol==='blob:'&&url.origin===new URL(base).origin,async route=>{
  const body=await page.evaluate(url=>window.fixtureRendererBlobs?.get(url)?.text()??null,route.request().url());
  if(typeof body!=='string'||!body.startsWith('var sharedModule = {}; ('))return route.abort('blockedbyclient');
  workerBlobs++;
  return route.fulfill({body,contentType:'text/javascript'});
 });
 await page.route(lib,r=>{const a=assets.get(lib);return r.fulfill(prototype?{...a,body:stationPlacementPrototype(a.body.toString('utf8'),'270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038',{atomic,canonical,viewportCopy,nearest:process.argv.includes('--nearest-world')})}:a);});
 const glyphs=await readFile('tests/fixtures/browser-glyphs/0-255.pbf');
 await page.route('https://glyph-fixture.invalid/**',r=>r.fulfill({contentType:'application/x-protobuf',body:glyphs}));
 await page.route('https://station-fixture.invalid/**',async r=>{
  const revision=new URL(r.request().url()).searchParams.get('revision');
  if(revision==='2'){refreshStarts++;await heldRefresh;refreshCompletes++;}
  const [z,x,y]=new URL(r.request().url()).pathname.slice(1).split('/').map(Number);
  tileKeys.add([z,x,y].join('/'));
  const tile=tiles.getTile(z,x,y);
  const layer='standard_railway_text_stations_low';
  const withRevision=revision==='2'&&tile?{...tile,features:tile.features.map(f=>({...f,tags:{...f.tags,fixture_revision:'2'}}))}:tile;
  const bytes=withRevision?.features.length?vtpbf.fromGeojsonVt({[layer]:withRevision}):new Uint8Array();
  const data=localizeTile(bytes,'en',{z,x,y});
  if(bytes.length)Object.values(readTile(data).layers).forEach(l=>{
   for(let n=0;n<l.length;n++){
    const p=l.feature(n).properties;
    if(p.id===providerProps(providerPrimary).id)shapes.push({id:p.id,typedFields:[p.osm_type??null,p.osm_id??null],language:p.atlas_language});
   }
  });
  return r.fulfill({contentType:'application/x-protobuf',body:Buffer.from(data)});
 });
 const layers=style.layers.filter(l=>['station-stationLow-normal-names','station-major-3-names'].includes(l.id))
   .map(l=>({...l,layout:{...l.layout,visibility:'visible',...(l.source==='stationMajor'?{'text-field':curatedStationLabelExpression('en')}:{})},
    ...(pixels?{paint:{...l.paint,'text-color':l.source==='stationMajor'?'#ff00ff':'#007fff','text-halo-width':0}}:{})}));
 assert.equal(layers.length,2);
 await page.goto(base);
 await page.addScriptTag({url:lib});
 await page.evaluate(({centre,z,curated,world,layers,unnamed,offscreen,otherAtProvider,nativeFade})=>{
  window.testMap=new maplibregl.Map({container:'map',center:centre,zoom:z,fadeDuration:nativeFade?600:0,attributionControl:false,
   canvasContextAttributes:{preserveDrawingBuffer:true},
   style:{version:8,glyphs:'https://glyph-fixture.invalid/{fontstack}/{range}.pbf',sources:{
     stationMajor:{type:'geojson',data:{type:'FeatureCollection',features:[unnamed]}},
     stationLow:{type:'vector',tiles:['https://station-fixture.invalid/{z}/{x}/{y}'],minzoom:4,maxzoom:8},
     stationWorld:{type:'geojson',data:{type:'FeatureCollection',features:[world]}},
     witness:{type:'geojson',data:{type:'FeatureCollection',features:[otherAtProvider]}},
   },layers:[{id:'background',type:'background',paint:{'background-color':'#fff'}},
      {id:'station-world-dots',type:'circle',source:'stationWorld',paint:{'circle-radius':2,'circle-color':'#123e52'}},
      {id:'independent-collision-witness',type:'symbol',source:'witness',layout:{
        'text-font':['Noto Sans Bold'],'text-size':14,'text-field':['get','name'],'text-anchor':'top','text-radial-offset':0.7,'text-padding':7,
      }},...layers]}});
  window.curated=curated;window.unnamed=unnamed;window.offscreen=offscreen;
  window.stale={...curated,properties:{...curated.properties,atlas_language:'ja'}};
  const blocker={...curated,properties:{...curated.properties,id:'node-98989898',osm_id:'98989898',osm_ids:'node-98989898',rank:0,atlas_name:'An independent collision blocker'}};
  window.collision=[blocker,curated];
  window.labelWitness=()=>{
   const rows=testMap.queryRenderedFeatures().filter(f=>f.layer.type==='symbol').map(f=>{
    const id=/^(node|way|relation)-([1-9][0-9]*)(?:-|$)/.exec(String(f.properties.id));
    return [f.source,id?.[1]??f.properties.osm_type,id?.[2]??f.properties.osm_id];
   });
   return [...new Map(rows.map(a=>[a.join('/'),a])).values()].sort();
  };
 },{centre,z,curated,world,layers,unnamed,offscreen,otherAtProvider,nativeFade});
 const settle=()=>page.waitForFunction(()=>testMap.loaded()&&
    labelWitness().some(([s,t,id])=>s==='stationLow'&&t==='node'&&id==='566997278'),null,{timeout:10000});
 await settle();
 if(nativeFade)await page.waitForTimeout(700);
 const ink=async()=>pixels?await page.evaluate(()=>new Promise(resolve=>{
  testMap.once('render',()=>{
   const canvas=testMap.getCanvas(),gl=canvas.getContext('webgl2')||canvas.getContext('webgl');
   const count=(x,red,blue)=>{
    const w=240,h=153,bytes=new Uint8Array(w*h*4);let sum=0;
    gl.readPixels(x,canvas.height-310,w,h,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
    for(let i=0;i<bytes.length;i+=4)
     if((red?bytes[i]>195:bytes[i]<95)&&bytes[i+2]>195&&
      (blue?bytes[i+1]>75&&bytes[i+1]<180:bytes[i+1]<95))sum++;
    return sum;
   };
   resolve({provider:count(510,false,true),curated:count(155,true,false)});
  });
  testMap.triggerRepaint();
 })):null;
 const a=await page.evaluate(()=>labelWitness()),pendingInk=await ink();
 if(pixels)assert.ok(pendingInk.provider>12&&pendingInk.curated===0,JSON.stringify(pendingInk));
 assert.ok(shapes.some(x=>x.language==='en'&&(explicit||conflict||x.typedFields.every(v=>v===null))));
 const primary=String(providerPrimary[0]);
 const samePhysical=(t,id)=>t==='node'&&(id==='566997277'||id===primary);
 assert.equal(a.filter(([s,t,id])=>samePhysical(t,id)).length,1);
 async function change(data){await page.evaluate(name=>testMap.getSource('stationMajor').setData({type:'FeatureCollection',features:Array.isArray(window[name])?window[name]:[window[name]]}),data);await settle();if(nativeFade&&refresh)await page.waitForTimeout(700);}
 await change('curated');
 await page.waitForFunction(()=>labelWitness().some(([s])=>s==='stationMajor'),null,{timeout:10000});
 if(nativeFade&&prototype&&!refresh){
  await page.waitForFunction(()=>testMap.style.placement?.atlasSupersededStationLabels?.size>0);
  const probe=(ids)=>page.evaluate(ids=>{
   const p=testMap.style.placement;
   const values=id=>({placed:p.placements[id]?.text??null,opacity:p.opacities[id]?.text.opacity??null});
   return [values(ids[0]),values(ids[1])];
  },ids);
  const owners=await page.evaluate(()=>[...testMap.style.placement.atlasStationHandoffs.values()][0]);
  assert.equal(owners.length,2);
  const [forwardProvider,forwardCurated]=await probe(owners),forwardInk=await ink();
  await page.evaluate(()=>testMap.getSource('stationMajor').setData({type:'FeatureCollection',features:[window.unnamed]}));
  await page.waitForFunction(()=>!testMap.style.placement?.atlasStationHandoffs?.size&&(testMap.style.placement?.atlasVisibleProviderStationLabels?.size>0||testMap.style.placement?.atlasProvidersByIdentity?.size>0));
  const [reverseProvider,reverseCurated]=await probe(owners),reverseInk=await ink();
  const preventsPreviousTextFade=forwardProvider.opacity===0&&reverseProvider.opacity===1&&!reverseCurated.opacity;
  console.log(JSON.stringify({nativeFadeMs:600,forwardProvider,forwardCurated,reverseProvider,reverseCurated,preventsPreviousTextFade,shapes,explicit,canonical,alias,engine,workerBlobs,pendingInk,forwardInk,reverseInk}));
  if(atomic){
   assert.ok(preventsPreviousTextFade,'draw ownership must transfer in both directions without double fading');
   assert.equal(forwardCurated.opacity,1);
   if(pixels){
    assert.ok(forwardInk.curated>12&&forwardInk.provider===0,JSON.stringify(forwardInk));
    assert.ok(reverseInk.provider>12&&reverseInk.curated===0,JSON.stringify(reverseInk));
   }
  }
 } else {
 const b=await page.evaluate(()=>labelWitness()),hydratedInk=await ink();
 let afterReturn=null;
 let refreshEvidence=null,wrapEvidence=null;
 if(wraps){
  assert.ok(curated.geometry.coordinates[0]>0&&provider.features[0].geometry.coordinates[0]<0,'fixture places the two matching named sources on opposite canonical sides of the seam');
  const bothSides=()=>[...tileKeys].some(k=>k.split('/')[1]==='0')&&[...tileKeys].some(k=>{const [z,x]=k.split('/').map(Number);return x===2**z-1;});
  assert.ok(bothSides(),'native renderer must actually request canonical tiles on both sides of the seam');
  const seamSamples=[];
  async function sample(lng,zoom){
   await page.evaluate(({lng,lat,zoom})=>testMap.jumpTo({center:[lng,lat],zoom}),{lng,lat:centre[1],zoom});
   await settle();
   const positions=await page.evaluate(()=>({lng:testMap.getCenter().lng,zoom:testMap.getZoom(),rows:labelWitness(),dot:testMap.queryRenderedFeatures({layers:['station-world-dots']}).length}));
   assert.ok(positions.dot>0);
   assert.deepEqual(positions.rows,b);
   seamSamples.push({requested:[lng,zoom],...positions});
  }
  await sample(180.15,z+0.13);
  await sample(-179.85,z+0.13);
  await sample(centre[0],z);
  const returned=await ink();
  assert.deepEqual(returned,hydratedInk);
  wrapEvidence={canonicalSourceLongitudes:[curated.geometry.coordinates[0],provider.features[0].geometry.coordinates[0]],tileKeys:[...tileKeys].sort(),seamSamples,returned};
 }
 if(refresh){
  await page.evaluate(()=>testMap.getSource('stationLow').setTiles(['https://station-fixture.invalid/{z}/{x}/{y}?revision=2']));
  const startsDeadline=Date.now()+8000;
  while(refreshStarts===0&&Date.now()<startsDeadline)await new Promise(resolve=>setTimeout(resolve,20));
  assert.ok(refreshStarts>0,'the renderer must request the replacement vector tile, not reuse its existing tile');
  assert.equal(refreshCompletes,0);
  const during=await ink();
  let pendingFallback=null,pendingRestored=null;
  try{
   assert.ok(during.curated>12&&(expectDuplicate?during.provider>12:during.provider===0),JSON.stringify(during));
   await page.evaluate(()=>testMap.getSource('stationMajor').setData({type:'FeatureCollection',features:[window.unnamed]}));
   await page.waitForFunction(id=>labelWitness().some(([s,t,i])=>s==='stationLow'&&t==='node'&&i===id)&&!labelWitness().some(([s])=>s==='stationMajor'),primary,{timeout:5000});
   if(nativeFade)await page.waitForTimeout(700);
   pendingFallback=await ink();
   assert.ok(pendingFallback.provider>12&&pendingFallback.curated===0,JSON.stringify(pendingFallback));
   await page.evaluate(()=>testMap.getSource('stationMajor').setData({type:'FeatureCollection',features:[window.curated]}));
   await page.waitForFunction(()=>labelWitness().some(([s])=>s==='stationMajor'),null,{timeout:5000});
   if(nativeFade)await page.waitForTimeout(700);
   pendingRestored=await ink();
   assert.ok(pendingRestored.curated>12&&(expectDuplicate?pendingRestored.provider>12:pendingRestored.provider===0),JSON.stringify(pendingRestored));
   assert.equal(refreshCompletes,0);
  }finally{resumeRefresh();}
  await settle();
  const replacementFeatures=await page.evaluate(()=>testMap.querySourceFeatures('stationLow',{sourceLayer:'standard_railway_text_stations_low'}).filter(f=>f.properties.fixture_revision==='2').length);
  assert.ok(replacementFeatures>0,'distinct replacement PBF was decoded by the renderer');
  const after=await ink(), refreshed=await page.evaluate(()=>labelWitness());
  assert.ok(refreshCompletes>0);
  assert.ok(after.curated>12&&(expectDuplicate?after.provider>12:after.provider===0),JSON.stringify(after));
  assert.equal(refreshed.filter(([,t,id])=>samePhysical(t,id)).length,expectDuplicate?2:1);
  assert.ok(refreshed.some(([,t,id])=>t==='way'&&id==='566997277'));
  assert.ok(refreshed.some(([,t,id])=>t==='node'&&id==='566997278'));
  await change('unnamed');
  await page.waitForFunction(id=>labelWitness().some(([s,t,i])=>s==='stationLow'&&t==='node'&&i===id),primary);
  if(nativeFade)await page.waitForTimeout(700);
  const restored=await ink();
  assert.ok(restored.provider>12&&restored.curated===0,JSON.stringify(restored));
  await change('curated');
  refreshEvidence={refreshStarts,refreshCompletes,replacementFeatures,during,pendingFallback,pendingRestored,after,restored,refreshed};
 }
 if(secondViewport){
  // Cross the actual normal-provider label threshold before returning.
  await page.evaluate(()=>{const c=testMap.getCenter();testMap.jumpTo({center:[c.lng+0.45,c.lat+0.12],zoom:5.75});});
  await page.waitForFunction(()=>testMap.loaded()&&!labelWitness().some(([source])=>source==='stationLow'),null,{timeout:10000});
  await page.evaluate(({centre,z})=>testMap.jumpTo({center:centre,zoom:z}),{centre,z});
  await settle();
  afterReturn={rows:await page.evaluate(()=>labelWitness()),ink:await ink()};
  assert.deepEqual(afterReturn.rows,b);
  assert.deepEqual(afterReturn.ink,hydratedInk);
 }
 const witnessPosition=async()=>await page.evaluate(()=>testMap.queryRenderedFeatures({layers:['independent-collision-witness']}).length);
 const hydratedWitness=await witnessPosition();
 await change('offscreen');
 const offscreenWitness=await witnessPosition();
 assert.ok((await page.evaluate(()=>labelWitness())).some(([s,t,id])=>s==='stationLow'&&samePhysical(t,id)));
 const counts=async()=>(await page.evaluate(()=>labelWitness())).filter(([,t,id])=>samePhysical(t,id));
 await change('stale');
 await page.waitForFunction(id=>labelWitness().some(([s,t,i])=>s==='stationLow'&&t==='node'&&i===id),primary);
 const stale=await counts();
 await page.evaluate(()=>testMap.setLayoutProperty('station-major-3-names','text-variable-anchor',['top']));
 await change('collision');
 await page.waitForFunction(()=>labelWitness().some(([s,t,id])=>s==='stationMajor'&&t==='node'&&id==='98989898'));
 const blocked=await counts();
 assert.deepEqual(blocked,[['stationLow','node',primary]]);
 const circles=await page.evaluate(()=>testMap.queryRenderedFeatures({layers:['station-world-dots']}).length);
 assert.ok(circles>0);
 await change('unnamed');
 await page.waitForFunction(()=>!labelWitness().some(([s])=>s==='stationMajor'),null,{timeout:10000});
 const c=await page.evaluate(()=>labelWitness());
 assert.deepEqual(a,c);
 assert.ok(b.some(([s,t,id])=>t==='way'&&id==='566997277'));
 assert.ok(b.some(([s,t,id])=>t==='node'&&id==='566997278'));
 // Check the tempting static-suppression control separately: no usable
 // curated text is present. Hiding the provider's alias then loses both
 // labels, although the independent station point remains visible.
 await page.evaluate(primary=>{
  const id='station-stationLow-normal-names',f=testMap.getFilter(id);
  testMap.setFilter(id,['all',f,['!=',['get','id'],'node-'+primary+'-train-station']]);
 },primary);
 await settle();
 await page.waitForFunction(id=>!labelWitness().some(([,t,i])=>t==='node'&&i===id),primary,{timeout:10000});
 const staticSuppression=await page.evaluate(()=>({names:labelWitness(),independentPoint:testMap.queryRenderedFeatures({layers:['station-world-dots']}).length}));
 assert.ok(staticSuppression.independentPoint>0);
 console.log(JSON.stringify({prerequisite:'only packaged MapLibre plus exact production style filters, not full app',canonical,explicit,conflict,alias,engine,workerBlobs,shapes,zoom:z,pendingInk,hydratedInk,afterReturn,refreshEvidence,wrapEvidence,pending:a,hydrated:b,rollback:c,
  worldMarkerRendered:circles,stale,blocked,hydratedWitness,offscreenWitness,staticSuppression}));
 if(!process.argv.includes('--evidence')){
  assert.equal(b.filter(([s,t,id])=>samePhysical(t,id)).length,conflict||expectDuplicate?2:1,
    'one accepted label per typed physical station; two source instances are not two stations');
  assert.equal(hydratedWitness>0,!conflict&&!expectDuplicate,'conflicting typed identity must not erase provider text');
  assert.equal(offscreenWitness,0,'offscreen curated text must not release the provider position');
  if(pixels)assert.ok(hydratedInk.curated>12&&((conflict||expectDuplicate)?hydratedInk.provider>12:hydratedInk.provider===0),JSON.stringify(hydratedInk));
 }
 }
 assert.deepEqual(errors,[],'browser must paint without page errors');
 if(engine==='webkit')assert.ok(workerBlobs>0,'WebKit isolated worker bytes were exercised');
} finally {resumeRefresh();try{await browser?.close();}finally{await new Promise(resolve=>server.close(resolve));}}
