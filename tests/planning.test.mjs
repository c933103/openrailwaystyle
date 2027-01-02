import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {layerVisibility} from '../styles/layer-semantics.mjs';
import {featureFilter} from '@maplibre/maplibre-gl-style-spec';
import {streetRunning, INACTIVE_RAIL} from '../styles/street-running.mjs';
import {STATES} from '../scripts/lifecycle.mjs';
import {contextDescription,nearbyTransport} from '../styles/context.mjs';
const style=JSON.parse(await readFile(new URL('../styles/world.style.json',import.meta.url)));
const match=(id,p,zoom,type=2)=>{const l=style.layers.find(l=>l.id===id);return zoom>=(l.minzoom||0)&&featureFilter(l.filter).filter({zoom},{type,properties:p});};
test('surface streets, cycling paths and walking trails survive as subdued context below rail',()=>{
 for(const [id,p,z] of [['major',{class:'motorway'},7],['local',{class:'minor'},14],['cycle',{class:'path',subclass:'cycleway'},15],['walk',{class:'path',subclass:'footway'},15],['walk',{class:'path',subclass:'bridleway'},15],['track',{class:'track'},15]]) {
  assert.ok(match('road-'+id,p,z));assert.ok(style.layers.findIndex(l=>l.id==='road-'+id)<style.layers.findIndex(l=>l.id==='infrastructure-tracks'));
 }
 assert.ok(!match('road-local',{class:'rail'},17));
});
test('local connection symbols appear at street zoom and retain their own categories',()=>{
 const order=id=>style.layers.findIndex(l=>l.id===id);
 assert.ok(order('context-transport-bus-label')>order('context-transport-bus-stop-label'),'terminals take collision priority over ordinary stops');
 for(const [id,subclass] of [['bus-stop','bus_stop'],['taxi','taxi'],['bike-rental','bicycle_rental']]) {
  assert.ok(!match('context-transport-'+id+'-label',{subclass},14,1));assert.ok(match('context-transport-'+id+'-label',{subclass},15,1));
  const f={id:1,properties:{subclass},sourceLayer:'poi',geometry:{type:'Point',coordinates:[0,0]}};
  assert.equal(nearbyTransport([0,0],[f],500,14).length,0);assert.equal(nearbyTransport([0,0],[f],500,15)[0].category.id,id);
 }
});
test('local jurisdictions enter with the available detail and remain distinct from other borders',()=>{
 const id='context-constraints-local-boundaries';
 const layer=style.layers.find(l=>l.id===id);
 assert.ok(layer);
 assert.equal(layer['source-layer'],'boundary');
 assert.deepEqual(layer.metadata['atlas:settings'],['constraints']);
 assert.equal(layer.maxzoom,undefined);
 const thresholds=new Map([[5,7],[6,7],[7,11],[8,11],[9,12],[10,12]]);
 for(let level=1;level<=12;level++)for(let z=0;z<=19;z++)for(const admin_level of [level,String(level)]){
  const show=z>=(thresholds.get(level)??Infinity);
  assert.equal(match(id,{admin_level},z),show,JSON.stringify({admin_level,z}));
 }
 for(const x of [0,'0',false,'no','false',null]){
  assert.ok(match(id,{admin_level:8,maritime:x,disputed:x,claimed_by:'',class:'administrative'},14));
 }
 for(const fields of [{class:'aboriginal_lands'},{class:'protected_area'},{maritime:1},{maritime:'1'},
   {disputed:true},{disputed:'yes'},{claimed_by:'AA'},{disputed:'unknown'},{admin_level:'6;8'},
   {admin_level:null},{admin_level:8.5}]){
  assert.ok(!match(id,{admin_level:8,...fields},14),JSON.stringify(fields));
 }
 for(const type of [1,3])assert.ok(!match(id,{admin_level:8},14,type));
 assert.ok(match('regional-borders',{admin_level:4},5));
 assert.ok(!match('regional-borders',{admin_level:6},12));
 assert.ok(style.layers.indexOf(layer)<style.layers.findIndex(l=>l.id==='regional-borders'));
});
test('the planning key distinguishes local dashed lines from filled jurisdictions',async()=>{
 const layer=style.layers.find(l=>l.id==='context-constraints-local-boundaries');
 const dom=new JSDOM(await readFile(new URL('../styles/index.html',import.meta.url),'utf8'));
 try{
  const doc=dom.window.document;
  const key=doc.querySelector('.context-key');
  const sample=key.querySelector('.context-line');
  assert.ok(sample,'missing local boundary sample');
  assert.match(sample.textContent,/Local administrative boundaries/);
  assert.match(sample.textContent,new RegExp('zoom '+layer.minzoom+'\\b'));
  assert.ok([...key.querySelectorAll('.context-legend span')].some(s=>s.textContent==='Indigenous jurisdictions'));
  const line=sample.querySelector('svg[aria-hidden="true"] line');
  assert.ok(line,'a boundary is not an area swatch');
  const width=Number(line.getAttribute('stroke-width'));
  const paint=layer.paint;
  assert.equal(width,paint['line-width'].at(-1));
  assert.equal(line.getAttribute('stroke'),paint['line-color']);
  assert.equal(Number(line.getAttribute('stroke-opacity')),paint['line-opacity']);
  // MapLibre uses multiples of line width; SVG uses absolute units.
  assert.deepEqual(line.getAttribute('stroke-dasharray').split(' ').map(Number),
   paint['line-dasharray'].map(n=>Number((n*width).toFixed(6))));
  const [setting]=layer.metadata['atlas:settings'];
  assert.match(doc.getElementById(setting).labels[0].textContent,/jurisdictions/);
  for(const on of [false,true]){
   const settings={background:'map',mode:'infrastructure',[setting]:on};
   assert.equal(layerVisibility(layer,settings),on);
   assert.equal(layerVisibility(style.layers.find(l=>l.id==='regional-borders'),settings),true);
  }
 }finally{dom.window.close();}
});
test('Indigenous jurisdictions are separate from protection and administrative borders',()=>{
 assert.ok(match('context-constraints-indigenous-area',{class:'aboriginal_lands'},8,3));
 assert.ok(!match('context-constraints-protected-area',{class:'aboriginal_lands'},8,3));
 assert.ok(!match('context-constraints-indigenous-area',{class:'national_park'},8,3));
 for(const [source,p] of [['boundary',{class:'aboriginal_lands'}],['landuse',{class:'military'}],['park',{class:'archaeological_site'}],['poi',{class:'place_of_worship',subclass:'buddhist'}]]) assert.equal(contextDescription(p,source).group,'constraints');
});
test('street running needs explicit active shared-road evidence, never tram classification or proximity alone',()=>{
 for(const p of [{railway:'tram'},{railway:'rail',embedded:'no'},{highway:'residential',embedded_rails:'no'},{highway:'residential',embedded_rails:'disused'},{railway:'disused',embedded:'yes'},{highway:'footway',embedded_rails:'rail'}]) assert.equal(streetRunning(p),null,JSON.stringify(p));
 for(const p of [{railway:'rail',embedded:'yes'},{highway:'residential',embedded_rails:'tram'}]) assert.ok(streetRunning(p));
});
test('street running excludes conflicting railway states from new and previously published tiles',()=>{
 assert.deepEqual(INACTIVE_RAIL,STATES);
 const road={highway:'secondary',embedded_rails:'tram'};
 const rail={railway:'rail',embedded:'yes'};
 const layer='infrastructure-street-running';
 for(const state of STATES){
  for(const tags of [{...road,railway:state},{...road,railway:state,[state+':railway']:'tram'},
     {...rail,[state]:'yes'},{...road,railway:'tram',[state]:'yes'}]) {
   assert.equal(streetRunning(tags),null,JSON.stringify(tags));
   for(const z of [13,16,20])assert.equal(match(layer,tags,z),false,JSON.stringify(tags));
  }
  for(const tags of [road,rail,{...rail,[state]:'no'},{...rail,[state+':railway']:'tram'},
     {...road,[state+':railway']:'tram'},{...road,railway:'tram',[state]:'no'}]){
   assert.ok(streetRunning(tags),JSON.stringify(tags));
   assert.ok(match(layer,tags,13),JSON.stringify(tags));
   assert.ok(!match(layer,tags,12));
  }
 }
});
test('only level crossings receive a crossing marker',()=>{
 assert.ok(match('infrastructure-level-crossings',{type:'level_crossing',feature:'general/crossing'},15,1));
 assert.ok(!match('infrastructure-level-crossings',{type:'railway_crossing'},16,1));
 assert.ok(!match('infrastructure-level-crossings',{type:'level_crossing'},14,1));
});

test('shared roadway includes private vehicle access and explicit bus-only exceptions',()=>{
 for(const tags of [
  {railway:'rail',embedded:'yes',motor_vehicle:'private'},
  {highway:'busway',embedded_rails:'tram',motor_vehicle:'no',bus:'yes'},
  {highway:'residential',embedded_rails:'tram; rail',motor_vehicle:'no',psv:'designated'},
 ]) assert.ok(streetRunning(tags),JSON.stringify(tags));
 assert.equal(streetRunning({highway:'residential',embedded_rails:'tram',motor_vehicle:'no'}),null);
 // Access inherits: access=no or vehicle=no bars road vehicles unless a more
 // specific tag allows them.
 for(const tags of [{access:'no'},{vehicle:'no'},{access:'no',vehicle:'no'}]) assert.equal(streetRunning({highway:'residential',embedded_rails:'tram',...tags}),null,JSON.stringify(tags));
 for(const tags of [{access:'no',motor_vehicle:'yes'},{vehicle:'no',bus:'yes'},{access:'no',psv:'designated'}]) assert.ok(streetRunning({highway:'residential',embedded_rails:'tram',...tags}),JSON.stringify(tags));
});
