// Keep startup fixtures in separate Node test processes: evaluated VM modules
// retain their contexts on Node 24 even after JSDOM closes and GC runs.
import {readTile} from '../styles/tile-labels.mjs';
import {test,encodeTile,assert,gzipSync,model,powerFacilities,stationFallbackModule,featureFilter,code,style,start,tick,providerHubTile,deferredHubHarness} from './startup-harness.mjs';

test('all views keep hollow stations sized to line width before the first frame and throughout zoom changes',async()=>{
 const {dom,window,maps,errors}=await start({search:'?mode=service&stations=1&language=en'});
 try{
  const map=maps[0],layers=map.options.style.layers;
  const stations=layers.filter(layer=>layer.id.startsWith('station-')&&layer.type==='circle');
  assert.ok(stations.length>=7,'provider and both fallback sources are covered');
  for(const layer of stations){
   assert.equal(layer.paint['circle-opacity'],0,`${layer.id}: hollow before the first frame`);
   assert.equal(layer.paint['circle-stroke-color'],layer.id==='station-former-dots'?'#8a8076':'#657571');
   const outer=2*(layer.paint['circle-radius']+layer.paint['circle-stroke-width']);
   assert.ok(Math.abs(outer-model.stationMarkerDiameter('service',map.options.zoom))<1e-12);
  }
  const route=layers.findIndex(layer=>layer.id==='service-routes');
  assert.ok(stations.every(layer=>layers.indexOf(layer)<route),'routes paint above every ordinary station source');
  assert.ok(route<layers.findIndex(layer=>layer.id==='place_label_city'),'accepted place text remains above routes');
  map.handlers['style.load']();
  for(const mode of model.MODES){
   window.document.querySelector(`[data-mode="${mode}"]`).click();
   for(const zoom of [6.999999,7,7.8,9.7,16]){
    map.zoom=zoom;map.handlers.zoom();
    for(const layer of stations){
     const paint=map.paintProperties[layer.id],outer=2*(paint['circle-radius']+paint['circle-stroke-width']);
     assert.ok(Math.abs(outer-model.stationMarkerDiameter(mode,zoom))<1e-12,`${layer.id} ${mode} z${zoom}`);
     assert.equal(paint['circle-opacity'],0,'mode changes do not restore an opaque fill');
    }
   }
  }
  window.document.querySelector('[data-mode="service"]').click();
  assert.equal(map.paintProperties['station-provider-dots']['circle-opacity'],0);
  assert.equal(map.visibility['service-routes'],'visible');
  assert.deepEqual(errors,[]);
 }finally{dom.window.close();}
});


test('curated hub names with rare Han wait for their slices before reaching the map',async()=>{
 const penn=style.sources.stationMajor.data.features.find(f=>f.properties.wikidata==='Q54451');
 const member=penn.properties.osm_ids.split(';').concat([penn.properties.id])[0];
 const fetcher=async url=>String(url).includes('rare-han-v1/index.json')?{ok:true,status:200,json:async()=>({blocks:[0x2a7]})}:{ok:true,status:200,json:async()=>structuredClone(style)};
 const stationTile=async(url,lang)=>{
  const result=encodeTile.fromGeojsonVt({standard_railway_text_stations:{features:[{type:1,id:1,tags:{id:`${member}-train-train-station`,name:'\u{2A700}站',atlas_name:'\u{2A700}站',atlas_language:lang},geometry:[[2049,2048]]}]}},{version:2});
  return result.buffer.slice(result.byteOffset,result.byteOffset+result.byteLength);};
 const {dom,maps,fonts}=await start({search:'?language=local#3/40.75/-74',fetcher,stationTile,fontFaces:true});
 try{
  const map=maps[0],source=map.getSource.bind(map);
  map.getSource=id=>id==='stations'?{tiles:['atlasstation://local/https://tiles.test/stations/{z}/{x}/{y}']}:source(id);
  map.getBounds=()=>({getWest:()=>-80,getEast:()=>-70,getSouth:()=>35,getNorth:()=>45});
  map.handlers['style.load']();
  const slice=()=>fonts.find(f=>/rare-han-v1\/2a7\.woff2/.test(f.url));
  for(let i=0;i<100&&!slice();i++)await new Promise(r=>setTimeout(r,0));
  assert.ok(slice(),'the slice of the hub name is requested');
  const named=()=>map.sourceData?.stationMajor?.features.find(f=>f.properties.wikidata==='Q54451');
  assert.ok(named(),'the location is already present while its name waits');
  assert.equal(named().properties.atlas_name,'','the name waits for its slice');
  slice().finish();
  for(let i=0;i<50&&!named()?.properties.atlas_name;i++)await new Promise(r=>setTimeout(r,0));
  assert.equal(named()?.properties.atlas_name,'\u{2A700}站');
 }finally{dom.window.close();}
});
for(const layer of stationFallbackModule.STATION_FALLBACK_IDS)test(`visible ${layer} supports hover and station details through settings and recovery`,async()=>{
 const {dom,window,maps}=await start({search:'?mode=infrastructure&language=en&stations=1'});
 try{
  const doc=window.document,map=maps[0];map.zoom=10;
  map.getLayer=id=>map.options.style.layers.find(item=>item.id===id);
  map.isMoving=()=>false;
  window.cancelAnimationFrame=()=>{};window.requestAnimationFrame=callback=>{callback();return 1;};
  map.handlers['style.load']();
  const point={x:500,y:400},lngLat={lng:2.3753,lat:48.8909};
  map.rendered=[{source:layer.includes('curated')?'stationMajor':'openmaptiles',sourceLayer:'poi',
   layer:{id:layer},properties:{id:42,osm_id:42,osm_type:'node',name:'Fallback Paris',
    class:'railway',subclass:'station',feature:'station',state:'present'},
   geometry:{type:'Point',coordinates:[lngLat.lng,lngLat.lat]}}];
  const check=visible=>{
   // Keep the synthetic hit present even when hidden: the app must exclude
   // hidden fallback layers from its interaction query, not trust this stub.
   doc.getElementById('details').hidden=true;
   map.handlers.mousemove({point,lngLat,originalEvent:{buttons:0}});
   assert.equal(map.getCanvas().style.cursor,visible?'pointer':'');
   map.handlers.click({point,lngLat});
   assert.equal(doc.getElementById('details').hidden,!visible);
   if(visible)assert.equal(doc.querySelector('#details h2').textContent,'Fallback Paris');
  };
  check(false);
  map.handlers.error({sourceId:'stations',error:{status:503,message:'HTTP503'}});check(true);
  for(const mode of ['speed','infrastructure']){doc.querySelector(`[data-mode="${mode}"]`).click();check(true);}
  const stations=doc.getElementById('stations');
  for(const enabled of [false,true]){stations.checked=enabled;stations.dispatchEvent(new window.Event('change'));check(enabled);}
  const language=doc.getElementById('language');language.value='fr';language.dispatchEvent(new window.Event('change'));await tick();
  map.handlers.error({sourceId:'stations',error:{status:503,message:'HTTP503'}});check(true);
  map.handlers.sourcedata({sourceId:'stations',sourceDataType:'metadata',isSourceLoaded:true});check(false);
 }finally{maps[0]?.handlers.remove?.();dom.window.close();}
});
test('anonymous curated fallback clicks retain the exact selected OSM identity',async()=>{
 const {dom,window,maps}=await start({search:'?mode=infrastructure&language=en&stations=1'});
 try{
  const doc=window.document,map=maps[0];map.zoom=10;
  map.getLayer=id=>map.options.style.layers.find(item=>item.id===id);
  map.handlers['style.load']();
  map.handlers.error({sourceId:'stations',error:{status:503,message:'HTTP503'}});
  for(const id of ['24680','24681']) {
   map.rendered=[{source:'stationMajor',layer:{id:'station-curated-fallback-dots'},
    properties:{id:`curated-${id}`,osm_id:id,osm_type:'node',name:'',atlas_name:'',feature:'station',state:'present'},
    geometry:{type:'Point',coordinates:[2.3753,48.8909]}}];
   doc.getElementById('details').hidden=true;
   map.handlers.click({point:{x:500,y:400},lngLat:{lng:2.3753,lat:48.8909}});
   assert.equal(doc.getElementById('details').hidden,false,'anonymous markers remain interactive');
   assert.equal(doc.querySelector('#details h2').textContent,'Unnamed station');
   assert.equal(doc.querySelector('#details .osm-link').href,`https://www.openstreetmap.org/node/${id}`,
    'the selected object changes even when both titles are anonymous');
  }
 }finally{maps[0]?.handlers.remove?.();dom.window.close();}
});
for(const zoom of [9,9.8,10,11,12])test(`station fallback tracks actual source errors and settings at Paris zoom ${zoom}`,async()=>{
 const {dom,window,maps}=await start({search:'?mode=infrastructure&language=en&stations=1'});
 try{
  const map=maps[0];map.zoom=zoom;map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);
  map.handlers['style.load']();
  const ids=stationFallbackModule.STATION_FALLBACK_IDS;
  const visibility=()=>ids.map(id=>map.getLayoutProperty(id,'visibility'));
  assert.deepEqual(visibility(),['none','none','none'],'healthy sources never duplicate station markers');
  map.handlers.error({sourceId:'railway',error:{status:403,message:'HTTP 403'}});
  assert.deepEqual(visibility(),['none','none','none'],'railway errors cannot activate a station fallback');
  map.handlers.error({sourceId:'stations',error:{status:403,message:'HTTP 403'}});
  assert.deepEqual(visibility(),['visible','visible','visible'],'station source error enables points and names');
  assert.match(window.document.getElementById('map-status').textContent,/station and track data unavailable/);
  for(const mode of ['speed','electrification','infrastructure']){
   window.document.querySelector(`[data-mode="${mode}"]`).click();assert.deepEqual(visibility(),['visible','visible','visible']);
  }
  for(const background of ['carto','hybrid']){
   window.document.querySelector(`[data-background="${background}"]`).click();assert.deepEqual(visibility(),['visible','visible','visible']);
  }
  const stations=window.document.getElementById('stations');stations.checked=false;stations.dispatchEvent(new window.Event('change'));
  assert.deepEqual(visibility(),['none','none','none']);
  stations.checked=true;stations.dispatchEvent(new window.Event('change'));assert.deepEqual(visibility(),['visible','visible','visible']);
  window.document.querySelector('[data-background="satellite"]').click();assert.deepEqual(visibility(),['none','none','none']);
  window.document.querySelector('[data-background="map"]').click();assert.deepEqual(visibility(),['visible','visible','visible']);
 }finally{maps[0].handlers.remove();dom.window.close();}
});
test('curated fallback repopulates on cold load and pan at raw zoom 22',async()=>{
 const input=structuredClone(style);
 const point=(id,coordinates)=>({type:'Feature',id,properties:{id,feature:'station',tier:3,name:'deferred'},geometry:{type:'Point',coordinates}});
 input.sources.stationMajor.data={type:'FeatureCollection',features:[point('paris',[2.3753,48.8909]),point('distant',[32.3753,48.8909])]};
 const {dom,maps}=await start({search:'?detail=2&language=en&stations=1',fetcher:async()=>({ok:true,json:async()=>structuredClone(input)})});
 try{
  const map=maps[0];map.zoom=22;
  map.getBounds=()=>({getWest:()=>2.37,getEast:()=>2.38,getSouth:()=>48.88,getNorth:()=>48.90});
  assert.equal(map.options.style.sources.stationMajor.data.features.length,0,'startup really clears the embedded GeoJSON');
  map.handlers['style.load']();await tick();await tick();
  assert.ok(map.sourceData.stationMajor,'cold maximum-zoom load must populate the source');
  assert.deepEqual(Array.from(map.sourceData.stationMajor.features,f=>f.properties.id),['paris'],'cold maximum-zoom load publishes the visible hub');
  map.getBounds=()=>({getWest:()=>32.37,getEast:()=>32.38,getSouth:()=>48.88,getNorth:()=>48.90});
  map.handlers.moveend();await tick();await tick();
  assert.ok(map.sourceData.stationMajor.features.some(f=>f.properties.id==='distant'),'maximum-zoom pan refreshes geometry beyond the initial viewport');
 }finally{maps[0].handlers.remove();dom.window.close();}
});

test('station fallback keeps the failed tile mask through neighboring success, recovery and pan',async()=>{
 const {dom,maps,window}=await start({search:'?mode=infrastructure&stations=1'});
 try{
  const map=maps[0];map.zoom=10;map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);
  map.handlers['style.load']();
  const ids=stationFallbackModule.STATION_FALLBACK_IDS;
  const a={state:'errored',tileID:{canonical:{z:10,x:518,y:352}}},b={state:'errored',tileID:{canonical:{z:10,x:519,y:352}}};
  map.handlers.error({sourceId:'stations',tile:a,error:{status:403,message:'HTTP 403'}});
  for(const id of ids){
   assert.equal(map.getLayoutProperty(id,'visibility'),'visible');
   assert.equal(map.getFilter(id)[2][0],'within','fallback uses failed-tile geometry instead of the whole source');
   assert.equal(map.getFilter(id)[2][1].coordinates.length,1);
  }
  const first=JSON.stringify(map.getFilter(ids[0]));
  map.handlers.sourcedata({sourceId:'stations',tile:{...b,state:'loaded'},isSourceLoaded:true});
  assert.equal(JSON.stringify(map.getFilter(ids[0])),first,'neighbor success retains the exact failed-area mask');
  assert.match(window.document.getElementById('map-status').textContent,/station data unavailable/);
  map.handlers.error({sourceId:'stations',tile:b,error:{status:403,message:'HTTP 403'}});
  assert.equal(map.getFilter(ids[0])[2][1].coordinates.length,2);
  a.state='loaded';map.handlers.sourcedata({sourceId:'stations',tile:a,isSourceLoaded:true});
  assert.equal(map.getFilter(ids[0])[2][1].coordinates.length,1,'only one recovered tile leaves the failure set');
  assert.notEqual(JSON.stringify(map.getFilter(ids[0])),first);
  b.state='unloaded';map.handlers.moveend();
  for(const id of ids)assert.equal(map.getLayoutProperty(id,'visibility'),'none','panning to loaded tiles retires fallback');
  map.handlers.sourcedata({sourceId:'stations',tile:{...b,state:'loaded'},isSourceLoaded:true});
  assert.equal(window.document.getElementById('map-status').classList.contains('error'),false);
 }finally{maps[0].handlers.remove();dom.window.close();}
});

test('healthy descendant success immediately masks retained ancestor failures without clearing status',async()=>{
 const {dom,maps,window}=await start({search:'?mode=infrastructure&stations=1'});
 try{
  const map=maps[0];map.zoom=10;map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);map.handlers['style.load']();
  const parent={state:'errored',tileID:{wrap:0,canonical:{z:9,x:259,y:176}}};
  const failed={state:'errored',tileID:{wrap:0,canonical:{z:10,x:518,y:352}}};
  const healthy={state:'loading',tileID:{wrap:0,canonical:{z:10,x:519,y:352}}};
  const tiles=[parent,failed,healthy];
  map.style={tileManagers:{stations:{getSource:()=>map.getSource('stations'),getIds:()=>tiles.map((_,i)=>i),getTileByID:i=>tiles[i]}}};
  for(const tile of [parent,failed])map.handlers.error({sourceId:'stations',tile,error:{status:403,message:'HTTP403'}});
  const shown=(id,tile)=>featureFilter(map.getFilter(id)).filter({zoom:10},{type:1,properties:{class:'railway',subclass:'station',feature:'station',tier:3},geometry:[[{x:4096,y:4096}]]},tile.tileID.canonical);
  for(const id of stationFallbackModule.STATION_FALLBACK_IDS)assert.equal(shown(id,healthy),true);
  healthy.state='loaded';map.handlers.sourcedata({sourceId:'stations',tile:healthy,isSourceLoaded:false});
  for(const id of stationFallbackModule.STATION_FALLBACK_IDS){
   assert.equal(shown(id,healthy),false,'only sourcedata is needed to remove the healthy neighbor fallback');
   assert.equal(shown(id,failed),true,'failed child stays covered');
   assert.equal(map.getLayoutProperty(id,'visibility'),'visible');
  }
  assert.match(window.document.getElementById('map-status').textContent,/station data unavailable/);
 }finally{maps[0].handlers.remove();dom.window.close();}
});

for(const transition of ['expired','reloading','errored','unloaded','aborted','removed','content-reloading','content-expired','native-abort'])test(`descendant ${transition} immediately restores installed station fallback masks without idle`,async()=>{
 const {dom,maps,window}=await start({search:'?mode=infrastructure&stations=1'});
 try{
  const map=maps[0];map.zoom=10;map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);map.handlers['style.load']();
  const parent={state:'errored',tileID:{wrap:0,canonical:{z:9,x:259,y:176}}};
  const failed={state:'errored',tileID:{wrap:0,canonical:{z:10,x:518,y:352}}};
  const child={state:'loaded',tileID:{wrap:0,canonical:{z:10,x:519,y:352}}};
  const tiles=[parent,failed,child];
  map.style={tileManagers:{stations:{getSource:()=>map.getSource('stations'),getIds:()=>tiles.map((_,i)=>i),getTileByID:i=>tiles[i]}}};
  for(const tile of [parent,failed])map.handlers.error({sourceId:'stations',tile,error:{status:403,message:'HTTP403'}});
  const ids=stationFallbackModule.STATION_FALLBACK_IDS;
  const shown=(id,tile)=>featureFilter(map.getFilter(id)).filter({zoom:10},{type:1,properties:{class:'railway',subclass:'station',feature:'station',tier:3},geometry:[[{x:4096,y:4096}]]},tile.tileID.canonical);
  for(const id of ids)assert.equal(shown(id,child),false,'loaded child initially excludes fallback');
  const calls=[],setFilter=map.setFilter.bind(map);map.setFilter=(id,filter)=>{calls.push(id);setFilter(id,filter);};
  const sourceContent=transition.startsWith('content-');
  if(transition==='removed')tiles.pop();else if(transition==='aborted')child.aborted=true;else child.state=transition.replace('content-','');
  if(transition==='native-abort'){child.state='reloading';child.aborted=true;tiles.pop();}
  map.handlers[transition==='native-abort'?'sourcedataabort':'sourcedata'](sourceContent
   ? {sourceId:'stations',sourceDataType:'content',sourceDataChanged:transition==='content-expired',isSourceLoaded:false}
   : {sourceId:'stations',tile:child,isSourceLoaded:false});
  assert.deepEqual(calls,[...ids],'all three literal filters must refresh on the lifecycle event');
  for(const id of ids){assert.equal(shown(id,child),true,'obsolete hole closes immediately');assert.equal(shown(id,failed),true);}
  assert.match(window.document.getElementById('map-status').textContent,/station data unavailable/);
  calls.length=0;child.state='loaded';child.aborted=false;if(['removed','native-abort'].includes(transition))tiles.push(child);
  map.handlers.sourcedata({sourceId:'stations',tile:child,isSourceLoaded:false});
  assert.deepEqual(calls,[...ids],'successful recovery removes fallback again');
  for(const id of ids){assert.equal(shown(id,child),false);assert.equal(shown(id,failed),true);}
  calls.length=0;map.handlers.sourcedata({sourceId:'stations',tile:child,isSourceLoaded:false});
  assert.equal(calls.length,0,'unchanged filters are not reinstalled');
 }finally{maps[0].handlers.remove();dom.window.close();}
});

test('ordinary failed world copies retain fallback and status until all copies recover',async()=>{
 const {dom,maps,window}=await start({search:'?mode=infrastructure&stations=1'});
 try{
  const map=maps[0];map.zoom=10;map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);map.handlers['style.load']();
  const a={state:'errored',tileID:{canonical:{z:10,x:518,y:352}}},b={state:'errored',tileID:{canonical:{z:10,x:518,y:352}}};
  for(const tile of [a,b])map.handlers.error({sourceId:'stations',tile,error:{status:403,message:'HTTP403'}});
  const status=window.document.getElementById('map-status');
  b.state='loaded';map.handlers.sourcedata({sourceId:'stations',tile:b,isSourceLoaded:true});
  for(const id of stationFallbackModule.STATION_FALLBACK_IDS)assert.equal(map.getLayoutProperty(id,'visibility'),'visible');
  assert.match(status.textContent,/station data unavailable/);
  a.state='loaded';map.handlers.sourcedata({sourceId:'stations',tile:a,isSourceLoaded:true});
  for(const id of stationFallbackModule.STATION_FALLBACK_IDS)assert.equal(map.getLayoutProperty(id,'visibility'),'none');
  assert.equal(status.classList.contains('error'),false);
 }finally{maps[0].handlers.remove();dom.window.close();}
});

test('source-data inventory pruning immediately updates the remaining station mask',async()=>{
 const {dom,maps,window}=await start({search:'?mode=infrastructure&stations=1'});
 try{
  const map=maps[0];map.zoom=11;map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);map.handlers['style.load']();
  const a={state:'errored',tileID:{canonical:{z:10,x:518,y:352}}},b={state:'errored',tileID:{canonical:{z:10,x:519,y:352}}};
  const child={state:'loaded',tileID:{canonical:{z:11,x:1036,y:704}}};let tiles=[a,b];
  map.style={tileManagers:{stations:{getSource:()=>map.getSource('stations'),getIds:()=>tiles.map((_,i)=>i),getTileByID:i=>tiles[i]}}};
  for(const tile of [a,b])map.handlers.error({sourceId:'stations',tile,error:{status:403,message:'HTTP403'}});
  const ids=stationFallbackModule.STATION_FALLBACK_IDS;
  for(const id of ids)assert.equal(map.getFilter(id)[2][1].coordinates.length,2);
  tiles=[b,child];map.handlers.sourcedata({sourceId:'stations',tile:child,isSourceLoaded:true});
  for(const id of ids)assert.equal(map.getFilter(id)[2][1].coordinates.length,1,'no idle or move event required');
  assert.match(window.document.getElementById('map-status').textContent,/station data unavailable/);
 }finally{maps[0].handlers.remove();dom.window.close();}
});

test('coordinate-only station failure clears presentation and status after a healthy pan',async()=>{
 const {dom,maps,window}=await start({search:'?mode=infrastructure&stations=1'});
 try{
  const map=maps[0];map.zoom=10;map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);
  map.getBounds=()=>({getWest:()=>2,getEast:()=>3,getSouth:()=>48,getNorth:()=>49});
  map.handlers['style.load']();
  map.handlers.error({sourceId:'stations',coord:{canonical:{z:10,x:518,y:352}},error:{status:403,message:'HTTP 403'}});
  const ids=stationFallbackModule.STATION_FALLBACK_IDS,status=window.document.getElementById('map-status');
  for(const id of ids)assert.equal(map.getLayoutProperty(id,'visibility'),'visible');
  assert.match(status.textContent,/station data unavailable/);
  map.getBounds=()=>({getWest:()=>20,getEast:()=>21,getSouth:()=>48,getNorth:()=>49});
  map.handlers.moveend();await tick();
  for(const id of ids)assert.equal(map.getLayoutProperty(id,'visibility'),'none');
  assert.doesNotMatch(status.textContent,/station data unavailable/);
  assert.equal(status.classList.contains('error'),false);
 }finally{maps[0].handlers.remove();dom.window.close();}
});

test('coordinate-only parent station failures retire when healthy higher-zoom tiles replace them',async()=>{
 const {dom,maps,window}=await start({search:'?mode=infrastructure&stations=1'});
 try{
  const map=maps[0];map.zoom=10;map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);
  map.getBounds=()=>({getWest:()=>2,getEast:()=>3,getSouth:()=>48,getNorth:()=>49});map.handlers['style.load']();
  map.handlers.error({sourceId:'stations',coord:{canonical:{z:10,x:518,y:352}},error:{status:403,message:'HTTP 403'}});
  const ids=stationFallbackModule.STATION_FALLBACK_IDS,status=window.document.getElementById('map-status');
  assert.match(status.textContent,/station data unavailable/);
  map.zoom=11;map.handlers.moveend();
  map.handlers.sourcedata({sourceId:'stations',tile:{state:'loaded',tileID:{canonical:{z:11,x:1036,y:704}}},isSourceLoaded:true});await tick();
  for(const id of ids)assert.equal(map.getLayoutProperty(id,'visibility'),'none');
  assert.equal(status.classList.contains('error'),false);
  map.zoom=10;map.handlers.moveend();assert.equal(status.classList.contains('error'),false,'old parent does not resurrect');
 }finally{maps[0].handlers.remove();dom.window.close();}
});

for(const inventory of [false,true])test(`late coordinate-only station error cannot replace healthy zoom selection (inventory ${inventory})`,async()=>{
 const {dom,maps,window}=await start({search:'?mode=infrastructure&stations=1'});
 try{
  const map=maps[0];map.zoom=11;map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);
  map.getBounds=()=>({getWest:()=>2,getEast:()=>3,getSouth:()=>48,getNorth:()=>49});map.handlers['style.load']();
  const healthy={state:'loaded',tileID:{canonical:{z:11,x:1036,y:704}}};
  if(inventory)map.style={tileManagers:{stations:{getSource:()=>map.getSource('stations'),getIds:()=>[0],getTileByID:()=>healthy}}};
  map.handlers.sourcedata({sourceId:'stations',tile:healthy,isSourceLoaded:true});
  const late=()=>map.handlers.error({sourceId:'stations',coord:{canonical:{z:10,x:518,y:352}},error:{status:403,message:'HTTP 403'}});
  late();await tick();
  const status=window.document.getElementById('map-status');
  for(const id of stationFallbackModule.STATION_FALLBACK_IDS)assert.equal(map.getLayoutProperty(id,'visibility'),'none');
  assert.equal(status.classList.contains('error'),false);
  map.handlers.error({sourceId:'stations',error:{status:403,message:'metadata HTTP 403'}});
  late();await tick();
  assert.match(status.textContent,/station data unavailable/,'obsolete tile cannot clear a separate metadata failure');
 }finally{maps[0].handlers.remove();dom.window.close();}
});

for(const [mode,source] of [['owner','ownerLow'],['axle','axleLow']])test(`${mode} low-zoom HTTP 403 remains an ORM railway outage`,async()=>{
 const {dom,maps,window}=await start({search:`?mode=${mode}&stations=0`});
 try{
  const map=maps[0];map.zoom=6;map.handlers['style.load']();
  map.handlers.error({sourceId:source,error:{status:403,message:'HTTP 403'}});
  const status=window.document.getElementById('map-status');
  assert.match(status.textContent,/OpenRailwayMap railway data unavailable/);
  assert.doesNotMatch(status.textContent,/Retrying|Some map data/,'nonretryable failure retains the provider identity');
  assert.equal(status.classList.contains('error'),true);
 }finally{maps[0].handlers.remove();dom.window.close();}
});
for(const options of [{metadata:false},{stationProtocol:false}])test(`curated dots survive an unavailable name dependency: ${Object.keys(options)[0]}`,async()=>{
 const h=await deferredHubHarness({tier:3,...options});
 try{
  assert.ok(h.point(),'local geometry does not require provider metadata or name protocols');
  assert.equal(h.point().properties.atlas_name,'');assert.equal(h.pending.length,0);
 }finally{h.dom.window.close();}
});
test('a selected deferred dot is named when missing provider metadata later becomes available',async()=>{
 const h=await deferredHubHarness({metadata:false});
 try{
  assert.ok(h.point());h.click();for(let i=0;i<5;i++)await tick();
  assert.equal(h.pending.length,0,'selection cannot request a nonexistent tile template');
  h.stationSource.tiles=['atlasstation://en/https://tiles.test/stations/{z}/{x}/{y}'];
  h.map.handlers.sourcedata({sourceId:'stations',sourceDataType:'metadata'});
  for(let i=0;i<50&&!h.pending.length;i++)await tick();
  assert.equal(h.pending.length,1,'metadata recovery names only the selected deferred station');
  h.pending[0].resolve(providerHubTile(h.hub,'en'));for(let i=0;i<50&&!h.departures.some(s=>s.names.includes('Provider hub (en)'));i++)await tick();
  assert.equal(h.window.document.querySelector('#detail-content h2').textContent,'Provider hub (en)');
 }finally{h.dom.window.close();}
});
test('curated locations publish before an eligible provider name request settles',async()=>{
 const h=await deferredHubHarness({tier:3});
 try{
  assert.ok(h.point(),'an unresolved name must not suppress its dot');
  assert.equal(h.point().properties.atlas_name,'');
  assert.equal(h.pending.length,1,'only the current tile is requested initially');
  h.pending[0].resolve(providerHubTile(h.hub,'en'));
  for(let i=0;i<50&&!h.point().properties.atlas_name;i++)await tick();
  assert.equal(h.point().properties.atlas_name,'Provider hub (en)');
 }finally{h.dom.window.close();}
});
test('curated station updates keep unchanged geometry and names on the worker',async()=>{
 const h=await deferredHubHarness({tier:3});
 try{
  const {map}=h, source=map.getSource('stationMajor'), setData=source.setData, writes=[];
  source.setData=data=>{writes.push(data);return setData(data);};
  const move=async()=>{map.handlers.moveend();await tick();await tick();};
  await move();
  assert.equal(writes.length,0,'moving with the same unnamed location does not restart parsing');
  h.pending[0].resolve(providerHubTile(h.hub,'en'));
  for(let i=0;i<50&&!h.point().properties.atlas_name;i++)await tick();
  assert.equal(h.point().properties.atlas_name,'Provider hub (en)');
  assert.equal(writes.length,1,'only the resolved name changes the source');
  await move();await move();
  assert.equal(writes.length,1,'cached names are unchanged through both phases');
  const select=h.window.document.getElementById('language');
  select.value='fr';select.dispatchEvent(new h.window.Event('change'));
  for(let i=0;i<50&&!h.pending.some(p=>p.language==='fr');i++)await tick();
  assert.equal(h.point().properties.atlas_name,'','the previous language is not reused');
  h.pending.find(p=>p.language==='fr').resolve(providerHubTile(h.hub,'fr'));
  for(let i=0;i<50&&!h.point().properties.atlas_name;i++)await tick();
  assert.equal(h.point().properties.atlas_name,'Provider hub (fr)');
  assert.equal(writes.length,3);
 }finally{h.dom.window.close();}
});
test('curated station updates repopulate replaced or failed sources',async()=>{
 const h=await deferredHubHarness();
 try{
  const {map}=h, applied=[];
  const move=async()=>{map.handlers.moveend();await tick();await tick();};
  // A replacement WebGL source must implement the real MapLibre source-level
  // asynchronous acknowledgement contract, not only its setData method.
  const replacement=({throwFirst=false}={})=>{
   const listeners=new Map();let busy=false,attempts=0;
   const source={loaded:()=>!busy,on(name,fn){(listeners.get(name)??listeners.set(name,new Set()).get(name)).add(fn);},
    off(name,fn){listeners.get(name)?.delete(fn);},
    setData(data){assert.equal(busy,false);attempts++;if(throwFirst&&attempts===1)throw Error('synthetic synchronous rejection');
      applied.push(data);busy=true;},
    settle(ok){assert.equal(busy,true);busy=false;const name=ok?'data':'error';
      for(const fn of listeners.get(name)??[])fn(ok?{dataType:'source',sourceDataType:'content'}:{dataType:'source',error:Error('synthetic worker rejection')});},
    attempts:()=>attempts};
   return map.sources.stationMajor=source;
  };
  const first=replacement();
  await move();await move();
  assert.equal(applied.length,1);
  assert.equal(applied[0].features[0].id,h.hub.id);
  first.settle(false);
  await move();await move();
  assert.equal(applied.length,2,'same payload is retried after source-level worker rejection');
  first.settle(true);await move();await move();
  assert.equal(applied.length,2,'confirmed payload is not sent again');
  const second=replacement({throwFirst:true});
  await move();await move();await move();
  assert.equal(second.attempts(),2,'a synchronous failure leaves the replacement eligible for retry');
  second.settle(true);await move();
  assert.equal(second.attempts(),2);
 }finally{h.dom.window.close();}
});
test('curated station reload retires only a superseded tile controller',async()=>{
 const h=await deferredHubHarness();
 try{
  const {map}=h, next=new AbortController(), result=Promise.resolve(), tile={}, other={abortController:new AbortController()};
  delete map.sources.stationMajor;const source=map.getSource('stationMajor');source.loadTile=function(current,replace){
   assert.equal(this,source);
   if(replace)current.abortController=next;
   return result;
  };
  map.handlers.moveend();await tick();await tick();
  const guarded=source.loadTile;
  map.handlers.moveend();await tick();
  assert.equal(source.loadTile,guarded,'one guard per source');
  const prior=tile.abortController=new AbortController();
  assert.equal(source.loadTile(other,false),result);
  assert.equal(source.loadTile(tile,false),result);
  assert.equal(prior.signal.aborted,false);
  assert.equal(source.loadTile(tile,true),result);
  assert.equal(prior.signal.aborted,true);
  assert.equal(next.signal.aborted,false);
  assert.equal(other.abortController.signal.aborted,false);
 }finally{h.dom.window.close();}
});

test('opening a deferred curated dot loads its provider name and refreshes name-based departure matching',async()=>{
 const h=await deferredHubHarness();
 try{
  assert.ok(h.point());assert.equal(h.pending.length,0,'below-tier hubs have no bulk name request');
  h.click();h.click();
  for(let i=0;i<50&&!h.pending.length;i++)await tick();
  assert.equal(h.pending.length,1,'repeated selection shares the provider tile promise');
  assert.match(h.window.document.querySelector('#detail-content h2').textContent,/Unnamed station/);
  h.pending[0].resolve(providerHubTile(h.hub,'en'));
  for(let i=0;i<50&&!h.departures.some(s=>s.names.includes('Provider hub (en)'));i++)await tick();
  assert.equal(h.window.document.querySelector('#detail-content h2').textContent,'Provider hub (en)');
  assert.ok(h.departures.some(s=>s.names.includes('Provider hub (en)')),'the unnamed cached board cannot mask named matching');
  assert.equal(h.pending.length,1,'selecting one dot does not name the rest of the world');
 }finally{h.dom.window.close();}
});
test('failed selected-hub lookups stay bounded and preserve the anonymous point',async()=>{
 const h=await deferredHubHarness();
 try{
  h.click();
  for(let index=0;index<5;index++){
   for(let i=0;i<50&&h.pending.length<=index;i++)await tick();
   assert.ok(h.pending[index],`candidate ${index+1} requested`);
   h.pending[index].reject(new Error('synthetic unavailable tile'));
  }
  for(let i=0;i<10;i++)await tick();
  assert.equal(h.pending.length,5,'one z8 tile and four neighbours, never an overview fan-out');
  assert.ok(h.point());assert.equal(h.point().properties.atlas_name,'');
  assert.equal(h.window.document.querySelector('#detail-content h2').textContent,'Unnamed station');
 }finally{h.dom.window.close();}
});
for(const action of ['close','select another station'])test(`a deferred curated name cannot overwrite the panel after ${action}`,async()=>{
 const h=await deferredHubHarness();
 try{
  h.click();for(let i=0;i<50&&!h.pending.length;i++)await tick();
  if(action==='close')h.window.document.getElementById('details-close').click();
  else{
   h.map.rendered=[{source:'stations',layer:{id:'station-stations-dots'},properties:{id:'node-999',name:'Other station'},geometry:{type:'Point',coordinates:[1,2]}}];
   h.map.handlers.click({point:{x:500,y:400},lngLat:{lng:1,lat:2}});
  }
  h.pending[0].resolve(providerHubTile(h.hub,'en'));for(let i=0;i<10;i++)await tick();
  if(action==='close')assert.equal(h.window.document.getElementById('details').hidden,true);
  else assert.equal(h.window.document.querySelector('#detail-content h2').textContent,'Other station');
  assert.equal(h.departures.some(s=>s.names.includes('Provider hub (en)')),false,'stale completion must not start a new board');
 }finally{h.dom.window.close();}
});
test('an open deferred hub follows the newest language and ignores its older pending name',async()=>{
 const h=await deferredHubHarness();
 try{
  h.click();for(let i=0;i<50&&!h.pending.length;i++)await tick();
  const select=h.window.document.getElementById('language');select.value='fr';select.dispatchEvent(new h.window.Event('change'));
  for(let i=0;i<50&&!h.pending.some(p=>p.language==='fr');i++)await tick();
  const french=h.pending.find(p=>p.language==='fr');assert.ok(french);
  french.resolve(providerHubTile(h.hub,'fr'));for(let i=0;i<50&&!h.departures.some(s=>s.names.includes('Provider hub (fr)'));i++)await tick();
  h.pending.find(p=>p.language==='en').resolve(providerHubTile(h.hub,'en'));for(let i=0;i<10;i++)await tick();
  assert.equal(h.window.document.querySelector('#detail-content h2').textContent,'Provider hub (fr)');
  assert.equal(h.departures.some(s=>s.names.includes('Provider hub (en)')),false);
 }finally{h.dom.window.close();}
});

test('stored service routes share rare Han glyph loads without retaining obsolete tiles',async()=>{
 const tile=name=>{const result=encodeTile.fromGeojsonVt({service_routes:{features:[{type:2,id:1,tags:{name,trains:268439664},geometry:[[[0,0],[4096,4096]]]}]}},{version:2});return result.buffer.slice(result.byteOffset,result.byteOffset+result.byteLength);};
 const tiles={'8/1/1':tile('\u{2A700}線'),'8/1/2':tile('Plain line')};
 const fetcher=async url=>{url=String(url);
  if(url.includes('rare-han-v1/index.json'))return {ok:true,status:200,json:async()=>({blocks:[0x2a7]})};
  if(url.includes('service-routes/index.json'))return {ok:true,status:200,json:async()=>({tiles:Object.keys(tiles)})};
  const key=/service-routes\/(\d+\/\d+\/\d+)\.pbf\.gz/.exec(url)?.[1];
  if(key)return {ok:true,status:200,arrayBuffer:async()=>tiles[key].slice(0)};
  return {ok:true,status:200,json:async()=>structuredClone(style)};};
 const {dom,maps,fonts}=await start({fetcher,fontFaces:true});
 try{
  for(let i=0;i<100&&!maps.protocols.servicetiles;i++)await new Promise(r=>setTimeout(r,0));
  const plain=await maps.protocols.servicetiles({url:'servicetiles://8/1/2'},new AbortController());
  assert.ok(plain.data.byteLength>0);assert.equal(fonts.filter(f=>/rare-han/.test(f.url)).length,0,'a number whose bytes look like UTF-8 loads nothing');
  const controller=new AbortController(),request={url:'servicetiles://8/1/1'};
  let done=false,obsolete;
  const cancelled=maps.protocols.servicetiles(request,controller).then(()=>{obsolete='delivered';},error=>{obsolete=error;});
  const pending=maps.protocols.servicetiles(request,new AbortController()).then(r=>{done=true;return r;});
  const slice=()=>fonts.find(f=>/rare-han-v1\/2a7\.woff2/.test(f.url));
  for(let i=0;i<100&&!slice();i++)await new Promise(r=>setTimeout(r,0));
  assert.ok(slice(),'the route name requests its slice');assert.equal(done,false,'the tile waits for it');
  controller.abort();
  await new Promise(r=>setImmediate(r));
  assert.equal(obsolete,controller.signal.reason,'the app protocol cancelled before the font settled');
  assert.equal(done,false,'the current tile still needs the same font');
  assert.equal(fonts.filter(f=>/rare-han-v1\/2a7\.woff2/.test(f.url)).length,1);
  slice().finish();
  assert.ok((await pending).data.byteLength>0);
  await cancelled;
 }finally{dom.window.close();}
});

test('the rollback entry still reports a renderer initialization failure', async () => {
  const {dom,window,errors} = await start({failWebGL:true,rollbackEntry:true});
  try {
    assert.equal(errors.length,1);
    assert.match(window.document.getElementById('map-status').textContent,/could not start WebGL/);
    assert.equal(window.document.body.dataset.mapReady,undefined);
  } finally {dom.window.close();}
});


test('external link labels and destinations survive station identification without a symbol font', async () => {
  const {dom,window,maps,errors}=await start();
  try {
    const map=maps[0],doc=window.document;
    const links=[...doc.querySelectorAll('a.external-link')].map(a=>[a.textContent,a.href]);
    assert.deepEqual(links,[
      ['Create read token on GitHub','https://github.com/settings/tokens/new?description=Railway+Atlas+Admin+(10671435.xyz)&scopes=public_repo'],
      ['Source code & report a problem','https://github.com/c933103/openrailwaystyle']
    ]);
    map.handlers['style.load']();map.zoom=14;
    const station={kind:'station',source:'stations',sourceLayer:'standard_railway_text_stations',
      layer:{id:'station-detail-large-names'},properties:{osm_id:991,name:'Test',station_size:'large',state:'present'},
      geometry:{type:'Point',coordinates:[1,2]}};
    map.rendered=[station];
    map.handlers.click({point:{x:500,y:400},lngLat:{lng:1,lat:2}});
    const link=doc.querySelector('#detail-content .osm-link.external-link');
    assert.equal(link.textContent,'View location on OpenStreetMap');
    assert.equal(link.href,'https://www.openstreetmap.org/?mlat=2&mlon=1#map=17/2/1');
    link.focus();
    map.sourceFeatures=[{...station,properties:{id:'way-991'}}];
    map.fire('sourcedata',{sourceId:'stations',tile:{}});
    assert.equal(link.textContent,'Open this way on OpenStreetMap');
    assert.equal(link.href,'https://www.openstreetmap.org/way/991');
    assert.equal(doc.activeElement,link);
    assert.deepEqual(errors,[]);
  } finally {dom.window.close();}
});

test('station inspection finds nearby interchanges and facility inspection avoids railway fields', async () => {
  const {dom,window,maps,errors}=await start();
  try {
    assert.deepEqual(errors,[]);const map=maps[0];map.handlers['style.load']();map.zoom=14;
    const station={source:'stations',sourceLayer:'standard_railway_text_stations',layer:{id:'station-detail-large-names'},properties:{name:'Central',station_size:'large',state:'present'},geometry:{type:'Point',coordinates:[0,0]}};
    const bus={id:123,source:'openmaptiles',sourceLayer:'poi',layer:{id:'context-transport-bus-label'},properties:{name:'Central Bus Interchange',class:'bus',subclass:'bus_station'},geometry:{type:'Point',coordinates:[0.001,0]}};
    const buffer={...bus,tile:{z:14,x:8191,y:8192},properties:{...bus.properties,name:'Buffer name'}};
    const owner={...bus,tile:{z:14,x:8192,y:8192}};
    map.sourceFeatures=[buffer,owner,owner];map.rendered=[station];
    map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
    const nearby=window.document.getElementById('nearby-transport');
    assert.match(nearby.textContent,/Central Bus Interchange/);
    assert.doesNotMatch(nearby.textContent,/Buffer name/);
    assert.match(nearby.textContent,/110 m/);
    assert.match(nearby.textContent,/not verified/);
    assert.equal(nearby.querySelectorAll('li').length,1);
    await new Promise(resolve => setTimeout(resolve, 0));
    const board = window.document.querySelector('#detail-content .departures');
    assert.match(board.textContent, /No matching rail timetable stop was found within 400 m/);
    assert.match(board.querySelector('.departure-links a').href, /^https:\/\/api\.transitous\.org\/\?fromPlace=/);
    assert.deepEqual([...board.querySelectorAll('.departure-links a.external-link')].map(a=>[a.textContent,a.href]),[
      ['Journey from here','https://api.transitous.org/?fromPlace=0%2C0&fromName=Central'],
      ['Journey to here','https://api.transitous.org/?toPlace=0%2C0&toName=Central']
    ]);
    assert.equal([...board.querySelectorAll('a')].at(-1).href, 'https://transitous.org/sources/');
    map.rendered=[bus];map.handlers.click({point:{x:500,y:400},lngLat:{lng:0.001,lat:0}});
    const detail=window.document.getElementById('detail-content');
    assert.match(detail.textContent,/TRANSPORT FACILITY/);
    assert.doesNotMatch(detail.textContent,/Speed|Not recorded|RAILWAY INFRASTRUCTURE/);
    assert.equal(errors.length,0);
  } finally {dom.window.close();}
});

test('parallel tracks use actual line hits, then the nearest segment in the clicked world copy',async()=>{
  const {dom,window,maps,errors}=await start({search:'?mode=infrastructure&language=en&stations=0'});
  try {
    const map=maps[0];map.handlers['style.load']();map.zoom=15;
    const id='infrastructure-street-running';
    const street=(osm_id,coordinates,type='LineString')=>({source:'streetRunning',sourceLayer:'street_running',
      layer:{id},properties:{osm_id,evidence:'Shared roadway'},geometry:{type,coordinates}});
    const line=x=>[[x,0],[x,2]], a=street(10,line(179.9997)),b=street(20,line(-179.9999));
    // The second part is nearest. Do not join separate fragments across
    // the click, extend a clipped line past its endpoint or measure vertices alone.
    const multi=street(30,[line(179.9995),line(-179.9998)],'MultiLineString');
    const gap=street(40,[[[-179.9999,0],[-179.9999,0.999]], [[-179.9999,1.001],[-179.9999,2]]],'MultiLineString');
    const tie=street(50,line(-179.9999)), degenerate=street(60,[[-179.9999,1],[-179.9999,1]]);
    const event={point:{x:500,y:400},lngLat:{lng:180.0001,lat:1}};
    map.project=([lng,lat])=>({x:500+(lng-180.0001)*10000,y:400+(lat-1)*10000});
    const query=map.queryRenderedFeatures.bind(map);
    let exact,exactCalls=0;
    map.queryRenderedFeatures=(p,options)=>{
      if(p?.[0]===500&&p[1]===400&&options.layers.includes(id)){
        assert.deepEqual([...options.layers],[id]);exactCalls++;return exact;
      }
      return query(p,options);
    };
    const select=(hits,underCursor,way)=>{
      map.rendered=hits;exact=underCursor;
      map.handlers.click(event);
      assert.equal(window.document.querySelector('#detail-content a').href,'https://www.openstreetmap.org/way/'+way);
    };
    select([a,b],[a,b],20);
    select([a,b],[],20);
    select([b,a],[a],10);
    select([a,multi],[a,multi],30);
    select([gap,degenerate,a],[],10);
    select([b,tie],[b,tie],20);
    select([tie,b],[tie,b],50);
    const other={...b,layer:{id:'infrastructure-tracks'},source:'railway'};
    select([a,other],[other],10);
    select([a],[],10);
    for(const property of ['line-offset','line-translate']){
      map.getPaintProperty=(_,key)=>key===property?5:undefined;
      select([a,b],[a,b],10);
    }
    assert.equal(exactCalls,7,'other layers, single hits and displaced strokes do not need an extra query');
    assert.deepEqual(errors,[]);
  } finally {dom.window.close();}
});

test('a crossing and the tracks underneath stay individually selectable across redraws',async()=>{
  const {dom,window,maps,errors}=await start({search:'?mode=infrastructure&language=en&stations=0'});
  try {
    const map=maps[0], doc=window.document;
    map.handlers['style.load']();map.zoom=13;
    map.project=([lng,lat])=>({x:500+(lng-180.0001)*10000,y:400+(lat-1)*10000});
    const event={point:{x:500,y:400},lngLat:{lng:180.0001,lat:1}};
    const crossing={source:'crossingsDetail',sourceLayer:'level_crossings',layer:{id:'infrastructure-crossing-marks'},
      id:777,properties:{kind:'road',ref:'A7'},geometry:{type:'Point',coordinates:[-179.9999,1]}};
    const way=(id,x)=>({source:'railway',sourceLayer:'railway_line_high',layer:{id:'infrastructure-tracks'},
      properties:{id:'way-'+id,feature:'rail',state:'present',name:'Track '+id,'name:fr':'Voie '+id},
      geometry:{type:'LineString',coordinates:[[x,0],[x,2]]}});
    const near=way(125,-179.9999), far=way(123,179.9997);
    const panel=doc.getElementById('detail-content');
    const menu=()=>panel.querySelector('.object-choices select');
    const link=()=>panel.querySelector('a[href*="openstreetmap.org/"]')?.href;
    const choose=i=>{
      const select=menu();
      select.selectedIndex=i;
      select.dispatchEvent(new window.Event('change'));
      assert.equal(menu().selectedIndex,i);
      assert.equal(doc.activeElement,menu());
    };
    for (const others of [[far,near],[near,far]]) {
      map.rendered=[crossing,...others,{...near}];
      map.handlers.click(event);
      assert.equal(link(),'https://www.openstreetmap.org/node/777');
      assert.equal(menu().options.length,3);
      assert.match(menu().options[1].text,/Way 125/);
      choose(1);
      assert.equal(link(),'https://www.openstreetmap.org/way/125');
      const language=doc.getElementById('language');
      language.value='fr';language.dispatchEvent(new window.Event('change'));await tick();
      assert.equal(menu().selectedIndex,1);
      assert.match(menu().options[1].text,/Voie 125/);
      choose(2);
      assert.equal(link(),'https://www.openstreetmap.org/way/123');
      choose(0);
      assert.equal(link(),'https://www.openstreetmap.org/node/777');
    }
    // Only the search margin reaches the icon. Canvas would hit the
    // line only. A padded point must not capture a direct track click.
    const query=map.queryRenderedFeatures.bind(map);
    map.queryRenderedFeatures=(p,opts)=>p?.[0]===500&&p[1]===400?[near]:query(p,opts);
    map.rendered=[{...crossing,layer:{...crossing.layer,type:'symbol'}},near];
    map.handlers.click(event);
    assert.equal(menu(),null);
    assert.equal(link(),'https://www.openstreetmap.org/way/125');
    map.queryRenderedFeatures=query;
    map.rendered=[near];map.handlers.click(event);
    assert.equal(menu(),null);
    assert.equal(link(),'https://www.openstreetmap.org/way/125');
    // The crossing tile may arrive after the first track frame or a
    // renderer handoff. Keep the evidence and update only the choices.
    const heading=panel.querySelector('h2');
    map.rendered=[crossing,near];map.handlers.idle();
    assert.equal(menu().options.length,2);
    assert.match(menu().selectedOptions[0].text,/Way 125/);
    assert.equal(panel.querySelector('h2'),heading);
    menu().focus();
    map.rendered=[crossing,far,near];map.handlers.idle();
    assert.equal(menu().options.length,3);
    assert.equal(doc.activeElement,menu());
    assert.equal(link(),'https://www.openstreetmap.org/way/125');
    doc.getElementById('details-close').click();
    map.handlers.idle();
    assert.equal(doc.getElementById('details').hidden,true);
    assert.deepEqual(errors,[]);
  } finally {dom.window.close();}
});

test('overlapping crossing markers select the clicked node before padded neighbours in each world copy',async()=>{
  const {dom,window,maps,errors}=await start({search:'?mode=infrastructure&language=en&stations=0'});
  try {
    const map=maps[0];map.handlers['style.load']();map.zoom=13;
    const crossing=(id,x,kind='road')=>({source:'crossingsDetail',sourceLayer:'level_crossings',
      layer:{id:'infrastructure-crossing-marks'},id,properties:{kind,ref:String(id)},
      geometry:{type:'Point',coordinates:[x,1]}});
    const a=crossing(10,179.9998), b=crossing(20,-179.9999,'foot'), d=crossing(30,-179.9999);
    const event={point:{x:500,y:400},lngLat:{lng:180.0001,lat:1}};
    map.project=([lng,lat])=>({x:500+(lng-180.0001)*10000,y:400+(lat-1)*10000});
    const query=map.queryRenderedFeatures.bind(map);
    let exact,exactCalls=0;
    map.queryRenderedFeatures=(p,options)=>{
      if(p?.[0]===500&&p[1]===400&&options.layers.includes('infrastructure-crossing-marks')){
        exactCalls++;return exact;
      }
      return query(p,options);
    };
    const select=(hits,underCursor,id)=>{
      map.rendered=hits;exact=underCursor;
      map.handlers.click(event);
      const panel=window.document.querySelector('#detail-content');
      assert.equal(panel.querySelector('a').href,'https://www.openstreetmap.org/node/'+id);
    };
    select([a,b],[a,b],20);
    select([a,b],[],20);
    select([b,a],[a],10);
    select([b,d],[b,d],20);
    select([d,b],[d,b],30);
    select([a],[],10);
    assert.equal(exactCalls,5,'a single point needs no extra hit query');
    assert.deepEqual(errors,[]);
  } finally {dom.window.close();}
});

test('nearer equal-priority signals and exits win while station and infrastructure priorities hold',async()=>{
  const {dom,window,maps,errors}=await start({search:'?mode=infrastructure&language=en&stations=1'});
  try {
    const map=maps[0];map.handlers['style.load']();map.zoom=19;
    const node=(source,sourceLayer,id,properties,x)=>({source,sourceLayer,layer:{id},properties,geometry:{type:'Point',coordinates:[x,0]}});
    const signal=node('railwaySignals','railway_signals','infrastructure-signal-points',{id:123,railway:'signal',ref:'S12'},0.00004);
    const exit=node('stationEntrances','standard_station_entrances','infrastructure-entrance-points',{id:456,label:'Exit A8'},0.00001);
    const station=node('stations','standard_railway_text_stations','station-detail-large-names',{name:'Central',station_size:'large',state:'present'},0);
    const context=node('openmaptiles','poi','context-transport-bus-label',{name:'Nearby bus',class:'bus',subclass:'bus_station'},0);
    const pick=(x,features)=>{
      map.project=([lng])=>({x:500+(lng-x)*100000,y:400});
      map.rendered=features;
      map.handlers.click({point:{x:500,y:400},lngLat:{lng:x,lat:0}});
      return window.document.querySelector('#detail-content h2').textContent;
    };
    assert.match(pick(0,[signal,exit,station]),/Exit A8/);
    assert.match(pick(0.00004,[exit,station,signal]),/Signal S12/);
    assert.match(pick(0,[context,station]),/Central/);
    assert.match(pick(0,[context,station,signal]),/Signal S12/);
    assert.deepEqual(errors,[]);
  } finally {dom.window.close();}
});

test('museum and theatre context does not offer a pointer or intercept railway inspection',async()=>{
  const {dom,window,maps}=await start();
  try {
    const map=maps[0];map.handlers['style.load']();map.zoom=14;map.isMoving=()=>false;
    window.cancelAnimationFrame=()=>{};window.requestAnimationFrame=callback=>{callback();return 1;};
    const point=(layer,properties)=>({source:'openmaptiles',sourceLayer:'poi',layer:{id:layer},properties,geometry:{type:'Point',coordinates:[0,0]}});
    const event={point:{x:500,y:400},lngLat:{lng:0,lat:0},originalEvent:{buttons:0}};
    for (const subclass of ['museum','theatre']) {
      map.rendered=[point('context-destinations-culture-label',{name:`Test ${subclass}`,subclass})];
      map.handlers.mousemove(event);
      assert.equal(map.getCanvas().style.cursor,'',subclass);
      map.handlers.click(event);
      assert.equal(window.document.getElementById('details').hidden,true,subclass);
    }
    const station={source:'stations',sourceLayer:'standard_railway_text_stations',layer:{id:'station-detail-large-names'},properties:{name:'Station beneath theatre',station_size:'large',state:'present'},geometry:{type:'Point',coordinates:[0,0]}};
    map.rendered=[point('context-destinations-culture-label',{name:'Theatre',subclass:'theatre'}),station];
    map.handlers.click(event);
    assert.match(window.document.getElementById('detail-content').textContent,/Station beneath theatre/);
    const bus=point('context-transport-bus-label',{name:'Bus interchange',class:'bus',subclass:'bus_station'});
    map.rendered=[bus];map.handlers.mousemove(event);
    assert.equal(map.getCanvas().style.cursor,'pointer');
    map.handlers.click(event);
    assert.match(window.document.getElementById('detail-content').textContent,/TRANSPORT FACILITY/);
  } finally {dom.window.close();}
});

test('concurrent train-control systems use compact names with complete hover and native expandable descriptions',async()=>{
  const {dom,window,maps,errors}=await start({search:'?mode=control'});
  try {
    const map=maps[0];map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);
    map.handlers['style.load']();map.zoom=18;
    const codes=['etcs_2','lzb','pzb'];
    const feature={source:'railway',sourceLayer:'railway',layer:{id:'control-tracks'},properties:{name:'Shared protection systems',state:'present',train_protection0:'etcs_2',train_protection1:'lzb',train_protection2:'pzb',train_protection:'etcs_2;lzb;pzb;etcs_2'},geometry:{type:'LineString',coordinates:[[0,0],[0.001,0]]}};
    map.rendered=[feature];
    map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
    map.handlers.moveend();await new Promise(resolve=>setTimeout(resolve,300));
    for (const container of [window.document.getElementById('detail-content'),window.document.getElementById('legend')]) {
      const labels=[...container.querySelectorAll('details.system-label')];
      assert.equal(labels.length,3,'all concurrent systems appear once despite repeated tags');
      assert.deepEqual(labels.map(label=>label.querySelector('summary').textContent).sort(),['ETCS L2','LZB','PZB'].sort());
      for (const code of codes) {
        const system=model.trainProtection(code),label=labels.find(label=>label.querySelector('summary').textContent===model.trainProtectionShort(code));
        const summary=label.querySelector('summary'),description=[system[1],model.CONTROL_LEVELS[system[3]],model.CONTROL_FAMILIES[system[2]].note].join(' · ');
        assert.equal(label.open,false,'full descriptions start collapsed');
        assert.equal(summary.title,description,'hover includes the complete name, level and compatibility explanation');
        assert.equal(label.querySelector('.system-description').textContent,description);
        assert.ok(label instanceof window.HTMLDetailsElement,'native details/summary keeps tap and keyboard access');
        summary.click();assert.equal(label.open,true,'tapping the summary exposes its description');
        summary.click();assert.equal(label.open,false);
      }
    }
    const inspect = properties => {
      map.rendered=[{...feature,properties:{name:'Evidence test',state:'present',...properties}}];
      map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
      return window.document.getElementById('detail-content');
    };
    let detail=inspect({train_protection0:'atc',train_protection1:'atp',train_protection2:'yes',train_protection_conflicts:'lzb'});
    assert.deepEqual([...detail.querySelectorAll('details.system-label summary')].map(el=>el.textContent),['ATC','ATP']);
    assert.match(detail.textContent,/Conflicting protection tagsLZB/);
    detail=inspect({train_protection0:'Yes'});
    assert.equal(detail.querySelector('details.system-label summary').textContent,'System unspecified');
    assert.match(detail.textContent,/without naming a system/);
    detail=inspect({train_protection0:'NO',train_protection1:'pzb'});
    assert.match(detail.textContent,/Conflicting protection tagsPZB/);
    assert.equal(detail.querySelectorAll('details.system-label').length,0);
    detail=inspect({train_protection0:'aws',train_protection_stages:JSON.stringify({
      'construction:railway:etcs':'2','proposed:railway:lzb':'no;yes','planned:railway:cbtc':'sto',
      'disused:railway:train_protection':'<b>test</b>',
    })});
    assert.match(detail.textContent,/Train protectionAWS/);
    assert.match(detail.textContent,/Protection being builtETCS L2/);
    assert.match(detail.textContent,/Construction tagsrailway:etcs=2/);
    assert.match(detail.textContent,/Planned protectionCBTC/);
    assert.match(detail.textContent,/Proposed conflictsLZB/);
    assert.match(detail.textContent,/Disused tagsrailway:train_protection=<b>test<\/b>/);
    assert.equal(detail.querySelector('.system-label b'),null);
    detail=inspect({train_protection_construction:'etcs_2'});
    assert.match(detail.textContent,/Protection being builtETCS L2/);
    assert.doesNotMatch(detail.textContent,/Disused tags/);
    detail=inspect({provider_protection_negative:'none',train_protection_construction:'etcs_2'});
    assert.match(detail.textContent,/Train protectionUnknown.*“none”.*one system/);
    assert.match(detail.textContent,/Protection being builtETCS L2/);
    assert.doesNotMatch(detail.textContent,/No train protection/);
    detail=inspect({train_protection0:'pzb',provider_construction_negative:'none'});
    assert.match(detail.textContent,/Train protectionPZB/);
    assert.match(detail.textContent,/Protection being builtUnknown.*“none”.*one system/);
    detail=inspect({train_protection0:'none',train_protection:'no'});
    assert.match(detail.textContent,/No train protection/);
    assert.doesNotMatch(detail.textContent,/one system/);
    assert.match(window.document.getElementById('legend').textContent,/one system/);
    detail=inspect({train_protection0:'ktcs',ktcs_variants:'1;2',train_protection1:'kavach',train_protection_construction:'ktcs_m'});
    assert.match(detail.textContent,/Recorded KTCS variants1;2/);
    assert.match(detail.textContent,/Kavach.*Indian Railways/);
    assert.match(detail.textContent,/Protection being builtKTCS-M/);
    assert.doesNotMatch(detail.textContent,/No automatic protection|Radio-based movement authority|classification is not available/i);
    detail=inspect({train_protection0:'ktcs_2',train_protection1:'ktcs_1'});
    assert.match(detail.textContent,/KTCS-2.*combined levels 1 and 2/);
    assert.match(detail.textContent,/KTCS-1/);
    assert.doesNotMatch(detail.textContent,/No automatic protection/);
    detail=inspect({train_protection0:'etcs',train_protection1:'ctcs'});
    assert.doesNotMatch(detail.textContent,/Spot transmission with speed supervision/);
    detail=inspect({train_protection0:'etms',train_protection1:'twc',train_protection2:'tcb'});
    assert.match(detail.textContent,/Train protectionI-ETMS/);
    assert.match(detail.textContent,/Operating methodTWCTrack warrant control/);
    assert.match(detail.textContent,/TCBTrack circuit block/);
    assert.doesNotMatch(detail.textContent,/No (automatic|train) protection/i);
    detail=inspect({train_protection0:'twc',train_protection:'twc;none'});
    assert.match(detail.textContent,/Train protectionnoneNo train protection/);
    assert.match(detail.textContent,/Operating methodTWC/);
    detail=inspect({train_protection0:'twc',train_protection_construction:'tcb'});
    const titles=[...detail.querySelectorAll('dt')].map(el=>el.textContent);
    assert.ok(!titles.includes('Train protection') && !titles.includes('Protection being built'));
    assert.doesNotMatch(detail.textContent,/No automatic protection|No train protection/i);
    assert.match(detail.textContent,/Operating methodTWC/);
    assert.match(detail.textContent,/Construction operating methodTCB/);
    detail=inspect({train_protection0:'etms',train_protection_conflicts:'tcb;lzb'});
    assert.match(detail.textContent,/Conflicting operating method tagsTCB/);
    assert.match(detail.textContent,/Conflicting protection tagsLZB/);
    assert.equal(errors.length,0);
  } finally {dom.window.close();}
});

test('railway energy supplies download once at facility zoom and relocalize existing data on language changes',async()=>{
  const requests=[],collection={type:'FeatureCollection',features:[{type:'Feature',id:'node-91',properties:{power_kind:'fuel',name:'Local railway depot','name:en':'Railway fuel depot','name:ja':'鉄道給油所'},geometry:{type:'Point',coordinates:[0,0]}}]};
  const {dom,window,maps,errors}=await start({fetcher:async url=>{
    const power=String(url).includes('/data/traction/power/power-facilities.geojson.gz');
    if(power)requests.push(String(url));
    if(String(url).includes('/data/traction/power/'))return new Response(gzipSync(JSON.stringify(power?collection:{type:'FeatureCollection',features:[]})));
    return {ok:true,json:async()=>structuredClone(style)};
  }});
  try {
    const map=maps[0];map.zoom=9;map.handlers['style.load']();
    assert.equal(requests.length,0,'Infrastructure does not request the Power dataset');
    window.document.querySelector('[data-mode="electrification"]').click();
    assert.equal(requests.length,0,'Power overview does not request detailed facilities');
    window.document.querySelector('[data-background="satellite"]').click();
    map.zoom=12;map.handlers.moveend();
    assert.equal(requests.length,0,'satellite without rail overlays does not request supplies');
    window.document.querySelector('[data-background="carto"]').click();
    // Decompressing the gzip snapshot takes a few event-loop turns.
    for(let turn=0;turn<50&&!map.sourceData.electricFacilities?.features?.length;turn++)await new Promise(resolve=>setTimeout(resolve,0));
    assert.equal(requests.length,1);
    const original=collection.features[0],loaded=map.sourceData.electricFacilities.features[0];
    assert.equal(loaded.id,original.id);assert.equal(loaded.type,original.type);assert.deepEqual(loaded.geometry,original.geometry);
    for(const [key,value] of Object.entries(original.properties))assert.equal(loaded.properties[key],value,'recorded supply tags are preserved');
    assert.equal(loaded.properties.atlas_name,original.properties.name);
    assert.equal(loaded.properties.atlas_language,'local');
    map.rendered=[{...loaded,source:'electricFacilities',layer:{id:'electrification-supply-points'}}];
    map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
    assert.equal(window.document.querySelector('#detail-content h2').textContent,original.properties.name);
    const language=window.document.getElementById('language');
    for(const code of ['en','ja']) {
      language.value=code;language.dispatchEvent(new window.Event('change'));
      await new Promise(resolve=>setTimeout(resolve,0));
      const localized=map.sourceData.electricFacilities.features[0].properties;
      assert.equal(localized.atlas_name,original.properties[`name:${code}`]);
      assert.equal(localized.atlas_language,code);
      for(const [key,value] of Object.entries(original.properties))assert.equal(localized[key],value,'language changes keep the original mapped tags');
      assert.equal(window.document.querySelector('#detail-content h2').textContent,original.properties[`name:${code}`]);
      assert.equal(requests.length,1,'language changes relocalize the loaded snapshot without another download');
    }
    map.handlers.moveend();map.handlers.moveend();
    window.document.querySelector('[data-mode="infrastructure"]').click();
    window.document.querySelector('[data-mode="electrification"]').click();
    await new Promise(resolve=>setTimeout(resolve,0));
    assert.equal(requests.length,1,'moving and returning to Power reuse the loaded snapshot');
    assert.equal(errors.length,0);
  } finally {dom.window.close();}
});

test('Power facilities inspect their supply type and source object without train speed or timetable fields',async()=>{
  const {dom,window,maps,errors}=await start({search:'?mode=electrification',fetcher:async url=>({ok:true,json:async()=>String(url).includes('power-facilities.geojson')?{type:'FeatureCollection',features:[]}:structuredClone(style)})});
  try {
    const map=maps[0];map.handlers['style.load']();map.zoom=18;
    const supplies=[
      ['fuel','node',91,{railway:'fuel',fuel:'diesel'}],
      ['coaling_facility','way',92,{railway:'coaling_facility'}],
      ['water_tank','relation',93,{railway:'water_tank',content:'water',capacity:'100 m³'}],
      ['plant','way',94,{power:'plant','plant:source':'hydro','plant:output:electricity':'20 MW'}],
    ];
    for (const [kind,type,id,tags] of supplies) {
      const feature={source:'electricFacilities',layer:{id:'electrification-supply-points'},properties:{...tags,name:`Test ${kind}`,power_kind:kind,power_state:'present',osm_type:type,osm_id:String(id)},geometry:{type:'Point',coordinates:[0,0]}};
      map.rendered=[feature];map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
      const detail=window.document.getElementById('detail-content');
      assert.match(detail.textContent,/RAILWAY ENERGY SUPPLY/);
      assert.ok(detail.textContent.includes(powerFacilities.POWER_FACILITY_KINDS[kind].label));
      assert.equal(detail.querySelector(`a.external-link[href="https://www.openstreetmap.org/${type}/${id}"]`)?.textContent,`Open this ${type} on OpenStreetMap`);
      assert.doesNotMatch(detail.textContent,/Speed label|Train protection|Departures|RAILWAY INFRASTRUCTURE/);
      if(tags.fuel)assert.match(detail.textContent,/Recorded suppliesdiesel/);
      if(tags.capacity)assert.match(detail.textContent,/Capacity100 m³/);
      if(tags['plant:output:electricity'])assert.match(detail.textContent,/Output20 MW/);
    }
    for(const [tags,basis] of [[{frequency:'16.7'},'frequency only'],[{landuse:'railway'},'railway land use only']]){
      const properties={...tags,substation:'distribution',power:'substation',power_kind:'substation',power_state:'present',osm_type:'way',osm_id:'94'};
      map.rendered=[{source:'electricFacilities',layer:{id:'electrification-supply-points'},properties}];
      map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
      const detail=window.document.getElementById('detail-content').textContent;
      assert.match(detail,/ELECTRICITY FACILITYElectrical substationTypeElectrical substation/);
      assert.ok(detail.includes('Railway connectionUnconfirmed ('+basis+')'));
      assert.match(detail,/Substation functiondistribution/);
      assert.doesNotMatch(detail,/RAILWAY ENERGY SUPPLY|Traction substation/);
    }
    map.rendered=[{source:'electricSubstations',sourceLayer:'electrification_substation',layer:{id:'electrification-substation-areas'},properties:{name:'Traction footprint',voltage:'25000'},geometry:{type:'Polygon',coordinates:[[[0,0],[0.001,0],[0,0.001],[0,0]]]}}];
    map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
    assert.match(window.document.getElementById('detail-content').textContent,/Traction footprintTypeTraction substation/);
    // A charger mapped as a line or area shares electricMethods with track
    // strokes but opens the facility inspector, not a track panel.
    for (const geometry of [{type:'LineString',coordinates:[[0,0],[0.001,0]]},{type:'Polygon',coordinates:[[[0,0],[0.001,0],[0.001,0.001],[0,0]]]}]) {
      map.rendered=[{source:'electricMethods',layer:{id:geometry.type==='Polygon'?'electrification-charging-areas':'electrification-charging-outlines'},properties:{name:'Shaped charger',amenity:'charging_station',train:'yes',power_kind:'charging_station',power_state:'present',osm_type:'way',osm_id:'95'},geometry}];
      map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
      const detail=window.document.getElementById('detail-content').textContent;
      assert.match(detail,/RAILWAY ENERGY SUPPLY/,geometry.type);
      assert.ok(detail.includes('Shaped charger')&&detail.includes(powerFacilities.POWER_FACILITY_KINDS.charging_station.label),geometry.type);
    }
    assert.equal(errors.length,0);
  } finally {dom.window.close();}
});

test('Power details keep train fuel, storage and generation sources distinct',async t=>{
 const {dom,window,maps,errors}=await start({search:'?mode=electrification'});
 try{
  const map=maps[0];map.handlers['style.load']();map.zoom=18;
  const cases=[
   ['fuel',{fuel:'diesel','fuel:hydrogen':'yes'}, {'Type':'Train refuelling point','Recorded supplies':'diesel, hydrogen'}],
   ['fuel',{fuel:'yes','fuel:diesel':'yes'}, {'Recorded supplies':'diesel','Fuel tag':'yes'}],
   ['fuel',{fuel:'no','fuel:diesel':'yes','fuel:hydrogen':'no'}, {'Recorded supplies':'diesel','Fuel tag':'no','Fuel tags':'fuel:diesel=yes; fuel:hydrogen=no'}],
   ['fuel',{}, {'Type':'Train refuelling point','Recorded supplies':'Not recorded'}],
   ['fuel_tank',{content:'diesel'}, {'Type':'Railway fuel tank','Stored contents':'diesel'}],
   ['water_tank',{man_made:'storage_tank',content:'water',usage:'railway'}, {'Type':'Railway water tank','Stored contents':'water'}],
   ['water_tower',{'disused:man_made':'water_tower',usage:'railway'}, {'Type':'Railway water tower'}],
   ['plant',{'plant:source':'hydro','generator:source':'solar'}, {'Plant energy source':'hydro','Generator energy source':'solar'}],
   ['generator',{'generator:source':'wind'}, {'Generator energy source':'wind'}],
   ['coaling_facility',{}, {'Type':'Steam engine coaling'}],
  ];
  for(const [kind,tags,expected] of cases)await t.test(`${kind}: ${JSON.stringify(tags)}`,()=>{
   map.rendered=[{source:'electricFacilities',layer:{id:'electrification-supply-points'},properties:{...tags,power_kind:kind,power_state:'present',osm_type:'node',osm_id:'91'},geometry:{type:'Point',coordinates:[0,0]}}];
   map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
   const detail=window.document.getElementById('detail-content');
   const rows=Object.fromEntries([...detail.querySelectorAll('dt')].map(term=>[term.textContent,term.nextElementSibling.textContent]));
   for(const [key,value] of Object.entries(expected))assert.equal(rows[key],value,`${kind}: ${key}`);
   if(['plant','generator','fuel_tank'].includes(kind))assert.equal(rows['Recorded supplies'],undefined,'energy source or stored contents do not establish refuelling fuel');
   assert.doesNotMatch(detail.textContent,/Fuel(?:hydro|solar|wind)/);
   window.document.getElementById('details-close').click();
   assert.equal(window.document.getElementById('details').hidden,true);
  });
  assert.deepEqual(errors,[]);
 }finally{dom.window.close();}
});

test('Power help explains the facility drawing and retains the implemented coverage limits',async()=>{
 const {dom,window}=await start();
 try{
  const help=window.document.getElementById('about').textContent;
  for(const words of ['drawn as they are mapped','outlines for areas, small dots for points','substations, power stations','coaling stages, water towers'])assert.ok(help.includes(words),words);
  assert.match(help,/whole electricity grid.*not yet/i);
  assert.match(help,/storage alone does not establish a train servicing point/i);
 }finally{dom.window.close();}
});

test('close infrastructure details follow the mode, labels and background on the initial frame and after switching',async()=>{
 const {dom,window,maps}=await start({search:'?mode=speed&names=0'});
 try{
  const map=maps[0],ids=['platform-areas','platform-outlines','platform-points','platform-edges','platform-numbers','platform-lengths','infrastructure-signal-points','infrastructure-signal-references','infrastructure-entrance-points','infrastructure-entrance-references'];
  for(const id of ids)assert.equal(map.options.style.layers.find(l=>l.id===id).layout.visibility,'none',id);
  map.handlers['style.load']();window.document.querySelector('[data-mode="infrastructure"]').click();
  for(const id of ids)assert.equal(map.visibility[id],'visible',id);
  window.document.getElementById('labels').click();
  for(const id of ['platform-numbers','platform-lengths','infrastructure-signal-references','infrastructure-entrance-references'])assert.equal(map.visibility[id],'none',id);
  for(const id of ['platform-edges','infrastructure-signal-points','infrastructure-entrance-points'])assert.equal(map.visibility[id],'visible',id);
  window.document.querySelector('[data-background="satellite"]').click();for(const id of ids)assert.equal(map.visibility[id],'none',id);
  window.document.querySelector('[data-background="hybrid"]').click();assert.equal(map.visibility['infrastructure-entrance-points'],'visible');
  window.document.querySelector('[data-mode="control"]').click();for(const id of ids)assert.equal(map.visibility[id],id==='infrastructure-signal-points'?'visible':'none',id);
  window.document.getElementById('labels').click();
  for(const id of ids)assert.equal(map.visibility[id],id.startsWith('infrastructure-signal-')?'visible':'none',id);
 }finally{dom.window.close();}
});

test('platform inspection distinguishes point, shape, edge, source and missing length',async()=>{
 const {dom,window,maps,errors}=await start({search:'?mode=infrastructure&language=en&units=metric&labels=1'});
 try{
  const map=maps[0];map.handlers['style.load']();map.zoom=19;
  const inspect=(source,id,properties={})=>{
   const layer={platforms:'platform-points',platformNumbers:'platform-numbers',platformLengths:'platform-lengths'}[source];
   map.rendered=[{source,layer:{id:layer},properties:{id,ref:'A',...properties},geometry:{type:'Point',coordinates:[0,0]}}];
   map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
   return window.document.getElementById('detail-content');
  };
  const point=inspect('platforms','node-8');
  assert.match(point.textContent,/Point only/);
  assert.doesNotMatch(point.textContent,/Statuspresent/);
  assert.ok(point.querySelector('a[href="https://www.openstreetmap.org/node/8"]'));
  assert.match(inspect('platformNumbers','way-8',{platform_length:123,length_basis:'mapped_line'}).textContent,/Mapped platform length123 m/);
  assert.match(inspect('platformNumbers','relation-8',{platform_length:123,length_basis:'mapped_extent',length_estimated:true}).textContent,/Estimated platform extent≈123 m/);
  assert.match(inspect('platformLengths','way-8',{platform_length:123,length_basis:'complete_edge_tile',length_estimated:true}).textContent,/Boarding edge length≈123 m/);
  map.zoom=18;
  assert.match(inspect('platforms','way-8').textContent,/Zoom to level 19/);
  assert.deepEqual(errors,[]);
 }finally{dom.window.close();}
});

test('an operator on a selected track is separate from an absent or shared owner name',async()=>{
 const {dom,window,maps,errors}=await start({search:'?mode=owner&language=en'});
 try{
  const map=maps[0];map.handlers['style.load']();map.zoom=16;
  const inspect=owner=>{
   map.rendered=[{source:'ownerRail',sourceLayer:'railway_line_high',layer:{id:'owner-tracks'},
    properties:{state:'present',operator:'Transit',owner},
    geometry:{type:'LineString',coordinates:[[0,0],[0.001,0]]}}];
   map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
   return window.document.getElementById('detail-content').textContent;
  };
  for(const value of [undefined,'',' '])assert.match(inspect(value),/OperatorTransitOwnerNot recorded in this layer/);
  assert.match(inspect('County A; City B'),/OperatorTransitOwnerCounty A; City B/);
  assert.deepEqual(errors,[]);
 }finally{dom.window.close();}
});

test('Power overview clicks retain both supplies, unresolved positions and an independent planned state',async()=>{
 const {dom,window,maps,errors}=await start({search:'?mode=electrification&language=en'});
 try{
  const map=maps[0];map.handlers['style.load']();map.zoom=6;
  const inspect=fields=>{
   map.rendered=[{source:'branchLines',sourceLayer:'branch_lines',layer:{id:'electrification-branch-overview'},
    properties:{state:'present',feature:'rail',electrification_state:'present',...fields},
    geometry:{type:'LineString',coordinates:[[0,0],[0.001,0]]}}];
   map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
   return window.document.getElementById('detail-content').textContent;
  };
  const props={supply_voltage:'25000;750',supply_frequency:'50;0'};
  const present=inspect({...props,voltage:25000,frequency:50});
  assert.match(present,/First supply25000 V AC 50 HzSecond supply750 V DC/);
  assert.match(present,/Voltage tag25000;750Frequency tag50;0/);
  const planned=inspect({...props,electrification_state:'proposed',future_voltage:25000,future_frequency:50});
  assert.match(planned,/Proposed first supply25000 V AC 50 HzProposed second supply750 V DC/);
  assert.doesNotMatch(planned,/Current|Planned current|First supply/);
  const uncertain=inspect({supply_frequency:'25;0'});
  assert.match(uncertain,/Frequency tag25;0/);
  assert.doesNotMatch(uncertain,/AC 25 Hz|First supply|Second supply/);
  const older=inspect({voltage:750,frequency:0});
  assert.match(older,/Current750 V DC/);
  assert.doesNotMatch(older,/Frequency tag|Second supply/);
  assert.deepEqual(errors,[]);
 }finally{dom.window.close();}
});

test('Gauge details distinguish fractional and standard widths from descriptions and ambiguous entries',async()=>{
 const {dom,window,maps,errors}=await start({search:'?mode=gauge&language=en'});
 try{
  const map=maps[0];map.handlers['style.load']();map.zoom=16;
  const inspect=fields=>{
   map.rendered=[{source:'railway',sourceLayer:'railway_line_high',layer:{id:'gauge-tracks'},
    properties:{state:'present',feature:'rail',...fields},
    geometry:{type:'LineString',coordinates:[[0,0],[0.001,0]]}}];
   map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
   return window.document.getElementById('detail-content').textContent;
  };
  assert.match(window.document.getElementById('legend').textContent,/No numeric width shown/);
  assert.match(inspect({gauge0:'127',gauge1:'184.15'}),/Gauge127 mm, 184\.15 mm/);
  assert.match(inspect({gauge0:'standard'}),/Gauge1435 mm \(standard\)/);
  assert.match(inspect({gauge0:'600mm',gauge1:'narrow'}),/Gauge600 mm, narrow/);
  assert.match(inspect({gaugeint0:1067}),/Gauge1067 mm/);
  const uncertain=inspect({gauge0:'610,1067',gauges:'610,1067'});
  assert.match(uncertain,/Gauge610,1067Gauge notation/);
  assert.doesNotMatch(uncertain,/610 mm|1067 mm/);
  assert.deepEqual(errors,[]);
 }finally{dom.window.close();}
});

test('the detail inspector distinguishes a way record, a missing record and a provider estimate',async()=>{
 const {dom,window,maps,errors}=await start({search:'?mode=axle&language=en'});
 try{
  const map=maps[0];map.handlers['style.load']();map.zoom=16;
  const inspect=(tags,source='axleRail')=>{
   map.rendered=[{source,sourceLayer:'railway_line_high',layer:{id:'axle-tracks'},
    properties:{state:'present',...tags},geometry:{type:'LineString',coordinates:[[0,0],[0.001,0]]}}];
   map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
   return window.document.getElementById('detail-content').textContent;
  };
  for(const [axle_lookup,message] of [['unavailable',/could not be loaded/],['missing',/No matching record/],['state',/outside the current railway/]]){
   const text=inspect({track_class:'D4',axle_load:22.5,axle_lookup});
   assert.match(text,message);
   assert.match(text,/Provider axle estimate22\.5 t/);
   assert.doesNotMatch(text,/Mapped axle capacity|Legal axle limit/);
  }
  const raw=inspect({track_class:'C1',axle_load:20,axle_lookup:'matched'},'railway');
  assert.match(raw,/not established/);
  assert.doesNotMatch(raw,/20 t|Mapped axle capacity/);
  const finnish=inspect({track_class:'D',axle_system:'fi',axle_lookup:'matched'});
  assert.match(finnish,/Finnish superstructure/);
  const standard=inspect({track_class:'D4',axle_system:'en',axle_lookup:'matched'});
  assert.match(standard,/Reference class load22\.5 t/);
  assert.doesNotMatch(standard,/Mapped axle capacity/);
  assert.deepEqual(errors,[]);
 }finally{dom.window.close();}
});

test('Axle load keeps qualified observations separate from operating values on a matched way',async()=>{
 const {dom,window,maps,errors}=await start({search:'?mode=axle&language=en'});
 try{
  const map=maps[0];map.handlers['style.load']();map.zoom=16;
  const inspect=(props,source='axleRail')=>{
   map.rendered=[{source,sourceLayer:'railway_line_high',layer:{id:'axle-tracks'},
    properties:{id:'33-0',state:'present',feature:'rail',axle_system:'en',axle_lookup:'matched',...props},
    geometry:{type:'LineString',coordinates:[[0,0],[0.001,0]]}}];
   map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
   return window.document.getElementById('detail-content').textContent;
  };
  const conflict={track_class:'E5',axle_fields:JSON.stringify([22,[['track_class','D4']]])};
  const a=inspect(conflict);
  assert.match(a,/Track classE5/);
  assert.match(a,/OSM way version 22Other class tagtrack_class=D4/);
  assert.match(a,/Class tags disagree/);
  assert.doesNotMatch(a,/Class interpretation/);
  assert.doesNotMatch(a,/(?:22\.5|25) t/);
  assert.match(inspect({...conflict,axle_load:'18'}),/Axle load18 t/);
  const conditional=inspect({axle_load:'20',axle_fields:JSON.stringify([11,[
   ['axle_load:conditional','22.0 @ maxspeed < 30'],['source:track_class','<b>survey</b>'],
   ['route_availability','10'],['construction:axle_load','32,5']]])});
  assert.match(conditional,/Axle load20 t/);
  assert.match(conditional,/Conditional tagaxle_load:conditional=22.0 @ maxspeed < 30/);
  assert.match(conditional,/Source tagsource:track_class=<b>survey<\/b>/);
  assert.match(conditional,/Route availabilityroute_availability=10/);
  assert.match(conditional,/Axle tagconstruction:axle_load=32,5/);
  assert.doesNotMatch(conditional,/22 t|32\.5 t|10 t/);
  assert.doesNotMatch(inspect({...conflict,axle_lookup:'missing'}),/Other class tag/);
  assert.doesNotMatch(inspect(conflict,'railway'),/Other class tag/);
  assert.match(inspect({axle_scope:'base'}),/covers capacity, legal limit and railway class only/);
  assert.match(inspect({axle_scope:'unavailable'}),/Additional axle tags could not be read/);
  assert.deepEqual(errors,[]);
 }finally{dom.window.close();}
});

test('Axle load inspection retains raw capacity and limit and explains unusable measurements',async()=>{
 const {dom,window,maps,errors}=await start({search:'?mode=axle&language=en'});
 try{
  const map=maps[0];map.handlers['style.load']();map.zoom=16;
  const inspect=(axle_load,maxaxleload,axle_highway)=>{
   map.rendered=[{source:'axleRail',sourceLayer:'railway_line_high',layer:{id:'axle-tracks'},
    properties:{state:'present',axle_load,maxaxleload,axle_highway},
    geometry:{type:'LineString',coordinates:[[0,0],[0.001,0]]}}];
   map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
   return window.document.getElementById('detail-content').textContent;
  };
  const both=inspect('32,5','22,5');
  assert.match(both,/Axle load22\.5 t/);
  assert.match(both,/Mapped axle capacity32,5/);
  assert.match(both,/Legal axle limit22,5/);
  assert.match(both,/Capacity uses a decimal comma\. Legal limit uses a decimal comma/);
  assert.match(both,/did not check whether a road shares/);
  const mixed = inspect('22.5','5','tertiary');
  assert.match(mixed,/Rail capacity only22.5 t/);
  assert.match(mixed,/Shared-way limit \(maxaxleload\)5/);
  assert.match(mixed,/highway=tertiary\. The limit may apply to road vehicles/);
  assert.doesNotMatch(mixed,/Legal axle limit|Axle load5 t|could not be interpreted/);
  const spur = inspect(undefined,'22.5','service');
  assert.match(spur,/Permission for trains is unknown/);
  assert.doesNotMatch(spur,/22\.5 t|Legal axle limit|Reference class load/);
  assert.doesNotMatch(inspect('22.5','5',''),/road shares|road vehicles/);
  const ambiguous=inspect('32,500 kg','20');
  assert.match(ambiguous,/Axle load20 t/);
  assert.match(ambiguous,/Capacity could not be interpreted/);
  assert.doesNotMatch(inspect('32.5','20'),/Axle-load interpretation/);
  assert.deepEqual(errors,[]);
 }finally{dom.window.close();}
});

test('signals and entrances inspect their mapped node and avoid track/timetable fields',async()=>{
 const lookups=[];
 const {dom,window,maps,errors}=await start({accessFetcher:async url=>{
   lookups.push(url);
   return Response.json({schema:1,part:8,complete:true,extract:'test',
    oldestSource:'2026-12-04',newestSource:'2026-12-06',
    rows:[[456,3,'subway',{entrance:'exit',wheelchair:'yes'}]]});
 }});
 try{
  assert.deepEqual(errors,[]);const map=maps[0];map.handlers['style.load']();map.zoom=19;
  for(const feature of [
   {source:'railwaySignals',sourceLayer:'railway_signals',layer:{id:'infrastructure-signal-points'},properties:{id:123,railway:'signal',ref:'S12',category0:'main',category1:'distant',deactivated1:true,direction_both:true},geometry:{type:'Point',coordinates:[0,0]}},
   {source:'stationEntrances',sourceLayer:'standard_station_entrances',layer:{id:'infrastructure-entrance-points'},properties:{id:456,label:'Exit A8'},geometry:{type:'Point',coordinates:[0,0]}}
  ]){
   map.rendered=[feature];map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
   const detail=window.document.getElementById('detail-content');assert.match(detail.textContent,feature.source==='railwaySignals'?/Signal S12/:/Exit A8/);
   assert.equal(detail.querySelector(`a.external-link[href="https://www.openstreetmap.org/node/${feature.properties.id}"]`)?.textContent,'Open this node on OpenStreetMap');
   assert.doesNotMatch(detail.textContent,/Speed label|Train protection|Departures|Track in shared roadway/);
   if(feature.source==='railwaySignals'){
    assert.match(detail.textContent,/main, distant/);
    assert.match(detail.textContent,/Inactive componentsdistant/);
    assert.match(detail.textContent,/Direction of travelBoth directions/);
    for(const [azimuth,expected] of [[-90,270],[450,90],[359.9,0],[0,0],[null,null],['90',null],[Infinity,null]]){
     map.rendered=[{...feature,properties:{...feature.properties,direction_both:false,azimuth}}];
     map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
     assert.doesNotMatch(detail.textContent,/Facing|Both directions/);
     if(expected===null){
      assert.match(detail.textContent,/Unavailable in this source/);
      assert.doesNotMatch(detail.textContent,/clockwise|nearby track/);
     } else {
      assert.ok(detail.textContent.includes(`Estimated travel direction${expected}° clockwise from north`));
      assert.match(detail.textContent,/uses a nearby track/);
     }
    }
    map.rendered=[{...feature,properties:{...feature.properties,azimuth:180}}];
    map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
    assert.match(detail.textContent,/Both directions/);
    assert.doesNotMatch(detail.textContent,/180°|nearby track/);
   }
   await tick();
   if(feature.source==='railwaySignals')assert.deepEqual(lookups,[]);
   else {
    assert.deepEqual(lookups,['./data/traction/signals/entrances/08.json']);
    assert.match(detail.textContent,/Marked as an exit/);
    assert.match(detail.textContent,/node 456 v3/);
    assert.match(detail.textContent,/Wheelchairyes/);
   }
  }
  assert.equal(errors.length,0);
 }finally{dom.window.close();}
});

test('Carto shows railway overlays, honours terrain, hides duplicate basemap labels and keeps compact attribution', async () => {
  const {dom,window,maps} = await start({search:'?background=carto'});
  try {
    const map=maps[0], layer=id=>map.options.style.layers.find(l=>l.id===id);
    assert.equal(layer('carto').layout.visibility,'visible');
    assert.equal(layer('satellite').layout.visibility,'none');
    assert.equal(layer('water').layout.visibility,'none');
    assert.ok(map.controls.some(c=>c.options?.compact===true),'Carto keeps the same compact info control');
    map.handlers['style.load']();
    assert.equal(map.visibility['infrastructure-tracks'],'visible');
    assert.equal(map.visibility['terrain-relief'],'visible');
    assert.equal(map.visibility['water'],'none');
    assert.equal(window.document.getElementById('legend').hidden,false);
    window.document.getElementById('relief').click();
    assert.equal(map.visibility['terrain-relief'],'none');
    window.document.querySelector('[data-background="map"]').click();
    assert.equal(map.visibility.carto,'none');
    assert.equal(map.visibility.water,'visible');
  } finally {dom.window.close();}
});

test('desktop brand announces collapse on its first activation',async()=>{
 const {dom,window}=await start();try{const icon=window.document.getElementById('controls-open');assert.equal(icon.getAttribute('aria-label'),'Collapse map controls');icon.click();assert.equal(window.document.getElementById('controls').hidden,true);assert.equal(icon.getAttribute('aria-label'),'Open map controls');}finally{dom.window.close();}
});

test('Power method legend keeps every stroke finite and inside its viewbox',async()=>{
 const {dom,window}=await start({search:'?mode=electrification'});
 try{
  const samples=[...window.document.querySelectorAll('.method-swatch')];assert.ok(samples.length>5);
  for(const svg of samples){const [,minY,,height]=svg.getAttribute('viewBox').split(' ').map(Number);
   for(const line of svg.querySelectorAll('line')){const y=Number(line.getAttribute('y1')),width=Number(line.getAttribute('stroke-width'));assert.ok(Number.isFinite(y));assert.ok(y-width/2>=minY&&y+width/2<=minY+height);}
  }
 }finally{dom.window.close();}
});


test('Power map clicks select energy context and each new method stroke',async()=>{
 const {dom,window,maps}=await start({search:'?mode=electrification&inactive=1&names=1'});
 try{
  const map=maps[0];map.handlers['style.load']();map.zoom=18;
  const click=feature=>{window.document.getElementById('detail-content').replaceChildren();map.rendered=[feature];map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});return window.document.getElementById('detail-content').textContent;};
  for(const layer of style.layers.filter(l=>l.id.startsWith('energy-'))){
   const text=click({source:layer.source,layer:{id:layer.id},properties:{energy_kind:'pipeline',pipeline_substance:'hydrogen',power_state:'present',osm_type:'way',osm_id:'900'},geometry:{type:'LineString',coordinates:[[0,0],[.001,0]]}});
   assert.match(text,/Pipeline substancehydrogen/,layer.id);
  }
  for(const method of ['trolley-contact','rigid-contact','steam-propulsion','maglev-propulsion','battery-propulsion','hydrogen-propulsion','dual-voltage-primary','dual-voltage-secondary'])for(const state of ['','former-']){
   const id=`electrification-${state}${method}`,text=click({source:'electricMethods',layer:{id},properties:{power_method_label:method,power_state:state?'disused':'present',osm_type:'way',osm_id:'901'},geometry:{type:'LineString',coordinates:[[0,0],[.001,0]]}});
   assert.ok(text.includes(method),id);
  }
 }finally{dom.window.close();}
});

test('an open panel follows verified track tile recovery, including withdrawal of a road limit',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,11,30)});
  const entry={version:4,mode:'tram',highway:'service',flagged:false,general:'maxspeed=30'};
  const data={schema:1,complete:true,index:'one',ways:3,oldest:'2026-12-01T10:00:00Z',
    newest:'2026-12-23T10:00:00Z',sha256:'1'.repeat(64),
    rows:[{...entry,id:47,rail:'maxspeed:tram=40',limit:40,unit:'km/h',label:'40'},{...entry,id:48}]};
  const raw=id=>({id:id+'-0',feature:'tram',state:'present',osm_version:4,maxspeed:30,speed_label:'30',speed_unit:'km/h'});
  const lines=[47,48,49].map(id=>({type:2,geometry:[[[8,9],[3,4]]],tags:raw(id)}));
  const tile=encodeTile.fromGeojsonVt({railway_line_high:{features:lines}},{version:2});
  let reads=0;
  const {dom,window,maps,errors}=await start({realLabelProtocols:true,search:'?mode=speed&language=en',fetcher:async url=>{
    if(String(url).endsWith('/shared-speeds.json.gz'))return ++reads===1?new Response('',{status:503}):Response.json(data);
    if(String(url).endsWith('.pbf'))return new Response(tile);
    if(String(url).includes('/speed-tags/'))return new Response('',{status:404});
    return {ok:true,json:async()=>structuredClone(style)};
  }});
  try {
    const map=maps[0],doc=window.document;map.handlers['style.load']();map.zoom=16;
    map.project=([lng,lat])=>({x:500+lng*100,y:400+lat*100});
    const read=async name=>{
      const {data}=await maps.protocols.atlasrail({type:'arrayBuffer',url:'atlasrail://https://example.org/'+name+'.pbf'},new AbortController());
      const layer=readTile(data).layers.railway_line_high;
      return lines.map((_,i)=>({source:'railway',sourceLayer:'railway_line_high',layer:{id:'speed-tracks'},
        properties:layer.feature(i).properties,geometry:{type:'LineString',coordinates:[[0,0],[1,0]]}}));
    };
    const original=await read('failed');
    const panel=doc.getElementById('detail-content');
    const title=()=>panel.querySelector('.speed-value')?.textContent;
    const link=()=>panel.querySelector('a')?.href;
    const menu=()=>panel.querySelector('.track-choices select');
    const click=hits=>{
      map.rendered=hits;
      map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
    };
    const frame=hits=>{
      map.rendered=hits;
      map.handlers.sourcedata({sourceId:'railway',tile:{}});
      map.handlers.render();
    };
    click(original);
    assert.equal(title(),'Rail speed unverified');
    assert.match(panel.textContent,/Shared track check unavailable/);
    t.mock.timers.tick(30000);
    const fresh=await read('recovered');
    assert.equal(reads,2);
    assert.equal(title(),'Rail speed unverified','a loaded comparison alone cannot certify a retained feature');
    frame([fresh[1]]);
    assert.equal(title(),'Rail speed unverified','do not transfer a neighbour');
    frame([{...fresh[0],properties:{...fresh[0].properties,osm_version:5}},...fresh.slice(1)]);
    frame([{...fresh[0],properties:{...fresh[0].properties,maxspeed:80}},...fresh.slice(1)]);
    assert.equal(title(),'Rail speed unverified','ignore a different revision or value');
    menu().focus();
    frame(fresh);
    assert.equal(title(),'40 km/h');
    assert.match(panel.textContent,/Shared track snapshot/);
    assert.doesNotMatch(panel.textContent,/Shared track check unavailable/);
    assert.equal(doc.activeElement,menu());
    assert.equal(link(),'https://www.openstreetmap.org/way/47');
    // Reopen an older copy. The latest explicit selection must win.
    click(original);
    menu().selectedIndex=1;
    menu().dispatchEvent(new window.Event('change'));
    frame(fresh);
    await tick();
    assert.equal(link(),'https://www.openstreetmap.org/way/48');
    assert.equal(title(),'No numeric speed in this layer');
    assert.match(panel.textContent,/Shared track snapshot/);
    assert.doesNotMatch(panel.textContent,/Tile speed30/);
    click(original);
    doc.getElementById('details-close').click();
    frame(fresh);
    await tick();
    assert.equal(doc.getElementById('details').hidden,true);
    assert.equal(reads,2);
    assert.deepEqual(errors,[]);
  } finally {dom.window.close();}
});

test('a flag in the selected raw tags qualifies retained tile speed when the shared file predates lifecycle comparisons',async()=>{
  const source={schema:1,complete:true,index:'old',oldest:'2026-12-01T10:00:00Z',newest:'2026-12-23T10:00:00Z'};
  const speed={...source,ways:[64,2,0],parts:64,part:0,count:1,dictionary:[
    [['railway','rail'],['disused','yes'],['maxspeed','35']]
  ]};
  const data={...source,ways:1,sha256:'1'.repeat(64),rows:[]};
  const properties={id:'64-0',state:'present',feature:'rail',maxspeed:35,speed_label:'35'};
  const tile=encodeTile.fromGeojsonVt({railway_line_high:{features:[{type:2,geometry:[[[1,1],[6,8]]],tags:properties}]}},{version:2});
  const {dom,window,maps}=await start({realLabelProtocols:true,search:'?mode=speed&language=en',fetcher:async url=>{
    if(String(url).endsWith('/shared-speeds.json.gz'))return Response.json(data);
    if(String(url).endsWith('/fixture.pbf'))return new Response(tile);
    if(String(url).endsWith('/speed-tags/0.json.gz'))return Response.json(speed);
    return {ok:true,json:async()=>structuredClone(style)};
  }});
  try{
    const map=maps[0];map.handlers['style.load']();map.zoom=16;
    await maps.protocols.atlasrail({type:'arrayBuffer',url:'atlasrail://https://example.org/fixture.pbf'},new AbortController());
    const panel=window.document.querySelector('#detail-content');
    map.rendered=[{source:'railway',sourceLayer:'railway_line_high',layer:{id:'speed-tracks'},
      properties,geometry:{type:'LineString',coordinates:[[0,0],[0.001,0]]}}];
    map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
    for(let n=0;n<15&&!panel.textContent.includes('disused=yes');n++)await tick();
    assert.match(panel.textContent,/disused=yes/);
    assert.match(panel.textContent,/lacks the independent lifecycle list/);
    assert.equal(panel.querySelector('.speed-value').textContent,'Current rail speed unknown');
    assert.match(panel.textContent,/Tile speed35 km\/h/);
    assert.match(panel.textContent,/StatusOperating status uncertain/);
    assert.doesNotMatch(panel.textContent,/Colour uses|Statuspresent/);
  }finally{dom.window.close();}
});

test('track details distinguish a lifecycle flag from an earlier alignment across provider dates',async()=>{
  const lifecycle=[
    {id:21,version:4,mode:'miniature',tags:[['disused','yes']]},
    {id:22,version:8,mode:'preserved',tags:[['abandoned:railway','rail']]},
    {id:23,version:5,mode:'rail',tags:[['construction','yes'],['disused','yes']]},
  ];
  const data={schema:1,complete:true,index:'one',ways:3,oldest:'2026-12-01T10:00:00Z',
    newest:'2026-12-23T10:00:00Z',sha256:'1'.repeat(64),lifecycle,rows:[]};
  const tile=encodeTile.fromGeojsonVt({railway_line_high:{features:[{type:2,geometry:[[[8,9],[3,4]]],
    tags:{id:'21-0',state:'present',feature:'miniature',maxspeed:40}}]}},{version:2});
  let requests=0;
  const {dom,window,maps,errors}=await start({realLabelProtocols:true,search:'?mode=speed&language=en',fetcher:async url=>{
    if(String(url).endsWith('/shared-speeds.json.gz')){requests++;return new Response(gzipSync(JSON.stringify(data)));}
    if(String(url).endsWith('/fixture.pbf'))return new Response(tile);
    if(String(url).includes('/speed-tags/'))return new Response('',{status:404});
    return {ok:true,json:async()=>structuredClone(style)};
  }});
  try{
    const map=maps[0];map.handlers['style.load']();map.zoom=16;
    await maps.protocols.atlasrail({type:'arrayBuffer',url:'atlasrail://https://example.org/fixture.pbf'},new AbortController());
    const panel=window.document.querySelector('#detail-content');
    function inspect(id,extra={}){
      map.rendered=[{source:'railway',sourceLayer:'railway_line_high',layer:{id:'speed-tracks'},
        properties:{id:id+'-0',state:'present',feature:'rail',...extra},
        geometry:{type:'LineString',coordinates:[[0,0],[0.001,0]]}}];
      map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
      return panel.textContent;
    }
    const flagged=inspect(21,{feature:'miniature',osm_version:4});
    assert.match(flagged,/StatusOperating status uncertain/);
    assert.match(flagged,/OSM way 21 v4.*miniature.*2026-12-01/);
    assert.match(flagged,/disused=yes/);
    assert.match(flagged,/Current rail speed unknown/);
    assert.doesNotMatch(flagged,/Statuspresent|No numeric speed in this layer/);
    const old=inspect(22,{maxspeed:50});
    assert.match(old,/abandoned:railway=rail/);
    assert.match(old,/earlier alignment/);
    assert.match(old,/no version/i);
    assert.match(old,/50 km\/h/);
    assert.doesNotMatch(old,/Operating status uncertain|Current rail speed unknown/);
    const different=inspect(23,{osm_version:3,maxspeed:90});
    assert.match(different,/construction=yes · disused=yes/);
    assert.match(different,/different versions/);
    assert.match(different,/Tile speed90 km\/h/);
    assert.doesNotMatch(different,/road limit|Colour uses/);
    assert.match(inspect(21,{feature:'tram',osm_version:4}),/different railway modes/);
    assert.doesNotMatch(inspect(67),/Lifecycle tags|disused=yes/);
    assert.equal(requests,1);
    assert.deepEqual(errors,[]);
  }finally{dom.window.close();}
});

for (const mode of ['infrastructure','electrification','control','gauge','loading','owner','axle','speed'])
test(mode+' track details distinguish speed from the active map theme', async () => {
  const {dom,window,maps,errors}=await start({realLabelProtocols:true,search:'?mode='+mode+'&language=en'});
  try {
    const map=maps[0];map.handlers['style.load']();map.zoom=16;
    const panel=window.document.querySelector('#detail-content');
    const show=(fields={},low=false)=>{
      map.rendered=[{source:low?'network':mode==='axle'?'axleRail':'railway',
        sourceLayer:low?'standard_railway_line_low':'railway_line_high',
        layer:{id:mode+(low?'-overview':'-tracks')},
        properties:{state:'present',feature:'rail',...fields},
        geometry:{type:'LineString',coordinates:[[0,0],[0.001,0]]}}];
      map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
      return panel.textContent;
    };
    const empty=show();
    if(mode==='speed'){
      assert.match(empty,/No numeric speed in this layer/);
      assert.match(empty,/Speed labelNot recorded/);
      assert.doesNotMatch(empty,/otherwise the highest/);
    }else{
      assert.equal(panel.querySelector('.speed-value'),null);
      assert.doesNotMatch(empty,/Speed label|Mapped speed|Not recorded \/ not numeric|preferred direction/);
    }
    const pair=show({maxspeed:80,speed_label:'60 / 80'});
    assert.match(pair,/Speed label60 \/ 80 km\/h/);
    if(mode==='speed'){
      assert.equal(panel.querySelector('.speed-value').textContent,'80 km/h');
      assert.match(pair,/Colour uses the numeric speed/);
    }else{
      assert.match(pair,/Mapped speed80 km\/h/);
      assert.equal(panel.querySelector('.speed-value'),null);
      assert.doesNotMatch(pair,/Colour uses|preferred direction/);
      assert.match(show({maxspeed:0}),/Mapped speed0 km\/h/);
      assert.match(show({maxspeed:90},true),/Overview speed90 km\/h/);
      assert.doesNotMatch(show({speed_label:'signals'}),/Mapped speed|km\/h/);
    }
    assert.match(show({speed_label:'signals'}),/Speed labelsignals/);
    const unchecked=show({id:'4052634-0',maxspeed:30,speed_label:'30'});
    assert.match(unchecked,/Tile speed30 km\/h/);
    assert.match(unchecked,/Tile label30 km\/h/);
    assert.match(unchecked,/Shared track check unavailable/);
    assert.match(unchecked,/road limit/);
    assert.doesNotMatch(unchecked,/Mapped speed|Speed label/);
    if(mode==='speed')assert.equal(panel.querySelector('.speed-value').textContent,'Rail speed unverified');
    else assert.equal(panel.querySelector('.speed-value'),null);
    assert.doesNotMatch(show({id:'4052634-0'}),/Shared track check unavailable/);
    assert.doesNotMatch(show({id:'4052634-0',maxspeed:30},true),/Shared track check unavailable/);
    assert.doesNotMatch(show({id:'4052634-0',speed_highway:'service',maxspeed:40}),/Shared track check unavailable/);
    const historic=show({state:'disused',maxspeed:60});
    assert.match(historic,/Former speed60 km\/h/);
    assert.doesNotMatch(historic,/Colour uses|Mapped speed|Speed label/);
    assert.deepEqual(errors,[]);
  } finally {dom.window.close();}
});

for(const [mode,source,layer] of [['speed','speed','speed_railway_line_low'],['loading','loadingLow','track_railway_line_low']])
test(mode+' grouped lines never borrow one member’s link or supplementary tags',async()=>{
  const reads=[];
  const {dom,window,maps,errors}=await start({realLabelProtocols:true,search:'?mode='+mode+'&language=en',fetcher:async url=>{
    if(/speed-tags\/|loading-gauge\.json/.test(String(url))){reads.push(String(url));return new Response('',{status:404});}
    return {ok:true,json:async()=>structuredClone(style)};
  }});
  try {
    const map=maps[0];map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);
    map.handlers['style.load']();map.zoom=5;
    const panel=window.document.querySelector('#detail-content');
    const properties={id:'68220-0',feature:'rail',state:'present',maxspeed:90,loading_gauge:'TSI_GC'};
    const overview={source,sourceLayer:layer,layer:{id:mode+'-overview'},properties};
    const branch={source:'branchLines',sourceLayer:'branch_lines',layer:{id:mode+'-branch-overview'},
      properties:{...properties,id:'way-68220',osm_id:68220}};
    map.rendered=[overview,branch];
    map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
    await tick();
    assert.match(panel.textContent,/overview line can combine several ways/);
    assert.equal(panel.querySelector('a[href*="/way/"]'),null);
    assert.deepEqual(reads,[]);
    const select=panel.querySelector('.track-choices select');
    assert.equal(select.options.length,2);
    select.selectedIndex=1;
    select.dispatchEvent(new window.Event('change'));
    await tick();
    assert.ok(panel.querySelector('a[href="https://www.openstreetmap.org/way/68220"]'));
    assert.equal(reads.length,1);
    assert.doesNotMatch(panel.textContent,/overview line can combine several ways/);
    assert.deepEqual(errors,[]);
  } finally {dom.window.close();}
});

test('shared roads disclose which speeds can describe current, planned and former railways',async()=>{
  const {dom,window,maps,errors}=await start({search:'?mode=speed&inactive=1&language=en'});
  try {
    const map=maps[0];map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);
    map.handlers['style.load']();map.zoom=10;
    function inspect(tags) {
      const present=tags.state==='present';map.zoom=present?6:10;
      map.rendered=[{source:present?'branchLines':'inactiveRegional',sourceLayer:present?'branch_lines':'lifecycle',
        layer:{id:present?'speed-branch-overview':'inactive-regional-former'},
        properties:{id:7,feature:'rail',speed_highway:'primary',speed_unscoped:'maxspeed=60',...tags}}];
      map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
      return window.document.getElementById('detail-content').textContent;
    }
    const former=inspect({state:'abandoned'});
    assert.match(former,/Shared alignmenthighway=primary/);
    assert.match(former,/Unqualified speed tagsmaxspeed=60/);
    assert.match(former,/No clear numeric rail limit/);
    assert.doesNotMatch(former,/Former speed|60 km/);
    for(const state of ['abandoned','proposed']) {
      const coded=inspect({state,maxspeed:75,speed_scoped:state+':maxspeed=75'});
      assert.match(coded,state==='proposed'?/Planned speed75/:/Former speed75/);
      assert.ok(coded.includes(state+':maxspeed=75'));
      assert.doesNotMatch(coded,/60 km/);
    }
    const current=inspect({state:'present',speed_scoped:'maxspeed:railway=40',maxspeed:40,speed_label:'40'});
    assert.match(current,/maxspeed:railway=40/);
    assert.match(current,/The road may have a different speed/);
    assert.deepEqual(errors,[]);
  } finally {dom.window.close();}
});

test('Owner distinguishes the displayed label, the way and relation claims on one selected track', async () => {
  const reads = [];
  let resolveFirst;
  const pending = new Promise(resolve => { resolveFirst = resolve; });
  const part = {schema:1, kind:'owner-tags', parts:64, part:7, index:'sample', count:2, complete:false,
    oldest:'2026-11-25T12:00:00Z', newest:'2026-11-27T12:00:00Z',
    ways:[7,4,0,64,1,1], dictionary:[
      [['stage','present'],['owner','<b>Port</b>'],['operator','Switching company']],
      [['stage','abandoned'],['historic:owner','Old co.']],
    ], relations:[[11,3,'railway','Authority',[7]],[22,6,'tracks','West',[7,71]]]};
  const {dom,window,maps} = await start({search:'?mode=owner&language=en&inactive=1',realLabelProtocols:true,fetcher:async url=>{
    const path=String(url);
    if (path.includes('owner-tags/')) {
      reads.push(path);
      return path.endsWith('/7.json.gz') ? pending : new Response('',{status:404});
    }
    return {ok:true,json:async()=>structuredClone(style)};
  }});
  try {
    const map=maps[0];map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);
    map.handlers['style.load']();
    const panel=window.document.getElementById('detail-content');
    function select(id, kind) {
      map.zoom=kind==='overview'?6:kind==='former'?10:15;
      map.rendered=[{
        source:kind==='overview'?'ownerLow':kind==='former'?'inactiveRegional':'ownerRail',
        sourceLayer:kind==='overview'?'operator_railway_line_low':kind==='former'?'lifecycle':'railway_line_high',
        layer:{id:kind==='overview'?'owner-overview':kind==='former'?'inactive-regional-former':'owner-tracks'},
        properties:{id,feature:'rail',osm_version:1,state:kind==='former'?'abandoned':'present',owner:'Authority',operator:'Carrier'},
        geometry:{type:'LineString',coordinates:[[0,0],[0.001,0]]}}];
      map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
    }
    select(7,'overview');
    await tick();
    assert.match(panel.textContent,/No single way identified/);
    assert.deepEqual(reads,[]);
    select('7-0');
    await tick();
    assert.match(panel.textContent,/Checking way 7/);
    select(8);
    await tick();
    assert.match(panel.textContent,/Owner evidence unavailable/);
    assert.match(panel.textContent,/OwnerAuthority/);
    resolveFirst(Response.json(part));
    await tick();await tick();
    assert.doesNotMatch(panel.textContent,/Switching company/);
    select(7);
    await tick();
    assert.match(panel.textContent,/Partial · 2026-11-25 to 2026-11-27/);
    assert.match(panel.textContent,/7 v4 · present/);
    assert.match(panel.textContent,/Different observation/);
    assert.match(panel.textContent,/Way owner<b>Port<\/b>/);
    assert.equal(panel.querySelector('b'),null);
    assert.match(panel.textContent,/Way operatorSwitching company/);
    assert.match(panel.textContent,/11 v3 · railway · Authority/);
    assert.match(panel.textContent,/22 v6 · tracks · West/);
    assert.match(panel.textContent,/different owner labels/);
    select(71,'former');
    await tick();
    assert.match(panel.textContent,/71 v1 · abandoned/);
    assert.match(panel.textContent,/historic:owner=Old co\./);
    assert.match(panel.textContent,/Way ownerNo owner name/);
    assert.doesNotMatch(panel.textContent,/Different observation|Port/);
    select(135);
    await tick();
    assert.match(panel.textContent,/Way 135 has no match/);
    assert.deepEqual(reads,['data/owner-tags/7.json.gz','data/owner-tags/8.json.gz']);
  } finally { dom.window.close(); }
});

test('Train control reads just the selected way part and keeps line and snapshot evidence separate', async () => {
  const reads = [];
  let complete;
  const pending = new Promise(resolve => { complete = resolve; });
  const record = {schema:1, index:'example', complete:false, oldest:'2026-11-01T00:00:00Z', newest:'2026-11-02T01:00:00Z',
    kind:'control-tags', parts:64, part:7, count:2, ways:[7,3,0,64,1,1], dictionary:[
      [['stage','present'],['construction:railway:etcs','2'],['railway:als','<b>untrusted</b>']],
      [['stage','abandoned']],
    ]};
  const {dom,window,maps} = await start({search:'?mode=control&inactive=1&language=en', realLabelProtocols:true, fetcher:async url=>{
    const path = String(url);
    if (path.includes('control-tags/')) {
      reads.push(path);
      return path.endsWith('/7.json.gz') ? pending : new Response('',{status:404});
    }
    return {ok:true,json:async()=>structuredClone(style)};
  }});
  try {
    const map=maps[0];map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);
    map.handlers['style.load']();map.zoom=15;
    const panel=window.document.getElementById('detail-content');
    const select=(id,overview=false,inactive=false)=>{
      map.zoom=overview?6:inactive?10:15;
      map.rendered=[{source:overview?'control':inactive?'inactiveRegional':'railway',
        sourceLayer:overview?'signals_railway_line_low':inactive?'lifecycle':'railway_line_high',
        layer:{id:overview?'control-overview':inactive?'inactive-regional-former':'control-tracks'},
        properties:{id,osm_version:1,feature:'rail',state:inactive?'abandoned':'present',train_protection0:'pzb'},
        geometry:{type:'LineString',coordinates:[[0,0],[0.001,0]]}}];
      map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
    };
    select(7,true);
    await tick();
    assert.match(panel.textContent,/No single way identified/);
    assert.deepEqual(reads,[]);
    select('7-0');
    await tick();
    assert.match(panel.textContent,/Checking way 7/);
    select(8);
    await tick();
    assert.match(panel.textContent,/Control tags unavailable/);
    assert.match(panel.textContent,/PZB/);
    complete(Response.json(record));
    await tick();await tick();
    assert.doesNotMatch(panel.textContent,/construction:railway:etcs/);
    select(7);
    await tick();
    assert.match(panel.textContent,/Partial · 2026-11-01 to 2026-11-02/);
    assert.match(panel.textContent,/7 v3 · present/);
    assert.match(panel.textContent,/Different observation/);
    assert.match(panel.textContent,/Qualified tagconstruction:railway:etcs=2/);
    assert.match(panel.textContent,/railway:als=<b>untrusted<\/b>/);
    assert.equal(panel.querySelector('b'),null);
    select(71,false,true);
    await tick();
    assert.match(panel.textContent,/71 v1 · abandoned/);
    assert.doesNotMatch(panel.textContent,/Different observation/);
    assert.match(panel.textContent,/No recognized train control keys/);
    select(135);
    await tick();
    assert.match(panel.textContent,/Way 135 has no match/);
    assert.deepEqual(reads,['data/control-tags/7.json.gz','data/control-tags/8.json.gz']);
  } finally { dom.window.close(); }
});

test('inactive gauge details read one versioned part on selection and ignore late results after changing tracks', async () => {
  const reads = [];
  let complete;
  const pending = new Promise(resolve => { complete = resolve; });
  const record = {schema:1, index:'example', complete:true, oldest:'2026-11-01T00:00:00Z', newest:'2026-11-02T01:00:00Z',
    kind:'stage-gauges', capacities:{schema:1,rows:[[7,3,[['maxaxleload','22.5'],['railway:track_class','<b>D4</b>']]]]},
    parts:64, part:7, count:1, ways:[7,3,0], dictionary:[[['stage','abandoned'],['gauge','1000'],['historic:loading_gauge','<i>local</i>']]]};
  const {dom,window,maps} = await start({search:'?mode=loading&inactive=1&language=en', realLabelProtocols:true, fetcher:async url=>{
    const path = String(url);
    if (path.includes('loading-gauge.json')) reads.push('current profile');
    if (path.includes('stage-gauges/')) {
      reads.push(path);
      return path.endsWith('/7.json.gz') ? pending : new Response('',{status:404});
    }
    return {ok:true,json:async()=>structuredClone(style)};
  }});
  try {
    const map=maps[0];map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);
    map.handlers['style.load']();map.zoom=10;
    const panel=window.document.getElementById('detail-content');
    const select=(id,detail=false)=>{
      map.zoom=detail?15:10;
      map.rendered=[{source:detail?'railway':'inactiveRegional',sourceLayer:detail?'railway_line_high':'lifecycle',
        layer:{id:detail?'inactive-railways-former':'inactive-regional-former'},properties:{id,feature:'rail',state:'abandoned'}}];
      map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
    };
    assert.deepEqual(reads,[]);
    select(7);
    await tick();
    assert.match(panel.textContent,/Checking way 7/);
    select(8);
    await tick();
    assert.match(panel.textContent,/Stage gauge tags unavailable/);
    assert.match(panel.textContent,/Stage axle observations unavailable/);
    complete(Response.json(record));
    await tick();await tick();
    assert.doesNotMatch(panel.textContent,/historic:loading_gauge/);
    assert.doesNotMatch(panel.textContent,/maxaxleload=22.5/);
    select('7-0',true);
    await tick();await tick();
    assert.match(panel.textContent,/7 v3 · abandoned/);
    assert.match(panel.textContent,/historic:loading_gauge=<i>local<\/i>/);
    assert.equal(panel.querySelector('i'),null);
    assert.match(panel.textContent,/gauge=1000/);
    assert.match(panel.textContent,/maxaxleload=22.5/);
    assert.match(panel.textContent,/railway:track_class=<b>D4<\/b>/);
    assert.equal(panel.querySelector('b'),null);
    assert.match(panel.textContent,/do not establish current railway capacity/);
    assert.deepEqual(reads,['data/stage-gauges/7.json.gz','data/stage-gauges/8.json.gz']);
  } finally { dom.window.close(); }
});

test('selecting an inactive way distinguishes its railway name from the name of a shared path',async()=>{
  const {dom,window,maps}=await start({search:'?mode=infrastructure&inactive=1&language=en'});
  try {
    const map=maps[0];map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);
    map.handlers['style.load']();map.zoom=10;
    function inspect(tags) {
      map.rendered=[{source:'inactiveRegional',sourceLayer:'lifecycle',layer:{id:'inactive-regional-former'},
        properties:{id:7,feature:'rail',state:'abandoned',...tags}}];
      map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
      return window.document.getElementById('detail-content');
    }
    const p={name:'Rail Trail','name:railroad':'Chautauqua Branch'};
    let panel=inspect(p);
    assert.equal(panel.querySelector('h2').textContent,'Chautauqua Branch');
    assert.match(panel.textContent,/General name on wayRail Trail/);
    panel=inspect({...p,'name:railway':'Other line'});
    assert.equal(panel.querySelector('h2').textContent,'Rail Trail');
    assert.match(panel.textContent,/Conflicting railway namesOther line · Chautauqua Branch/);
    panel=inspect({name:'Only name'});
    assert.equal(panel.querySelector('h2').textContent,'Only name');
    assert.doesNotMatch(panel.textContent,/General name on way|Conflicting railway names/);
  } finally {dom.window.close();}
});

test('grouped capacity is an estimate, has no individual limit and cannot resolve an overlapping national class',async()=>{
  const {dom,window,maps,errors}=await start({search:'?mode=axle&language=en'});
  try {
    const map=maps[0];map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);
    map.handlers['style.load']();map.zoom=5;
    const panel=window.document.querySelector('#detail-content');
    const open=async (track_class,axle_load)=>{
      map.rendered=[{source:'axleLow',sourceLayer:'track_railway_line_low',layer:{id:'axle-overview'},
        properties:{id:'68220-0',feature:'rail',state:'present',track_class,axle_load,maxaxleload:'5'}}];
      map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
      await tick();
      assert.match(panel.textContent,/overview line can combine several ways/);
      assert.doesNotMatch(panel.textContent,/Mapped axle capacity|Legal axle limit|Shared-way limit/);
      assert.equal(panel.querySelector('a[href*="/way/"]'),null);
      return panel.textContent;
    };
    const d=await open('D4',22.5);
    assert.match(d,/Overview axle estimate22\.5 t/);
    assert.match(d,/provider may derive this value/);
    const c=await open('C2',20);
    assert.match(c,/Axle load not established/);
    assert.doesNotMatch(c,/20 t|Overview axle estimate/);
    assert.deepEqual(errors,[]);
  } finally {dom.window.close();}
});

test('an Atlas owner is inspectable over provider and branch lines without a borrowed link',async()=>{
  const {dom,window,maps,errors}=await start({search:'?mode=owner&language=en'});
  try {
    const map=maps[0];map.getLayer=id=>map.options.style.layers.find(layer=>layer.id===id);
    map.handlers['style.load']();map.zoom=5;
    const panel=window.document.querySelector('#detail-content');
    const atlas={source:'railReference',sourceLayer:'atlas_mainline_overview',layer:{id:'owner-mainline'},
      properties:{id:'chain-b54785b008b20',feature:'rail',classification:'main',owner:'Adif AV',operator:'Adif',osm_way_count:4,maxspeed:80}};
    const overview={source:'ownerLow',sourceLayer:'operator_railway_line_low',layer:{id:'owner-overview'},
      properties:{id:'123-0',feature:'rail',state:'present'}};
    const branch={source:'branchLines',sourceLayer:'branch_lines',layer:{id:'owner-branch-overview'},
      properties:{osm_id:123,feature:'rail',state:'present',owner:'Other'}};
    map.rendered=[atlas,overview,branch];
    map.handlers.click({point:{x:500,y:400},lngLat:{lng:0,lat:0}});
    await tick();
    assert.match(panel.textContent,/OwnerAdif AVOperatorAdif/);
    assert.match(panel.textContent,/Ways in line4/);
    assert.match(panel.textContent,/OpenStreetMap via Geofabrik/);
    assert.doesNotMatch(panel.textContent,/80 km/);
    assert.equal(panel.querySelector('a[href*="/way/"]'),null);
    const choice=panel.querySelector('.track-choices select');
    assert.equal(choice.options.length,3);
    assert.match(choice.options[0].textContent,/Atlas · Adif AV/);
    choice.selectedIndex=2;
    choice.dispatchEvent(new window.Event('change'));
    await tick();
    assert.ok(panel.querySelector('a[href="https://www.openstreetmap.org/way/123"]'));
    assert.deepEqual(errors,[]);
  } finally {dom.window.close();}
});
