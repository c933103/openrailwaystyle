import assert from 'node:assert/strict';
import {stationPlacementPrototype} from './prototype.mjs';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from '../../../scripts/browser.mjs';
import {rendererFixture} from '../../../scripts/browser-renderer-fixture.mjs';
import {readPackagedMapLibreAssets} from '../../../scripts/packaged-maplibre-fixture.mjs';
import {flatCamera} from '../../../styles/flat-camera.mjs';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';

const base='http://127.0.0.1:4173/',assets=await rendererFixture(base);
const lib=new URL((await readPackagedMapLibreAssets()).script,base).href;
const atomic=process.argv.includes('--atomic-prototype');
const prototype=process.argv.includes('--prototype')||atomic;
const nativeFade=process.argv.includes('--native-fade');
const style=JSON.parse(await readFile('styles/world.style.json','utf8'));
const centre=[106.91,47.9],z=6.7,width=930,height=650;
const cam=flatCamera({center:centre,zoom:z,width,height});
const exact=[566997277,'node'],other=[566997277,'way'],sameName=[566997278,'node'];
const props=([id,type])=>({id:type+'-'+id+'-train-station',osm_id:String(id),osm_type:type,
    feature:'station',station:'train',state:'present',station_size:'normal',name:'Ulaanbaatar',atlas_name:'Ulaanbaatar',atlas_language:'en'});
const point=(id,xy,p=props(id))=>({type:'Feature',geometry:{type:'Point',coordinates:cam.unproject(xy)},properties:p});
const fc=features=>({type:'FeatureCollection',features});
const curated=point(exact,[275,215],{...props(exact),id:'node-'+exact[0],tier:3,rank:1,osm_ids:'node-'+exact[0]});
const unnamed={...curated,properties:{...curated.properties,name:'',atlas_name:''}};
const provider=fc([point(exact,[624,210]),point(other,[646,440]),point(sameName,[240,441])]);
const tiles=geojsonvt(provider,{maxZoom:8,indexMaxZoom:8,indexMaxPoints:0,extent:4096,buffer:64});
const world=point(exact,[430,332],{...props(exact),station:'train'});
const offscreen={...curated,geometry:{type:'Point',coordinates:cam.unproject([-71,215])}};
const otherAtProvider=point([566997280,'node'],[624,210],{...props([566997280,'node']),name:'Separate stop'});

const browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-zygote','--single-process','--in-process-gpu']});
try {
 const page=await browser.newPage({viewport:{width,height}}); page.on('pageerror',error=>console.error(error));
 await page.route(lib,r=>{const a=assets.get(lib);return r.fulfill(prototype?{...a,body:stationPlacementPrototype(a.body.toString('utf8'),'270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038',{atomic})}:a);});
 const glyphs=await readFile('tests/fixtures/browser-glyphs/0-255.pbf');
 await page.route('https://glyph-fixture.invalid/**',r=>r.fulfill({contentType:'application/x-protobuf',body:glyphs}));
 await page.route('https://station-fixture.invalid/**',r=>{
  const [z,x,y]=new URL(r.request().url()).pathname.slice(1).split('/').map(Number);
  const tile=tiles.getTile(z,x,y);
  return r.fulfill({contentType:'application/x-protobuf',body:tile?.features.length
    ?Buffer.from(vtpbf.fromGeojsonVt({standard_railway_text_stations_low:tile})):Buffer.alloc(0)});
 });
 const layers=style.layers.filter(l=>['station-stationLow-normal-names','station-major-3-names'].includes(l.id))
   .map(l=>({...l,layout:{...l.layout,visibility:'visible'}}));
 assert.equal(layers.length,2);
 await page.setContent('<div id="map" style="position:absolute;inset:0"></div>');
 await page.addScriptTag({url:lib});
 await page.evaluate(({centre,z,curated,world,layers,unnamed,offscreen,otherAtProvider,nativeFade})=>{
  window.testMap=new maplibregl.Map({container:'map',center:centre,zoom:z,fadeDuration:nativeFade?600:0,attributionControl:false,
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
   const rows=testMap.queryRenderedFeatures().filter(f=>f.layer.type==='symbol').map(f=>[f.source,f.properties.osm_type,f.properties.osm_id]);
   return [...new Map(rows.map(a=>[a.join('/'),a])).values()].sort();
  };
 },{centre,z,curated,world,layers,unnamed,offscreen,otherAtProvider,nativeFade});
 const settle=()=>page.waitForFunction(()=>testMap.loaded()&&
    labelWitness().some(([s,t,id])=>s==='stationLow'&&t==='node'&&id==='566997278'),null,{timeout:10000});
 await settle();
 if(nativeFade)await page.waitForTimeout(700);
 const a=await page.evaluate(()=>labelWitness());
 assert.equal(a.filter(([s,t,id])=>t==='node'&&id==='566997277').length,1);
 async function change(data){await page.evaluate(name=>testMap.getSource('stationMajor').setData({type:'FeatureCollection',features:Array.isArray(window[name])?window[name]:[window[name]]}),data);await settle();}
 await change('curated');
 await page.waitForFunction(()=>labelWitness().some(([s])=>s==='stationMajor'),null,{timeout:10000});
 if(nativeFade&&prototype){
  await page.waitForFunction(()=>testMap.style.placement?.atlasSupersededStationLabels?.size>0);
  const probe=(ids)=>page.evaluate(ids=>{
   const p=testMap.style.placement;
   const values=id=>({placed:p.placements[id]?.text??null,opacity:p.opacities[id]?.text.opacity??null});
   return [values(ids[0]),values(ids[1])];
  },ids);
  const owners=await page.evaluate(()=>[...testMap.style.placement.atlasStationHandoffs.values()][0]);
  assert.equal(owners.length,2);
  const [forwardProvider,forwardCurated]=await probe(owners);
  await page.evaluate(()=>testMap.getSource('stationMajor').setData({type:'FeatureCollection',features:[window.unnamed]}));
  await page.waitForFunction(()=>!testMap.style.placement?.atlasStationHandoffs?.size&&testMap.style.placement?.atlasVisibleProviderStationLabels?.size>0);
  const [reverseProvider,reverseCurated]=await probe(owners);
  const preventsPreviousTextFade=forwardProvider.opacity===0&&reverseProvider.opacity===1&&!reverseCurated.opacity;
  console.log(JSON.stringify({nativeFadeMs:600,forwardProvider,forwardCurated,reverseProvider,reverseCurated,preventsPreviousTextFade}));
  if(atomic){
   assert.ok(preventsPreviousTextFade,'draw ownership must transfer in both directions without double fading');
   assert.equal(forwardCurated.opacity,1);
  }
 } else {
 const b=await page.evaluate(()=>labelWitness());
 const witnessPosition=async()=>await page.evaluate(()=>testMap.queryRenderedFeatures({layers:['independent-collision-witness']}).length);
 const hydratedWitness=await witnessPosition();
 await change('offscreen');
 const offscreenWitness=await witnessPosition();
 assert.ok((await page.evaluate(()=>labelWitness())).some(([s,t,id])=>s==='stationLow'&&t==='node'&&id==='566997277'));
 const counts=async()=>await page.evaluate(()=>labelWitness().filter(([,t,id])=>t==='node'&&id==='566997277'));
 await change('stale');
 await page.waitForFunction(()=>labelWitness().some(([s,t,id])=>s==='stationLow'&&t==='node'&&id==='566997277'));
 const stale=await counts();
 await page.evaluate(()=>testMap.setLayoutProperty('station-major-3-names','text-variable-anchor',['top']));
 await change('collision');
 await page.waitForFunction(()=>labelWitness().some(([s,t,id])=>s==='stationMajor'&&t==='node'&&id==='98989898'));
 const blocked=await counts();
 assert.deepEqual(blocked,[['stationLow','node','566997277']]);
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
 await page.evaluate(()=>{
  const id='station-stationLow-normal-names',f=testMap.getFilter(id);
  testMap.setFilter(id,['all',f,['!=',['get','id'],'node-566997277-train-station']]);
 });
 await settle();
 await page.waitForFunction(()=>!labelWitness().some(([,t,id])=>t==='node'&&id==='566997277'),null,{timeout:10000});
 const staticSuppression=await page.evaluate(()=>({names:labelWitness(),independentPoint:testMap.queryRenderedFeatures({layers:['station-world-dots']}).length}));
 assert.ok(staticSuppression.independentPoint>0);
 console.log(JSON.stringify({prerequisite:'only packaged MapLibre plus exact production style filters, not full app',pending:a,hydrated:b,rollback:c,
  worldMarkerRendered:circles,stale,blocked,hydratedWitness,offscreenWitness,staticSuppression}));
 if(!process.argv.includes('--evidence')){
  assert.equal(b.filter(([s,t,id])=>t==='node'&&id==='566997277').length,1,
    'one accepted label per typed physical station; two source instances are not two stations');
  assert.ok(hydratedWitness>0,'the rejected duplicate must leave its collision space available');
  assert.equal(offscreenWitness,0,'offscreen curated text must not release the provider position');
 }
 }
} finally {await browser.close();}
