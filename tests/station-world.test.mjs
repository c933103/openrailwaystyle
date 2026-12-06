import test from 'node:test';
import assert from 'node:assert/strict';
import encode from 'vt-pbf';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {readFile} from 'node:fs/promises';
import {createExpression} from '@maplibre/maplibre-gl-style-spec';
import {compileFlatFrame} from '../styles/flat-frame.mjs';
import {MODES,stationMarkerDiameter} from '../styles/map-model.mjs';
import {encodeBundle} from '../styles/tile-bundles.mjs';
import {
  WORLD_STATION_SOURCE,WORLD_STATION_DOTS,WORLD_STATION_PROTOCOL,
  WORLD_STATION_SUPERSEDED_DOTS,worldStationLayer,
  validWorldStationSnapshot,prepareWorldStationOverlay,installWorldStationLifecycle,
  createStationViewPaint,
} from '../styles/station-world.mjs';

const root=new URL('https://atlas.example.invalid/data/station-points/');
const manifest={complete:true,schema:1,license:'ODbL-1.0',minzoom:3,maxzoom:7,
  stations:50000,tiles:10,bundles:1,polar:0,pendingRegions:0,completedRegions:32};
const index={zoom:3,bundles:['4/4']};
const geo={type:'FeatureCollection',features:[
  {type:'Feature',id:42,properties:{id:'node-42',osm_id:'42',osm_type:'node',
    name:'Unlabelled node',feature:'station',state:'present',station:'train'},
    geometry:{type:'Point',coordinates:[0,0]}},
]};
const bytes=encode.fromGeojsonVt({atlas_station_points:{
  features:[{type:1,id:42,geometry:[[2048,2048]],
    tags:{...geo.features[0].properties}}]}},{version:2});
const bundle=encodeBundle(new Map([['3/4/4',bytes]]));
function fixtureFetcher({completed=true,badIndex=false,failBundle=false,seen=[]}={}){
 const m=completed?manifest:{...manifest,complete:false,pendingRegions:20,completedRegions:12};
 return async url=>{
   const path=new URL(url).pathname;
   seen.push(path);
   if(path.endsWith('/manifest.json'))return new Response(JSON.stringify(m),{status:200});
   if(path.endsWith('/index.json'))return new Response(JSON.stringify(badIndex?{zoom:3,bundles:['4/4','bad']}:index),{status:200});
   if(path.endsWith('/3/4/4.bundle.gz')&&!failBundle)return new Response(bundle,{status:200});
   return new Response('Not found',{status:404});
 };
}
function fakeMap(){
 const calls=[],objects=new Map(),layers=new Map([
  ['place_label_city',{id:'place_label_city',type:'symbol'}],
  ['infrastructure-crossing-overview',{id:'infrastructure-crossing-overview',type:'circle'}],
 ]);
 return {calls,objects,layers,
  getSource:id=>objects.get(id),getLayer:id=>layers.get(id),
  addSource(id,src){calls.push(['source',id]);objects.set(id,src);},
  addLayer(layer,before){calls.push(['layer',layer.id,before]);layers.set(layer.id,layer);},
 };
}
test('the independent worldwide station layer is a pure marker with no name placement dependency',()=>{
 const layer=worldStationLayer();
 assert.equal(layer.id,WORLD_STATION_DOTS);
 assert.equal(layer.type,'circle');
 assert.equal(layer.source,WORLD_STATION_SOURCE);
 assert.equal(layer['source-layer'],'atlas_station_points');
 assert.deepEqual([layer.minzoom,layer.maxzoom],[3,12]);
 assert.equal(layer.layout.visibility,'none','do not show the layer before settings resolve');
 assert.ok(layer.metadata['atlas:settings'].includes('stations'));
 assert.equal(layer.metadata['atlas:localize'],false);
 assert.equal(WORLD_STATION_SUPERSEDED_DOTS.includes('station-stations-dots'),false,
   'detailed station dots at z12+ must remain');
 assert.ok(WORLD_STATION_SUPERSEDED_DOTS.includes('station-provider-dots'));
});

test('all-view station paint survives serialized reloads without restoring oversized dots',()=>{
 const paintForView=createStationViewPaint();
 for(const layer of [worldStationLayer(),{id:'station-former-dots',type:'circle',
   paint:{'circle-color':'#fffef8','circle-stroke-color':'#8a8076',
    'circle-radius':3,'circle-stroke-width':1.5}}]){
  const original=structuredClone(layer),ordinary=paintForView(layer,'infrastructure',7.8);
  const service=paintForView(layer,'service',7.8);
  assert.equal(service['circle-opacity'],0,'a station must not fill over thematic colours');
  assert.equal(service['circle-stroke-opacity'],layer.id==='station-former-dots'?.55:.88);
  assert.equal(service['circle-stroke-color'],ordinary['circle-stroke-color']);
  Object.assign(layer.paint,service);
  const serialized=JSON.parse(JSON.stringify(layer));
  assert.deepEqual(paintForView(serialized,'infrastructure',7.8),ordinary,
   'serialized Service paint must not leak its different line width to another view');
  assert.deepEqual(paintForView(serialized,'service',7.8),service);
  assert.deepEqual(original.filter,layer.filter,'paint never selects or removes locations');
  service['circle-radius']=99;
  assert.notEqual(paintForView(layer,'service',7.8)['circle-radius'],99,'returned paint is isolated');
 }
 assert.equal(paintForView({id:'station-detail-large-names',type:'symbol'},'service'),null);
 assert.equal(paintForView({id:'platform-points',type:'circle'},'service'),null);
});

test('outer station diameter equals the generated standard line width in every view across the handoff',async()=>{
 const style=JSON.parse(await readFile(new URL('../styles/world.style.json',import.meta.url),'utf8'));
 const paintForView=createStationViewPaint();
 for(const mode of MODES)for(const zoom of [0,3,4,6.6,6.999999,7,7.000001,7.8,9.7,11,12,16,20]){
  const id=mode==='service'&&zoom>=7?'service-routes':`${mode}-${zoom<7?'overview':'tracks'}`;
  const compiled=createExpression(style.layers.find(l=>l.id===id).paint['line-width']);
  assert.equal(compiled.result,'success');
  const width=compiled.value.evaluate({zoom},{type:2,properties:{service:''}});
  const paint=paintForView(worldStationLayer(),mode,zoom);
  const outer=2*(paint['circle-radius']+paint['circle-stroke-width']);
  // Four arithmetic operations may round; allow only their IEEE-754 error.
  assert.ok(Math.abs(outer-width)<=4*Number.EPSILON*Math.max(1,width),`${mode} z${zoom}: ${outer} != ${width}`);
  assert.equal(stationMarkerDiameter(mode,zoom),width);
  assert.equal(paint['circle-opacity'],0);
 }
});

test('regional and detailed current markers get a more visible rim in Canvas without enlarging or filling them',()=>{
  const byView=createStationViewPaint();
  for(const [z,id,minStroke] of [[6.7,'station-world-dots',.48],[12.8,'station-stations-dots',.59]]){
    const layer={id,type:'circle',source:'stations','source-layer':'markers',
      paint:{'circle-opacity':0,'circle-stroke-opacity':.55,'circle-stroke-width':.2}};
    const paint=byView(layer,'infrastructure',z);
    assert.ok(paint['circle-stroke-width']>=minStroke);
    assert.ok(paint['circle-radius']>=stationMarkerDiameter('infrastructure',z)*.22-1e-12);
    const frames=[];
    const ctx={globalAlpha:1, save(){}, restore(){}, clearRect(){}, transform(){},
      beginPath(){},moveTo(){},lineTo(){},closePath(){},clip(){},
      arc(){},fill(){assert.fail('station must stay hollow');},
      stroke(){frames.push([this.lineWidth,this.globalAlpha]);}};
    const tile={x:0,y:0,z:0},vector={layer:()=>[{type:1,extent:8,properties:{},paths:[[{x:4,y:4}]]}]};
    compileFlatFrame([layer])(ctx,{zoom:z,width:100,height:100,tileTransform:()=>[100,0,0,100,0,0]},
      new Map([['stations',[{tile,vector}]]]),{stationPaint:(value,zoom)=>byView(value,'infrastructure',zoom)});
    assert.deepEqual(frames,[[paint['circle-stroke-width'],.88]]);
  }
});

test('incomplete, missing and tampered snapshots never install a map source',async()=>{
 assert.equal(validWorldStationSnapshot(manifest,index),true);
 assert.equal(validWorldStationSnapshot({...manifest,complete:false},index),false);
 assert.equal(validWorldStationSnapshot({...manifest,pendingRegions:1},index),false);
 assert.equal(validWorldStationSnapshot({...manifest,polar:2},index),false);
 assert.equal(validWorldStationSnapshot({...manifest,bundles:2},index),false);
 assert.equal(validWorldStationSnapshot(manifest,{zoom:3,bundles:['4/4','4/4']}),false);
 assert.equal(validWorldStationSnapshot(manifest,{zoom:3,bundles:['8/0']}),false);
 assert.equal(validWorldStationSnapshot(manifest,{zoom:4,bundles:['4/4']}),false);
 const seen=[];
 const none=await prepareWorldStationOverlay({root,fetcher:fixtureFetcher({completed:false,seen})});
 assert.equal(none,null);
 assert.deepEqual(seen.map(x=>x.split('/').at(-1)),['manifest.json'],
  'no incomplete snapshot index or tile should be requested');
 const logs=[];
 const bad=await prepareWorldStationOverlay({root,
   fetcher:fixtureFetcher({badIndex:true}),logger:{warn:m=>logs.push(m)}});
 assert.equal(bad,null);assert.ok(logs.length);
 const offline=await prepareWorldStationOverlay({root,fetcher:async()=>{throw Error('offline')},
   logger:{warn:()=>{}}});
 assert.equal(offline,null,'network errors must retain established station sources');
});

test('completed snapshot registers bounded local tile protocol and places stations over crossings',async()=>{
 const seen=[],protocols={};
 const overlay=await prepareWorldStationOverlay({root,fetcher:fixtureFetcher({seen})});
 assert.ok(overlay);
 overlay.register({addProtocol:(id,handler)=>protocols[id]=handler});
 assert.equal(Object.keys(protocols).length,1);
 const map=fakeMap();assert.equal(overlay.install(map),true);
 assert.deepEqual(map.calls,[['source',WORLD_STATION_SOURCE],
   ['layer',WORLD_STATION_DOTS,'place_label_city']]);
 assert.equal(map.objects.get(WORLD_STATION_SOURCE).maxzoom,7);
 assert.equal(map.objects.get(WORLD_STATION_SOURCE).promoteId,'id');
 assert.deepEqual(map.objects.get(WORLD_STATION_SOURCE).tiles,
   [WORLD_STATION_PROTOCOL+'://{z}/{x}/{y}']);
 assert.equal(overlay.install(map),true,'serialized style reload reuses the existing overlay');
 assert.equal(map.calls.length,2,'repeated installation does not duplicate sources or layers');
 const loaded=await protocols[WORLD_STATION_PROTOCOL]({url:WORLD_STATION_PROTOCOL+'://3/4/4'},
   {signal:new AbortController().signal});
 const vector=new VectorTile(new Pbf(new Uint8Array(loaded.data)));
 assert.equal(vector.layers.atlas_station_points.length,1);
 assert.equal(vector.layers.atlas_station_points.feature(0).properties.id,'node-42');
 const empty=await protocols[WORLD_STATION_PROTOCOL]({url:WORLD_STATION_PROTOCOL+'://3/0/0'},
   {signal:new AbortController().signal});
 assert.equal(empty.data.byteLength,0);
 assert.equal(seen.filter(path=>path.endsWith('/index.json')).length,1);
 assert.ok(seen.some(path=>path.endsWith('/3/4/4.bundle.gz')));
 await assert.rejects(protocols[WORLD_STATION_PROTOCOL]({url:WORLD_STATION_PROTOCOL+'://7/999/0'},{}),/Invalid/);
 await assert.rejects(protocols[WORLD_STATION_PROTOCOL]({url:WORLD_STATION_PROTOCOL+'://7/7/..'},{}),/Invalid/);
});

test('runtime worldwide stations install below Service routes and above the existing crossing stack',async()=>{
 const overlay=await prepareWorldStationOverlay({root,fetcher:fixtureFetcher()});
 const map=fakeMap();map.layers.set('service-routes',{id:'service-routes',type:'line'});
 overlay.install(map);
 assert.deepEqual(map.calls.at(-1),['layer',WORLD_STATION_DOTS,'service-routes']);
});

test('a failed vector tile never becomes a fabricated successful station inventory',async()=>{
 const overlay=await prepareWorldStationOverlay({root,fetcher:fixtureFetcher({failBundle:true})});
 const handlers={};overlay.register({addProtocol:(id,fn)=>handlers[id]=fn});
 await assert.rejects(handlers[WORLD_STATION_PROTOCOL]({url:WORLD_STATION_PROTOCOL+'://3/4/4'},{}),/404/);
});

function lifecycleMap() {
 const map=fakeMap(),handlers=new Map();
 map.on=(name,fn)=>{const list=handlers.get(name)||[];list.push(fn);handlers.set(name,list);};
 map.fire=name=>Promise.all((handlers.get(name)||[]).map(fn=>fn()));
 map.clear=()=>{map.objects.clear();map.layers.delete(WORLD_STATION_DOTS);};
 return map;
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('verified overlay survives serialized and fresh style reloads without refetching metadata',async()=>{
 const map=lifecycleMap(),seen=[],protocols=[],active=[];
 installWorldStationLifecycle({map,root,fetcher:fixtureFetcher({seen}),
  maplibregl:{addProtocol:id=>protocols.push(id)},onChange:value=>active.push(value)});
 await map.fire('style.load');
 assert.equal(active.at(-1),true);
 for(const clear of [false,true,true]) {
  await map.fire('styledataloading');assert.equal(active.at(-1),false);
  if(clear)map.clear();
  await map.fire('style.load');
  assert.equal(active.at(-1),true);assert.ok(map.getSource(WORLD_STATION_SOURCE));
  assert.ok(map.getLayer(WORLD_STATION_DOTS));
 }
 assert.deepEqual(protocols,[WORLD_STATION_PROTOCOL]);
 assert.equal(seen.filter(path=>path.endsWith('manifest.json')).length,1);
 assert.equal(seen.filter(path=>path.endsWith('index.json')).length,1);
});
test('delayed preflight waits for the newest style and never installs in a removed map',async()=>{
 for(const remove of [false,true]) {
  const map=lifecycleMap(),active=[],protocols=[];let release;
  const fetcher=fixtureFetcher();
  installWorldStationLifecycle({map,root,fetcher:async url=>{
   if(String(url).endsWith('manifest.json'))await new Promise(resolve=>{release=resolve;});
   return fetcher(url);
  },maplibregl:{addProtocol:id=>protocols.push(id)},onChange:value=>active.push(value)});
  const initial=map.fire('style.load');await flush();
  await map.fire('styledataloading');map.clear();
  if(remove)await map.fire('remove');
  release();await initial;
  assert.equal(map.calls.length,0,'preflight resolution during replacement must not mutate style');
  if(remove){assert.deepEqual(protocols,[]);continue;}
  await map.fire('style.load');assert.equal(map.calls.length,2);assert.equal(active.at(-1),true);
 }
});
test('a failed snapshot remains disabled after style reload and incomplete data never replaces fallback',async()=>{
 for(const completed of [false,true]) {
  const map=lifecycleMap(),active=[];
  const lifecycle=installWorldStationLifecycle({map,root,fetcher:fixtureFetcher({completed}),
   maplibregl:{addProtocol(){}},onChange:value=>active.push(value)});
  await map.fire('style.load');
  if(completed){assert.equal(active.at(-1),true);lifecycle.disable();assert.equal(active.at(-1),false);}
  await map.fire('styledataloading');map.clear();await map.fire('style.load');
  assert.equal(map.getLayer(WORLD_STATION_DOTS),undefined);
  assert.notEqual(active.at(-1),true);
 }
});

test('two style loads sharing a delayed preflight install only into the newest generation',async()=>{
 const map=lifecycleMap(),active=[];let release;
 const fetcher=fixtureFetcher();
 installWorldStationLifecycle({map,root,fetcher:async url=>{
  if(String(url).endsWith('manifest.json'))await new Promise(resolve=>{release=resolve;});
  return fetcher(url);
 },maplibregl:{addProtocol(){}},onChange:(value,ready)=>active.push([value,ready])});
 const first=map.fire('style.load');await flush();
 await map.fire('styledataloading');map.clear();
 const second=map.fire('style.load');release();await Promise.all([first,second]);
 assert.equal(map.calls.length,2,'one source/layer pair is installed');
 assert.deepEqual(active.at(-1),[true,true]);
 await map.fire('styledataloading');assert.deepEqual(active.at(-1),[false,false],'loading notification cannot mutate unready style');
});
test('missing ordering anchors fail closed and a later valid style can install the prepared overlay',async()=>{
 const map=lifecycleMap(),active=[],warnings=[];
 map.layers.delete('place_label_city');
 installWorldStationLifecycle({map,root,fetcher:fixtureFetcher(),maplibregl:{addProtocol(){}},
  onChange:value=>active.push(value),logger:{warn:(...args)=>warnings.push(args)}});
 await map.fire('style.load');assert.equal(map.calls.length,0);assert.equal(active.at(-1),false);
 assert.equal(warnings.length,1);
 map.layers.set('place_label_city',{id:'place_label_city'});
 await map.fire('style.load');assert.equal(map.calls.length,2);assert.equal(active.at(-1),true);
});

test('serialized Canvas styles use the exact same source and ordering after a rebuild',async()=>{
 const overlay=await prepareWorldStationOverlay({root,fetcher:fixtureFetcher()});
 const parent={sources:{},layers:[
  {id:'infrastructure-crossing-overview',type:'circle'},
  {id:'service-routes',type:'line'},
  {id:'place_label_city',type:'symbol'},
 ]};
 const style=structuredClone(parent);
 assert.equal(overlay.installStyle(style),true);
 assert.deepEqual(style.layers.map(l=>l.id),['infrastructure-crossing-overview',WORLD_STATION_DOTS,
  'service-routes','place_label_city']);
 assert.equal(style.sources[WORLD_STATION_SOURCE].tiles[0],WORLD_STATION_PROTOCOL+'://{z}/{x}/{y}');
 assert.match(style.sources[WORLD_STATION_SOURCE].attribution,/ODbL/);
 overlay.installStyle(style);
 assert.equal(style.layers.filter(layer=>layer.id===WORLD_STATION_DOTS).length,1);
 assert.deepEqual(parent.sources,{});
 assert.equal(parent.layers.length,3);
});
