import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {featureFilter} from '@maplibre/maplibre-gl-style-spec';
import {CONTEXT_CATEGORIES, contextCategory, contextLayerInteractive, nearbyTransport, distanceMetres} from '../styles/context.mjs';
import {readSettings,settingsQuery} from '../styles/map-model.mjs';
const style=JSON.parse(await readFile(new URL('../styles/world.style.json',import.meta.url)));
const visible=(layer,properties,zoom=14)=>zoom>=layer.minzoom && featureFilter(layer.filter).filter({zoom},{type:1,properties});
test('POI labels and inspection agree on missing, specific and conflicting types',()=>{
  const filters=style.layers.filter(l=>l.id.startsWith('context-') && l['source-layer']==='poi')
    .map(l=>({id:l.id,min:l.minzoom,accept:featureFilter(l.filter).filter}));
  const check=(properties,category)=>{
    const message=JSON.stringify(properties);
    assert.equal(contextCategory(properties,'poi')?.id,category?.id,message);
    for(const zoom of new Set([11,(category?.zoom||12)-1,category?.zoom||12,18])){
      const labels=filters.filter(f=>zoom>=f.min && f.accept({zoom},{type:1,properties})).map(f=>f.id);
      const expected=category && zoom>=(category.zoom||12) ? [`context-${category.group}-${category.id}-label`] : [];
      assert.deepEqual(labels,expected,`${message} at z${zoom}`);
    }
  };
  for(const category of CONTEXT_CATEGORIES){
    for(const value of category.values||[]){
      for(const subclass of [undefined,null,'',value])check({class:value,subclass},category);
      for(const parent of ['other','aerialway','place_of_worship'])check({class:parent,subclass:value},category);
    }
    for(const parent of category.classes||[]){
      for(const subclass of [undefined,null,'','station'])check({class:parent,subclass},category);
    }
  }
  for(const properties of [{},{class:'other',subclass:''},{class:'bus_station',subclass:'unknown'},
    {class:'bus_station',subclass:0},{class:'bus_station',subclass:false}])check(properties,null);
});

test('visitor accommodation needs evidence of an overnight stay for travellers',()=>{
  const layer=style.layers.find(l=>l.id==='context-destinations-hotel-label');
  const included=['hotel','motel','hostel','guest_house','bed_and_breakfast','chalet','alpine_hut'];
  const excluded=['dormitory','lodging','apartment','shelter','camp_site','caravan_site','unknown'];
  assert.ok(contextLayerInteractive(layer.id));
  for (const value of [...included,...excluded]) {
    const wanted=included.includes(value);
    for (const properties of [{class:'lodging',subclass:value},{class:value},{class:value,subclass:''}]) {
      const title=JSON.stringify(properties);
      assert.equal(visible(layer,properties,13),false,title);
      assert.equal(visible(layer,properties,14),wanted,title);
      assert.equal(visible(layer,properties,18),wanted,title);
      assert.equal(contextCategory(properties,'poi')?.id==='hotel',wanted,title);
      assert.equal(contextCategory(properties,'landuse'),null,title);
      assert.deepEqual(nearbyTransport([0,0],[{properties,sourceLayer:'poi',geometry:{type:'Point',coordinates:[0,0]}}]),[],title);
    }
  }
  for (const subclass of excluded) {
    const properties={class:'hotel',subclass};
    assert.equal(visible(layer,properties),false,subclass);
    assert.equal(contextCategory(properties,'poi'),null,subclass);
  }
});

test('transport distinguishes interchanges from ordinary stops and private airfields',()=>{
  const bus=style.layers.find(l=>l.id==='context-transport-bus-label');
  assert.ok(visible(bus,{class:'bus',subclass:'bus_station'}));
  assert.ok(!visible(bus,{class:'bus',subclass:'bus_stop',agg_stop:1}));
  assert.equal(contextCategory({class:'bus',subclass:'bus_stop'},'poi').id,'bus-stop');
  assert.equal(contextCategory({class:'ferry_terminal'},'poi').id,'ferry');
  assert.equal(contextCategory({class:'aerialway',subclass:'station'},'poi').id,'aerialway');
  const airport=style.layers.find(l=>l.id==='context-transport-airport-label');
  assert.ok(visible(airport,{class:'international'},8));
  assert.ok(!visible(airport,{class:'private',iata:'ABC'},14));
  assert.ok(!visible(airport,{class:'military'},14));
});
test('requested destination types are selected without turning every shop or sports pitch into a magnet',()=>{
  const labels=style.layers.filter(l=>l.id.startsWith('context-destinations-')&&l.type==='symbol');
  for (const subclass of ['mall','hospital','school','university','stadium','theme_park','government','community_centre','attraction','museum']) {
    const p={class:'generic',subclass};
    assert.ok(labels.some(l=>visible(l,p)),subclass);
    assert.equal(contextCategory(p,'poi')?.group,'destinations');
  }
  for (const subclass of ['convenience','clothes','cafe','pitch','soccer','clinic','viewpoint']) assert.ok(!labels.some(l=>visible(l,{subclass})),subclass);
  const areas=style.layers.filter(l=>l.id.startsWith('context-destinations-')&&l.type==='fill');
  for (const cls of ['industrial','commercial','retail','hospital','school','university','stadium','theme_park']) assert.ok(areas.some(l=>visible(l,{class:cls},12)),cls);
  assert.ok(!areas.some(l=>visible(l,{class:'residential'},14)));
  const lastContext=Math.max(...style.layers.map((l,i)=>l.id.startsWith('context-')&&l.type==='symbol'?i:-1));
  assert.ok(style.layers.findIndex(l=>l.id==='station-detail-large-names')>lastContext,'rail stations keep placement priority');
});
test('cultural destination labels remain drawn without taking clicks from railways',()=>{
  const culture=style.layers.find(l=>l.id==='context-destinations-culture-label');
  for (const subclass of ['museum','gallery','theatre','arts_centre','library','cinema']) {
    assert.ok(visible(culture,{class:'generic',subclass}),subclass);
    const category=contextCategory({subclass},'poi');
    assert.equal(contextLayerInteractive(`context-${category.group}-${category.id}-label`),false,subclass);
  }
  for (const id of ['context-transport-bus-label','context-transport-bus-stop-label','context-transport-airport-label','context-destinations-hospital-label','context-destinations-hotel-label']) assert.equal(contextLayerInteractive(id),true,id);
  for (const id of ['context-destinations-hospital-area','context-destinations-hospital-edge','context-constraints-heritage-label','context-constraints-religious-label','context-destinations-unknown-label','context-transport-culture-label']) assert.equal(contextLayerInteractive(id),false,id);
});
test('nearby transport deduplicates buffered tiles, respects distance and ranks terminals before local stops and excludes marinas',()=>{
  const point=(id,subclass,x=0,y=0,sourceLayer='poi')=>({id,sourceLayer,properties:{subclass},geometry:{type:'Point',coordinates:[x,y]}});
  const bus=point(1,'bus_station',0.001);
  const found=nearbyTransport([0,0],[bus,bus,point(2,'ferry_terminal',0.002),point(3,'bus_station',0.01),point(4,'bus_stop'),point(5,'marina')]);
  assert.deepEqual(found.map(f=>f.category.id),['bus','ferry','bus-stop']);
  assert.ok(found[0].distance>110&&found[0].distance<112);
  assert.ok(distanceMetres([179.999,0],[-179.999,0])<225,'date line wrap');
  assert.equal(nearbyTransport([0,0],[{...bus,geometry:{type:'Polygon',coordinates:[]}}]).length,0);
});
test('context settings default on for existing users and round-trip in shared links',()=>{
  assert.equal(readSettings('',{language:'ja'}).transport,true);
  const settings=readSettings('?transport=0&destinations=1',{destinations:false});
  assert.equal(settings.transport,false);assert.equal(settings.destinations,true);
  assert.deepEqual(readSettings('?'+settingsQuery(settings)),settings);
});
