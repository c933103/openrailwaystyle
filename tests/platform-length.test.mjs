import test from 'node:test';
import assert from 'node:assert/strict';
import {osmObject} from '../styles/map-model.mjs';
import {createPlatformLengths,platformIdentity,platformAnchor,formatPlatformLength,platformLengthLabel,platformReference,platformObjectIdentity,createPlatformTileGeometry,platformTilesFor,PLATFORM_TILE_LIMIT,platformLabelAnchor,platformExtent,tileToLngLat} from '../styles/platform-length.mjs';
import {createExpression} from '@maplibre/maplibre-gl-style-spec';
const edge=(id=1)=>({properties:{id,ref:'2'},geometry:{type:'LineString',coordinates:[[0,0],[.001,0]]}});
import geojsonvt from 'geojson-vt';
// Provider-like platform tiles: zoom-15 tiles, extent 4096, 64-unit buffer,
// geometry clipped at the buffer (ST_AsMVTGeom in upstream tile_views.sql).
function providerTiles(features){
 const index=geojsonvt({type:'FeatureCollection',features},{maxZoom:15,indexMaxZoom:15,extent:4096,buffer:64}),requests=[];
 const fetcher=async url=>{requests.push(url);return {ok:true,status:200,arrayBuffer:async()=>url};};
 const decode=url=>{const [z,x,y]=url.split('/').slice(-3).map(Number),tile=index.getTile(z,x,y);
  return (tile?.features||[]).map(f=>({id:f.tags.id,type:f.type,extent:4096,geometry:f.type===1?[f.geometry]:f.geometry}));};
 return {geometry:createPlatformTileGeometry({tileURL:()=>'https://tiles.test/standard_railway_platforms/{z}/{x}/{y}',fetcher,decode}),requests};
}
// Away from the equator, which is also a tile edge.
const area=(id,west,east)=>({type:'Feature',properties:{id},geometry:{type:'Polygon',coordinates:[[[west,.002],[east,.002],[east,.0021],[west,.0021],[west,.002]]]}});

test('platform areas and lines are measured from provider tiles across tile edges',async()=>{
 // A zoom-15 tile edge runs at 0.010986° east; both platforms cross it.
 const line={type:'Feature',properties:{id:'way-24'},geometry:{type:'LineString',coordinates:[[.0095,.001],[.0115,.001],[.0135,.001]]}};
 const {geometry,requests}=providerTiles([area('way-23',.0095,.0135),line]);
 const seeds=f=>platformTilesFor(f.geometry.coordinates.flat().filter(p=>p[0]<.0105));
 const measured=await geometry.measure('way-23',seeds(area('way-23',.0095,.0135)));
 assert.ok(Math.abs(measured.length-444.78)<.6,String(measured.length));assert.equal(measured.length_estimated,true);assert.equal(measured.length_basis,'mapped_extent');
 assert.equal(new Set(requests).size,2,'the neighbouring tile is read because the piece leaves its tile');
 const path=await geometry.measure('way-24',platformTilesFor([[.0095,.001]]));
 assert.ok(Math.abs(path.length-444.78)<.6,String(path.length));assert.equal(path.length_basis,'mapped_line');
 assert.equal(new Set(requests).size,2,'tiles are cached');
 const text=createExpression(platformLengthLabel()).value.evaluate({zoom:19},{type:1,properties:{ref:'1 / 2',platform_length:444.78,length_estimated:true}});assert.equal(text,'1 / 2 · ≈445 m');
});
test('a missing or unrelated continuation cannot supply a short platform length',async()=>{
 const extent=4096,seeds=[[102,203]];
 for (const type of [2,3]) for (const axis of [0,1]) for(const direction of [-1,1]) {
  const ring=(start,end,y)=>{
   const points=type===2?[[start,y],[end,y]]:[[start,y],[end,y],[end,y+30],[start,y+30],[start,y]];
   return points.map(([x,y])=>[direction===1?x:extent-x,y]).map(p=>axis?p.reverse():p);
  };
  const first={id:'way-8',type,extent,geometry:[ring(3000,4160,2000)]};
  const other={...first,geometry:[ring(-64,2000,2000)]};
  const run=async status=>{
   const calls=[];
   const reader=createPlatformTileGeometry({tileURL:()=>'{x}/{y}',fetcher:async url=>{
    calls.push(url);
    if(calls.length===1)return {ok:true,arrayBuffer:async()=>[first]};
    return typeof status==='number'?{status}:{ok:true,arrayBuffer:async()=>status};
   },decode:data=>data});
   const measured=await reader.measure('way-8',seeds);
   assert.deepEqual(calls,['102/203',axis?'102/'+(203+direction):(102+direction)+'/203']);
   return measured;
  };
  assert.ok((await run([other])).length>0);
  assert.ok((await run([{...other,geometry:[ring(-64,2000,2001).reverse()]}])).length>0);
  for(const missing of [204,404,[],[{...other,id:'relation-8'}],[{...other,geometry:[]}],
    [{...other,geometry:[ring(-64,0,2000)]}],
    [{...other,extent:2048}],[{...other,geometry:[ring(-64,2000,2200)]}]])
   assert.equal(await run(missing),null);
 }
});
test('a platform missing its continuation keeps the reference without a truncated number or inspection length',async()=>{
 const piece=area('way-83',.0095,.0135);
 const map={getZoom:()=>19,getLayer:()=>({}),queryRenderedFeatures:({layers})=>layers.includes('platform-areas')?[piece]:[],
  getSource:id=>id==='platformNumbers'?{setData:value=>{labels=value;}}:null};
 let labels,finished;
 const measured=new Promise(resolve=>{finished=resolve;});
 const geometry=createPlatformTileGeometry({
  tileURL:()=>'{x}/{y}',fetcher:async key=>key===platformTilesFor([[.0095,.002]])[0].join('/')?
   {ok:true,arrayBuffer:async()=>null}:{status:204},
  decode:()=>[{id:'way-83',type:3,extent:4096,geometry:[[[3600,3200],[4160,3200],[4160,3300],[3600,3300],[3600,3200]]]}]
 });
 piece.properties.ref='A';
 const controller=createPlatformLengths(map,{delay:0,geometry,onPlatform:(id,p)=>{if(p.measured)finished();},
  fetcher:async()=>({ok:true,json:async()=>({properties:{ref:'A'}})})});
 try{
  controller.update();
  await measured;
  assert.equal(labels.features[0].properties.ref,'A');
  assert.equal(labels.features[0].properties.platform_length,undefined);
  assert.equal(controller.enrich(piece).properties.platform_length,undefined);
 }finally{controller.destroy();}
});
test('boarding-edge estimation requires both matching pieces at a tile seam',async()=>{
 const line=(id,west,east)=>({type:'Feature',properties:{id},geometry:{type:'LineString',coordinates:[[west,.002],[east,.002]]}});
 const {geometry,requests}=providerTiles([line(301,.003,.005),line(302,.0095,.0135),line(303,.010984,.010986)]);
 assert.ok(Math.abs(await geometry.measureCompleteEdge(301,[.004,.002])-222.4)<.6);
 assert.ok(Math.abs(await geometry.measureCompleteEdge(302,[.010,.002])-444.78)<.6);
 assert.equal(await geometry.measureCompleteEdge(303,[.010984,.002]),null);
 assert.equal(await geometry.measureCompleteEdge(304,[.004,.002]),null);
 assert.equal(requests.length,2,'only the selected tile and its verified neighbour');
 const isolated=createPlatformTileGeometry({tileURL:()=>'https://tiles.test/{z}/{x}/{y}',decode:()=>[{id:402,type:2,extent:4096,geometry:[[[2000,100],[4170,100]]]}],
  fetcher:async url=>url.endsWith('/16385/16383')?{ok:false,status:404}:{ok:true,arrayBuffer:async()=>new ArrayBuffer(0)}});
 assert.equal(await isolated.measureCompleteEdge(402,[.010,.002]),null,'missing seam partner may not produce a shortened length');
 const mismatched=createPlatformTileGeometry({tileURL:()=>'https://tiles.test/{z}/{x}/{y}',
  fetcher:async url=>({ok:true,arrayBuffer:async()=>url}),
  decode:url=>[{id:402,type:2,extent:4096,geometry:[url.endsWith('/16385/16383')?[[-64,400],[1000,400]]:[[2000,100],[4160,100]]]}]});
 assert.equal(await mismatched.measureCompleteEdge(402,[.010,.002]),null,'the same id alone does not prove that the pieces connect');
});

test('a platform needing more tiles than the limit gets no length rather than a short one',async()=>{
 const long={type:'Feature',properties:{id:'way-25'},geometry:{type:'LineString',coordinates:[[.0005,.001],[.0005+.011*(PLATFORM_TILE_LIMIT+2),.001]]}};
 const {geometry,requests}=providerTiles([long]);
 assert.equal(await geometry.measure('way-25',platformTilesFor([[.0005,.001]])),null);
 assert.ok(new Set(requests).size<=PLATFORM_TILE_LIMIT);
 assert.equal(await geometry.measure('way-99',platformTilesFor([[.0005,.001]])),null,'an object absent from the tiles has no length');
});
test('platform label anchors stay in the visible tip at maximum zoom',()=>{
 const bounds={getWest:()=>.0035,getEast:()=>.0041,getSouth:()=>-.00005,getNorth:()=>.00015};
 const polygon={geometry:{type:'Polygon',coordinates:[[[0,0],[.004,0],[.004,.0001],[0,.0001],[0,0]]]}};
 const at=platformLabelAnchor(polygon,bounds);assert.ok(at[0]>=.0035&&at[0]<=.004);assert.ok(at[1]>=0&&at[1]<=.0001);
 assert.deepEqual(platformLabelAnchor({geometry:{type:'LineString',coordinates:[[0,0],[.004,0]]}},bounds),[.00375,0]);
 assert.ok(Math.abs(platformExtent(polygon.geometry)-444.7797)<.01,'placement clipping never changes the complete area extent');
});

test('visible platform areas get lengths from tiles at zoom 19 and keep their API references',async()=>{
 let zoom=17,data,requests=[];
 const platform={properties:{id:'way-23'},geometry:{type:'Polygon',coordinates:[[[.0095,.002],[.0105,.002],[.0105,.0021],[.0095,.0021],[.0095,.002]]]}};
 const tiles=providerTiles([area('way-23',.0095,.0135)]);
 const source={setData:d=>data=d},map={getZoom:()=>zoom,getLayer:()=>({}),queryRenderedFeatures:({layers})=>layers.includes('platform-edges')?[]:[platform],getSource:id=>id==='platformNumbers'?source:null};
 const p=createPlatformLengths(map,{delay:0,geometry:tiles.geometry,fetcher:async url=>{requests.push(url);return {ok:true,json:async()=>({properties:{ref:['1','2']}})};}});
 try{
  p.update();await new Promise(r=>setTimeout(r,20));assert.equal(data.features[0].properties.ref,'1 / 2');assert.equal(data.features[0].properties.platform_length,undefined);assert.equal(tiles.requests.length,0,'no tiles read below zoom 19');
  zoom=19;p.update();await new Promise(r=>setTimeout(r,30));
  assert.ok(Math.abs(data.features[0].properties.platform_length-444.78)<.6);assert.equal(data.features[0].properties.ref,'1 / 2');assert.equal(data.features[0].properties.length_estimated,true);
  assert.deepEqual(requests,['https://openrailwaymap.app/api/feature/openrailwaymap_platforms/standard_railway_platforms/way-23'],'only the provider reference lookup; nothing goes to OSM');
  assert.deepEqual(osmObject(data.features[0]),{type:'way',id:'23'});
  const read=tiles.requests.length;zoom=18;p.update();assert.equal(data.features[0].properties.platform_length,undefined);zoom=22;p.update();await new Promise(r=>setTimeout(r,20));
  assert.equal(tiles.requests.length,read,'measured once');assert.ok(data.features[0].properties.platform_length>444);
 }finally{p.destroy();}
});
test('platform lengths convert m/ft and anchor on line geometry without measuring its clipped span',()=>{
 assert.equal(formatPlatformLength(304.8,'imperial'),'1000 ft');assert.equal(formatPlatformLength(304.8),'305 m');assert.equal(formatPlatformLength(0),'');
 assert.equal(platformIdentity(edge()),'1');assert.equal(platformIdentity(edge('way-99')),'99');assert.equal(platformIdentity(edge('node-99')),null);
 assert.deepEqual(platformAnchor(edge()),[.0005,0]);assert.match(JSON.stringify(platformLengthLabel('imperial')),/ ft/);
});
test('the selected platform explains its own length, source and visibility limits',async()=>{
 const {platformLengthDetails}=await import('../styles/platform-length.mjs');
 const info=(source,id,p={},options={})=>platformLengthDetails({source,properties:{id,...p}},{units:'metric',zoom:19,labels:true,...options});
 for(const source of ['platforms','platformNumbers']){
  assert.match(info(source,'node-8').value,/Point only/);
  assert.match(info(source,8).detail,/object ID/);
  assert.match(info(source,'way-8',{}, {labels:false}).detail,/Value labels/);
  assert.match(info(source,'way-8',{}, {zoom:18}).detail,/level 19/);
  assert.match(info(source,'way-8',{measured:true}).detail,/complete measurement/);
  assert.match(info(source,'way-8').detail,/loading/);
  const area=info(source,'relation-8',{platform_length:125.4,length_estimated:true,length_basis:'mapped_extent'});
  assert.equal(area.value,'≈125 m');assert.match(area.detail,/rectangle/);
  const path=info(source,'way-8',{platform_length:125.4,length_basis:'mapped_line'});
  assert.equal(path.value,'125 m');assert.match(path.detail,/line/);
 }
 for(const source of ['platformEdges','platformLengths']){
  const measured=info(source,8,{platform_length:30.48},{units:'imperial'});
  assert.equal(measured.value,'100 ft');assert.match(measured.detail,/provider/);
  const fallback=info(source,'way-8',{platform_length:30.48,length_estimated:true,length_basis:'complete_edge_tile'},{units:'imperial'});
  assert.equal(fallback.value,'≈100 ft');assert.match(fallback.detail,/map tiles/);
  assert.match(info(source,8,{fetched:true}).detail,/No usable length/);
  assert.match(info(source,8,{fetched:true,identityConflict:true}).detail,/different object/);
  assert.equal(info(source,8,{platform_length:true}).value,'Unavailable');
  assert.equal(info(source,8,{platform_length:Infinity}).value,'Unavailable');
 }
});

test('an untyped platform cannot inherit the identically numbered cached boarding edge',async()=>{
 const selected={...edge(83),source:'platformEdges'},done=Promise.withResolvers();
 const map={getZoom:()=>19,queryRenderedFeatures:({layers})=>layers.includes('platform-edges')?[selected]:[],getSource:()=>null};
 const api=createPlatformLengths(map,{delay:0,onLength:done.resolve,
  fetcher:async()=>Response.json({properties:{ref:'B',length:215}})});
 try{
  api.update();await done.promise;
  assert.equal(api.enrich(selected).properties.platform_length,215);
  for(const source of ['platforms','platformNumbers'])for(const id of [83,'83','node-83','way-83','relation-83']){
   const original={source,properties:{id,ref:'A'}},info=api.enrich(original).properties;
   assert.equal(info.platform_length,undefined);
   assert.equal(info.ref,'A');
   assert.equal(info.osm_type,typeof id==='string'&&id.includes('-')?id.split('-')[0]:undefined);
  }
 }finally{api.destroy();}
});
test('conflicting provider properties do not replace a platform or its boarding edge',async()=>{
 const fixture=JSON.parse((await import('node:fs')).readFileSync(new URL('fixtures/platform-edge.json',import.meta.url)));
 const measure=async (item,raw)=>{
  const done=Promise.withResolvers(),isEdge=item.source==='platformEdges';
  const map={getZoom:()=>19,getSource:()=>null,queryRenderedFeatures:({layers})=>
   layers.includes('platform-edges')===isEdge?[item]:[]};
  let requests=0;
  const api=createPlatformLengths(map,{delay:0,onLength:done.resolve,onPlatform:done.resolve,
   fetcher:async()=>{requests++;return Response.json({properties:raw});}});
  try{
   api.update();await done.promise;api.update();
   assert.equal(requests,1);
   return api.enrich(item).properties;
  }finally{api.destroy();}
 };
 const selected={...edge(349685435),source:'platformEdges'};
 const original=fixture.response.properties;
 for(const extra of [{},{id:'way-349685435'},{id:349685435,osm_type:'way'}])
  assert.equal((await measure(selected,{...original,...extra})).platform_length,original.length);
 for(const extra of [{id:'way-123'},{id:[349685435]},{osm_type:['W']},{osm_id:[349685435]},{osm_type:'N'},{osm_id:'349685436'},{feature:'platform'}]){
  const p=await measure(selected,{...original,...extra,ref:'wrong'});
  assert.equal(p.platform_length,undefined);assert.equal(p.ref,'2');assert.equal(p.osm_id,'349685435');
 }
 for(const [type,code] of [['node','N'],['way','W'],['relation','R']]){
  const platform={source:'platforms',properties:{id:type+'-23',name:'East',ref:'A'},geometry:{type:'Point',coordinates:[0,0]}};
  const valid={osm_type:code,osm_id:23,id:type+'-23',feature:'platform',ref:'3'};
  assert.equal((await measure(platform,valid)).ref,'3');
  for(const extra of [{id:'24'},{osm_id:24},{osm_type:type==='node'?'R':'N'},{feature:'platform_edge'}]){
   const p=await measure(platform,{...valid,...extra,name:'Elsewhere',ref:'B'});
   assert.equal(p.ref,'A');assert.equal(p.name,'East');assert.equal(p.osm_type,type);
  }
 }
});
test('platform API uses full length, deduplicates edge IDs, caches values and starts at 19',async()=>{
 let zoom=18,requests=0,data,features=[edge(),edge()];const map={getZoom:()=>zoom,queryRenderedFeatures:()=>features,getSource:()=>({setData:d=>data=d})};
 const p=createPlatformLengths(map,{delay:0,fetcher:async()=>{requests++;return {ok:true,json:async()=>({properties:{length:350}})};}});
 try{p.update();await new Promise(r=>setTimeout(r,10));assert.equal(requests,0);zoom=19;p.update();await new Promise(r=>setTimeout(r,20));assert.equal(requests,1);assert.equal(data.features[0].properties.platform_length,350);const raw={...edge(),source:'platformEdges'},enriched=p.enrich(raw);assert.equal(enriched.properties.platform_length,350);assert.deepEqual(osmObject(raw),{type:'way',id:'1'});assert.deepEqual(osmObject(enriched),{type:'way',id:'1'});assert.equal(p.enrich({...edge(99),source:'platformEdges'}).properties.platform_length,undefined);
  p.update();await new Promise(r=>setTimeout(r,10));assert.equal(requests,1);features=[];p.update();assert.equal(data.features.length,0);
 }finally{p.destroy();}
});
test('an open edge is requested first after zooming in, without dropping or duplicating neighbours',async()=>{
 let zoom=18;
 const requests=[],started=new Map(),replies=new Map();
 const waitFor=id=>{
  if(requests.includes(id))return Promise.resolve();
  return new Promise(resolve=>started.set(id,resolve));
 };
 const map={getZoom:()=>zoom,queryRenderedFeatures:()=>[edge(2),edge(1),edge(3)],getSource:()=>null};
 const p=createPlatformLengths(map,{delay:0,fetcher:url=>{
  assert.match(url,/^https:\/\/openrailwaymap\.app\/api\/feature\/openrailwaymap_platforms\/standard_railway_platform_edges\/\d+$/);
  const id=url.split('/').at(-1);requests.push(id);started.get(id)?.();
  return new Promise(resolve=>replies.set(id,()=>resolve({ok:true,json:async()=>({properties:{length:350}})})));
 }});
 try{
  p.update();p.prioritizeEdge(edge(1));assert.deepEqual(requests,[]);
  zoom=19;p.update();
  await waitFor('1');assert.deepEqual(requests,['1']);
  p.prioritizeEdge(null);replies.get('1')();
  await waitFor('2');assert.deepEqual(requests,['1','2']);
  p.update();replies.get('2')();
  await waitFor('3');assert.deepEqual(requests,['1','2','3']);
 }finally{p.destroy();for(const reply of replies.values())reply();}
});

test('opening an edge after a negative background lookup measures it without repeating the API',async()=>{
 for(const status of [404,410]){
  let requests=0,measures=0;
  const selected={...edge(23),source:'platformEdges'},done=Promise.withResolvers(),api=Promise.withResolvers();
  const map={getZoom:()=>19,queryRenderedFeatures:()=>[selected],getSource:()=>null};
  const p=createPlatformLengths(map,{delay:0,
   fetcher:async()=>{requests++;api.resolve();return {ok:false,status};},
   edgeGeometry:{measureCompleteEdge:async id=>{measures++;assert.equal(id,'23');return 246.86;}},
   onLength:(id,length)=>done.resolve({id,length}),
  });
  try{
   p.update();await api.promise;await new Promise(resolve=>setImmediate(resolve));
   assert.equal(measures,0,'background missing API result must not trigger tile reads');
   assert.equal(p.enrich(selected).properties.platform_length,undefined);
   p.prioritizeEdge(selected);
   assert.deepEqual(await Promise.race([done.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('no measurement after selection')),500).unref())]),{id:'23',length:246.86});
   p.prioritizeEdge(null);p.prioritizeEdge(selected);p.update();
   assert.equal(requests,1);assert.equal(measures,1);assert.equal(p.enrich(selected).properties.length_estimated,true);
  }finally{p.destroy();}
 }
});

test('selection after an unreadable background reply measures tiles during API cooldown',async()=>{
 let apiRequests=0,measurements=0;
 const selected={...edge(23),source:'platformEdges'},failed=Promise.withResolvers(),measured=Promise.withResolvers();
 const map={getZoom:()=>19,queryRenderedFeatures:()=>[selected,edge(24)],getSource:()=>null};
 const p=createPlatformLengths(map,{delay:0,retryDelay:30000,
  fetcher:async()=>{apiRequests++;failed.resolve();throw new TypeError('Failed to fetch');},
  edgeGeometry:{measureCompleteEdge:async id=>{measurements++;assert.equal(id,'23');return 246.86;}},
  onLength:(id,length)=>measured.resolve({id,length}),
 });
 try{
  p.update();await failed.promise;await new Promise(resolve=>setImmediate(resolve));
  assert.equal(measurements,0);
  p.prioritizeEdge(edge(24));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(apiRequests,1,'selecting another edge cannot restart the paused queue');
  p.prioritizeEdge(selected);
  assert.deepEqual(await Promise.race([measured.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('did not measure during cooldown')),500).unref())]),{id:'23',length:246.86});
  assert.equal(apiRequests,1);assert.equal(measurements,1);
 }finally{p.destroy();}
});

test('a failed tile estimate after a transient API error does not negative-cache the edge',async()=>{
 let apiRequests=0,measurements=0;
 const selected={...edge(23),source:'platformEdges'},failed=Promise.withResolvers(),measured=Promise.withResolvers(),estimated=Promise.withResolvers();
 const map={getZoom:()=>19,queryRenderedFeatures:()=>[selected],getSource:()=>null};
 const p=createPlatformLengths(map,{delay:0,retryDelay:180,
  fetcher:async()=>{if(++apiRequests===1){failed.resolve();throw new TypeError('Failed to fetch');}
   return {ok:true,json:async()=>({properties:{length:246.86}})};},
  edgeGeometry:{measureCompleteEdge:async()=>{measurements++;estimated.resolve();return null;}},
  onLength:(id,length)=>measured.resolve({id,length}),
 });
 try{
  p.update();await failed.promise;await new Promise(resolve=>setImmediate(resolve));p.prioritizeEdge(selected);
  await estimated.promise;
  assert.equal(apiRequests,1);assert.equal(p.enrich(selected).properties.platform_length,undefined);
  assert.deepEqual(await measured.promise,{id:'23',length:246.86});
  assert.equal(apiRequests,2);assert.equal(measurements,1);assert.equal(p.enrich(selected).properties.length_estimated,undefined);
 }finally{p.destroy();}
});

test('selection cancellation aborts a cooldown estimate, and a 429 never starts a tile-only request',async()=>{
 for(const errorKind of ['unreadable','rate-limit']){
  let requests=0,measurements=0;
  const selected={...edge(23),source:'platformEdges'},returned=Promise.withResolvers(),started=Promise.withResolvers(),cancelled=Promise.withResolvers();
  const map={getZoom:()=>19,queryRenderedFeatures:()=>[selected],getSource:()=>null};
  const p=createPlatformLengths(map,{delay:0,retryDelay:30000,
   fetcher:async()=>{requests++;returned.resolve();if(errorKind==='unreadable')throw new TypeError('Failed to fetch');
    return {ok:false,status:429};},
   edgeGeometry:{measureCompleteEdge:(_id,_anchor,signal)=>{measurements++;started.resolve();
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>{cancelled.resolve();reject(signal.reason);},{once:true}));}},
  });
  try{
   p.update();await returned.promise;await new Promise(resolve=>setImmediate(resolve));p.prioritizeEdge(selected);
   if(errorKind==='unreadable'){await started.promise;p.prioritizeEdge(null);await cancelled.promise;}
   else {await new Promise(resolve=>setTimeout(resolve,20));assert.equal(measurements,0);}
   assert.equal(requests,1);assert.equal(p.enrich(selected).properties.platform_length,undefined);
  }finally{p.destroy();}
 }
});

test('immediate success or cancellation of a selected edge estimate does not restart the paused API',async()=>{
 for(const kind of ['success','cancelled']){
  const calls=[];
  const selected={...edge(23),source:'platformEdges'},started=Promise.withResolvers(),settled=Promise.withResolvers();
  const map={getZoom:()=>19,queryRenderedFeatures:()=>[selected,edge(24)],getSource:()=>null};
  const p=createPlatformLengths(map,{delay:0,retryDelay:30000,
   fetcher:async url=>{const id=url.split('/').at(-1);calls.push(id);
    if(id==='23')throw new TypeError('Failed to fetch');
    return {ok:true,json:async()=>({properties:{length:100}})};},
   edgeGeometry:{measureCompleteEdge:(_id,_anchor,signal)=>{started.resolve();
    if(kind==='success')return Promise.resolve(246.86);
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>{settled.resolve();reject(signal.reason);},{once:true}));}},
   onLength:()=>settled.resolve(),
  });
  try{
   p.prioritizeEdge(selected);p.update();await started.promise;
   if(kind==='cancelled')p.prioritizeEdge(null);
   await settled.promise;await new Promise(resolve=>setTimeout(resolve,30));
   assert.deepEqual(calls,['23'],kind+' must not wake unrelated feature requests');
   assert.equal(p.enrich(selected).properties.platform_length,kind==='success'?246.86:undefined);
  }finally{p.destroy();}
 }
});

test('platform requests leave the queue when panned away and respect a rate-limit response',async()=>{
 let features=[edge(),edge(2)],requests=0;const map={getZoom:()=>19,queryRenderedFeatures:()=>features,getSource:()=>({setData(){}})};
 const p=createPlatformLengths(map,{delay:0,fetcher:async()=>{requests++;return {ok:false,status:429};}});
 try{p.update();await new Promise(r=>setTimeout(r,10));p.update();await new Promise(r=>setTimeout(r,10));assert.equal(requests,1);features=[];p.update();}
 finally{p.destroy();}
});

const drainPlatformTasks=()=>new Promise(resolve=>setImmediate(resolve));

for(const wait of ['response','body'])test(`a stalled platform ${wait} cannot retain the request slot or replace a fresh length`,async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
 let requests=0,signal,finish,data;
 const lengths=[];
 const held=new Promise(resolve=>{finish=resolve;});
 const answer=length=>({ok:true,json:async()=>({properties:{length}})});
 const map={getZoom:()=>19,queryRenderedFeatures:()=>[edge()],getSource:()=>({setData:d=>{data=d;}})};
 const p=createPlatformLengths(map,{delay:0,retryDelay:30000,onLength:(id,length)=>lengths.push([id,length]),fetcher:(url,options)=>{
  if(++requests!==1)return answer(350);
  signal=options.signal;
  return wait==='response'?held:{ok:true,json:()=>held};
 }});
 try{
  p.update();t.mock.timers.tick(1);await drainPlatformTasks();
  t.mock.timers.tick(4998);assert.equal(signal.aborted,false);
  t.mock.timers.tick(2);await drainPlatformTasks();assert.equal(signal.aborted,true);
  p.update();t.mock.timers.tick(29999);await drainPlatformTasks();
  assert.equal(requests,1,'five second abandonment keeps the thirty second backoff');
  t.mock.timers.tick(2);await drainPlatformTasks();assert.equal(requests,2,'a retry does not depend on the abandoned promise');
  assert.equal(data.features[0].properties.platform_length,350);
  finish(wait==='response'?answer(77):{properties:{length:77}});
  await drainPlatformTasks();p.update();
  assert.equal(data.features[0].properties.platform_length,350);
  assert.deepEqual(lengths,[['1',350]]);
 }finally{p.destroy();}
});

test('pan and return release an unresponsive platform body before it resolves',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
 let visible=true,opens=0,finish,initial;
 const labels=[];
 const map={getZoom:()=>19,queryRenderedFeatures:()=>visible?[edge()]:[],getSource:()=>null};
 const p=createPlatformLengths(map,{delay:0,onLength:(_,n)=>labels.push(n),fetcher:(url,{signal})=>{
  if(++opens===1){
   initial=signal;
   return {ok:true,json:()=>new Promise(resolve=>{finish=resolve;})};
  }
  return {ok:true,json:async()=>({properties:{length:410}})};
 }});
 try{
  p.update();t.mock.timers.tick(1);await drainPlatformTasks();
  visible=false;p.update();assert.equal(initial.aborted,true);
  visible=true;p.update();await drainPlatformTasks();
  t.mock.timers.tick(1);await drainPlatformTasks();
  assert.equal(opens,2);assert.deepEqual(labels,[410]);
  finish({properties:{length:37}});await drainPlatformTasks();
  assert.deepEqual(labels,[410]);
 }finally{p.destroy();}
});

test('wall clock adjustments cannot skip a provider pause on an unchanged edge',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 let wall=1700000000000,requests=0;
 t.mock.method(Date,'now',()=>wall);
 const map={getZoom:()=>19,queryRenderedFeatures:()=>[edge()],getSource:()=>null};
 const p=createPlatformLengths(map,{delay:0,cooldown:600000,fetcher:async()=>++requests===1?
  {ok:false,status:429}:{ok:true,json:async()=>({properties:{length:280}})}});
 try{
  p.update();t.mock.timers.tick(1);await drainPlatformTasks();
  wall+=3600000;p.update();t.mock.timers.tick(1);await drainPlatformTasks();assert.equal(requests,1);
  wall-=7200000;p.update();t.mock.timers.tick(599998);await drainPlatformTasks();assert.equal(requests,1);
  t.mock.timers.tick(2);await drainPlatformTasks();assert.equal(requests,2);
 }finally{p.destroy();}
});

test('platform tile backoff follows elapsed time across wall clock adjustments',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 let wall=1700000000000,elapsed=100;
 t.mock.method(Date,'now',()=>wall);
 const geometry=stubGeometry({fail:new Set(['way-42'])});
 const p=createPlatformLengths(platformMap(()=>[platformArea('way-42'),platformArea('way-43')]),{
  delay:0,retryDelay:30000,geometry,elapsed:()=>elapsed,
  fetcher:async()=>({ok:true,json:async()=>({properties:{ref:'1'}})})
 });
 try{
  p.update();await drainPlatformTasks();
  assert.deepEqual(geometry.calls,['way-42','way-43']);
  wall+=3600000;elapsed+=29999;p.update();await drainPlatformTasks();
  assert.deepEqual(geometry.calls,['way-42','way-43']);
  wall-=7200000;elapsed+=1;t.mock.timers.tick(1);await drainPlatformTasks();
  assert.deepEqual(geometry.calls,['way-42','way-43','way-42']);
 }finally{p.destroy();}
});

test('a late response to a cancelled area measurement cannot hold up the next platform',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const held=Promise.withResolvers(), calls=[],delivered=[];
 let visible=[platformArea('way-40')];
 const geometry={measure:(key,seeds,signal)=>{
  calls.push({key,signal});
  return key==='way-40'?held.promise:Promise.resolve({length:390,length_estimated:true,length_basis:'mapped_extent'});
 }};
 const p=createPlatformLengths(platformMap(()=>visible),{delay:0,geometry,
  onPlatform:(id,values)=>delivered.push([id,values.length]),fetcher:()=>Promise.reject(Error('no request expected'))});
 try{
  p.update();visible=[platformArea('way-41')];p.update();await drainPlatformTasks();
  assert.equal(calls[0].signal.aborted,true);
  assert.deepEqual(calls.map(c=>c.key),['way-40','way-41']);
  held.resolve({length:500});await drainPlatformTasks();
  assert.deepEqual(delivered,[['way-41',390]]);
 }finally{p.destroy();}
});

test('a cancelled fallback cannot occupy the edge slot or display its obsolete estimate',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const held=Promise.withResolvers(),delivered=[];
 let signal,visible=[edge(1)],calls=0;
 const edgeGeometry={measureCompleteEdge:(id,anchor,parent)=>{signal=parent;return held.promise;}};
 const map={getZoom:()=>19,queryRenderedFeatures:()=>visible,getSource:()=>null};
 const p=createPlatformLengths(map,{delay:0,edgeGeometry,
  onLength:(id,n)=>delivered.push([id,n]),
  fetcher:async()=>++calls===1?{ok:false,status:404}:{ok:true,json:async()=>({properties:{length:410}})}});
 try{
  p.update();p.prioritizeEdge({...edge(1),source:'platformEdges'});
  t.mock.timers.tick(1);await drainPlatformTasks();assert.equal(signal.aborted,false);
  visible=[edge(2)];p.prioritizeEdge({...edge(2),source:'platformEdges'});p.update();await drainPlatformTasks();
  assert.equal(signal.aborted,true);
  t.mock.timers.tick(1);await drainPlatformTasks();assert.equal(calls,2);
  held.resolve(200);await drainPlatformTasks();
  assert.deepEqual(delivered,[['2',410]]);
 }finally{p.destroy();}
});

test('stationary edges recover after rate limits and transient errors without repeating unchanged source data',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
 for(const status of [429,503]){
  let requests=0,draws=0,data;let source={setData:d=>{data=d;draws++;}};const map={getZoom:()=>19,queryRenderedFeatures:()=>[edge()],getSource:()=>source};
  const p=createPlatformLengths(map,{delay:0,cooldown:10,retryDelay:10,fetcher:async()=>++requests===1?{ok:false,status}:{ok:true,json:async()=>({properties:{length:350}})}});
  try{
   p.update();t.mock.timers.tick(1);await drainPlatformTasks();
   t.mock.timers.tick(9);await drainPlatformTasks();assert.equal(requests,1);
   t.mock.timers.tick(2);await drainPlatformTasks();
   assert.equal(requests,2);assert.equal(data.features[0].properties.platform_length,350);const before=draws;p.update();p.update();assert.equal(draws,before);source={setData:d=>{data=d;draws++;}};p.update();assert.equal(draws,before+1);assert.equal(data.features[0].properties.platform_length,350);}finally{p.destroy();}
 }
});

test('a longer straight tile fragment anchors the label ahead of a shorter fragment with more vertices',async()=>{
 const long={...edge(),geometry:{type:'LineString',coordinates:[[0,0],[.002,0]]}},short={...edge(),geometry:{type:'LineString',coordinates:[[0,0],[.00003,.00001],[.00008,.00002],[.0001,0]]}};let data;const map={getZoom:()=>19,queryRenderedFeatures:()=>[short,long],getSource:()=>({setData:d=>data=d})},p=createPlatformLengths(map,{delay:0,fetcher:async()=>({ok:true,json:async()=>({properties:{length:350}})})});
 try{p.update();await new Promise(r=>setTimeout(r,20));assert.deepEqual(data.features[0].geometry.coordinates,[.001,0]);}finally{p.destroy();}
});

test('a completed platform lookup notifies an already open raw-edge inspection',async()=>{
 let complete,shown,controller;const inspected={...edge(),source:'platformEdges'},map={getZoom:()=>19,queryRenderedFeatures:()=>[edge()],getSource:()=>({setData(){}})};
 controller=createPlatformLengths(map,{delay:0,fetcher:()=>new Promise(r=>complete=r),onLength:(id,length)=>{assert.equal(id,'1');assert.equal(length,350);shown=controller.enrich(inspected);}});
 try{controller.update();await new Promise(r=>setTimeout(r,10));assert.equal(controller.enrich(inspected).properties.platform_length,undefined);complete({ok:true,json:async()=>({properties:{length:350}})});await new Promise(r=>setTimeout(r,10));assert.equal(shown.properties.platform_length,350);}finally{controller.destroy();}
});

test('edge references remain labelled before, below and without a valid complete length',async()=>{
 const compiled=createExpression(platformLengthLabel());assert.equal(compiled.result,'success');
 const text=properties=>compiled.value.evaluate({zoom:19},{type:1,properties});
 assert.equal(text({ref:'2'}),'2');assert.equal(text({ref:'2',platform_length:350}),'2 · 350 m');assert.equal(text({platform_length:350}),'350 m');assert.equal(text({ref:'2',platform_length:0}),'2');assert.equal(text({}),'');
 let zoom=17,data,requests=0;const source={setData:d=>data=d},map={getZoom:()=>zoom,getLayer:()=>undefined,queryRenderedFeatures:()=>[edge()],getSource:id=>id==='platformLengths'?source:null};
 const p=createPlatformLengths(map,{delay:0,fetcher:async()=>{requests++;return {ok:true,json:async()=>({properties:{length:null}})};}});
 try{p.update();assert.equal(data.features[0].properties.ref,'2');assert.equal(data.features[0].properties.platform_length,undefined);await new Promise(r=>setTimeout(r,10));assert.equal(requests,0);zoom=19;p.update();await new Promise(r=>setTimeout(r,20));assert.equal(requests,1);assert.equal(data.features[0].properties.ref,'2');assert.equal(data.features[0].properties.platform_length,undefined);}finally{p.destroy();}
});

test('platform references missing from tiles load by typed identity, deduplicate and preserve the correct OSM object',async()=>{
 assert.equal(platformReference(['1','2']),'1 / 2');assert.equal(platformReference(' A ; B '),'A / B');
 assert.equal(platformObjectIdentity({properties:{id:123}}),null);
 const platform={properties:{id:'relation-23',name:'Island platform'},geometry:{type:'Polygon',coordinates:[[[0,0],[.001,0],[.001,.001],[0,.001],[0,0]]]}};
 let data,requests=0,shown,visible=true;const source={setData:d=>data=d},map={getZoom:()=>17,getLayer:()=>({}),queryRenderedFeatures:({layers})=>layers.includes('platform-areas')&&visible?[platform,platform]:[],getSource:id=>id==='platformNumbers'?source:null};
 const p=createPlatformLengths(map,{delay:0,onPlatform:(id)=>shown=p.enrich({...platform,source:'platforms'}),fetcher:async url=>{requests++;assert.ok(url.endsWith('/standard_railway_platforms/relation-23'));return {ok:true,json:async()=>({properties:{ref:['1','2'],name:'Island platform'}})};}});
 try{p.update();await new Promise(r=>setTimeout(r,20));assert.equal(requests,1);assert.equal(data.features.length,1);assert.equal(data.features[0].properties.ref,'1 / 2');assert.equal(shown.properties.ref,'1 / 2');assert.deepEqual(osmObject(data.features[0]),{type:'relation',id:'23'});assert.deepEqual(osmObject(shown),{type:'relation',id:'23'});p.update();await new Promise(r=>setTimeout(r,10));assert.equal(requests,1);visible=false;p.update();assert.equal(data.features.length,0);}finally{p.destroy();}
});

test('platform reference and length requests share one queue and cancel when the infrastructure view is hidden',async()=>{
 let enabled=true,release,requests=0;const platform={properties:{id:'way-23'},geometry:{type:'Point',coordinates:[0,0]}};
 const map={getZoom:()=>19,getLayer:()=>({}),queryRenderedFeatures:({layers})=>layers.includes('platform-edges')?[edge()]:[platform],getSource:()=>({setData(){}})};
 const p=createPlatformLengths(map,{active:()=>enabled,delay:0,fetcher:(url,{signal})=>{requests++;return new Promise((resolve,reject)=>{release=()=>resolve({ok:true,json:async()=>({properties:{length:350}})});signal.addEventListener('abort',()=>reject(new Error('aborted')));});}});
 try{p.update();await new Promise(r=>setTimeout(r,10));assert.equal(requests,1);p.update();assert.equal(requests,1);enabled=false;p.update();await new Promise(r=>setTimeout(r,10));assert.equal(requests,1);}finally{p.destroy();}
});

for(const interruption of ['pan','zoom'])test(`an edge reappearing before its ${interruption} abort settles is immediately requeued`,async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
 let zoom=19,visible=true,requests=0,rejectCancelled,firstSignal,data;const lengths=[];
 const map={getZoom:()=>zoom,getLayer:()=>undefined,queryRenderedFeatures:()=>visible?[edge()]:[],getSource:id=>id==='platformLengths'?{setData:d=>data=d}:null};
 const p=createPlatformLengths(map,{delay:0,retryDelay:30000,onLength:(id,length)=>lengths.push([id,length]),fetcher:(url,{signal})=>{
  requests++;if(requests===1){firstSignal=signal;return new Promise((resolve,reject)=>{rejectCancelled=()=>reject(signal.reason);});}
  return {ok:true,json:async()=>({properties:{length:350}})};
 }});
 try{
  p.update();t.mock.timers.tick(1);assert.equal(requests,1);
  if(interruption==='pan')visible=false;else zoom=18;
  p.update();assert.equal(firstSignal.aborted,true);
  visible=true;zoom=19;p.update();assert.equal(requests,1,'old request still occupies the single request slot');
  rejectCancelled();await new Promise(resolve=>setImmediate(resolve));
  t.mock.timers.tick(1);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests,2,'intentional cancellation must not impose failure backoff or lose the reappeared key');
  assert.equal(data.features[0].properties.platform_length,350);assert.deepEqual(lengths,[['1',350]]);
 }finally{p.destroy();}
});

test('request timeouts retain failure backoff before retrying a still-visible edge',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
 let requests=0,firstSignal,data;const map={getZoom:()=>19,getLayer:()=>undefined,queryRenderedFeatures:()=>[edge()],getSource:id=>id==='platformLengths'?{setData:d=>data=d}:null};
 const p=createPlatformLengths(map,{delay:0,retryDelay:10000,fetcher:(url,{signal})=>{
  requests++;if(requests===1){firstSignal=signal;return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));}
  return {ok:true,json:async()=>({properties:{length:350}})};
 }});
 try{
  p.update();t.mock.timers.tick(1);assert.equal(requests,1);
  t.mock.timers.tick(5000);await new Promise(resolve=>setImmediate(resolve));assert.equal(firstSignal.aborted,true);
  t.mock.timers.tick(9999);await new Promise(resolve=>setImmediate(resolve));assert.equal(requests,1,'timeout must retain retryDelay');
  t.mock.timers.tick(2);await new Promise(resolve=>setImmediate(resolve));assert.equal(requests,2);assert.equal(data.features[0].properties.platform_length,350);
 }finally{p.destroy();}
});

test('zooming below the length threshold cancels only the length request without delaying platform references',async()=>{
 let zoom=19,requests=0;
 const platform={properties:{id:'node-23'},geometry:{type:'Point',coordinates:[0,0]}};
 const map={getZoom:()=>zoom,getLayer:()=>({}),queryRenderedFeatures:({layers})=>layers.includes('platform-edges')?[edge()]:[platform],getSource:()=>({setData(){}})};
 const p=createPlatformLengths(map,{delay:0,retryDelay:10000,fetcher:(url,{signal})=>{
  requests++;
  if(url.includes('platform_edges'))return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('cancelled'))));
  return Promise.resolve({ok:true,json:async()=>({properties:{ref:['3']}})});
 }});
 try{p.update();await new Promise(r=>setTimeout(r,10));assert.equal(requests,1);zoom=18;p.update();await new Promise(r=>setTimeout(r,20));assert.equal(requests,2);assert.equal(p.enrich({...platform,source:'platforms'}).properties.ref,'3');}finally{p.destroy();}
});

test('quickly reopening the view resumes an aborted object without a transient-error cooldown',async()=>{
 let active=true,requests=0,data;const source={setData:d=>data=d};
 const map={getZoom:()=>19,getLayer:()=>undefined,queryRenderedFeatures:()=>[edge()],getSource:id=>id==='platformLengths'?source:null};
 const p=createPlatformLengths(map,{active:()=>active,delay:0,retryDelay:10000,fetcher:(url,{signal})=>{
  if(++requests===1)return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('cancelled'))));
  return Promise.resolve({ok:true,json:async()=>({properties:{length:350}})});
 }});
 try{p.update();await new Promise(r=>setTimeout(r,10));active=false;p.update();active=true;p.update();await new Promise(r=>setTimeout(r,20));assert.equal(requests,2);assert.equal(data.features[0].properties.platform_length,350);}finally{p.destroy();}
});

test('area labels stay inside concave polygons and outside their holes',()=>{
 const concave=[[0,0],[4,0],[4,4],[3,4],[3,1],[1,1],[1,4],[0,4],[0,0]];
 const point=platformLabelAnchor({geometry:{type:'Polygon',coordinates:[concave]}});
 assert.ok(point&&(point[1]<1||point[0]<1||point[0]>3),JSON.stringify(point));
 const outer=[[0,0],[4,0],[4,4],[0,4],[0,0]],hole=[[1,1],[3,1],[3,3],[1,3],[1,1]];
 const feature={geometry:{type:'Polygon',coordinates:[outer,hole]}};
 const at=platformLabelAnchor(feature);assert.ok(at&&(at[0]<1||at[0]>3||at[1]<1||at[1]>3));
 const bounds={getWest:()=>1.2,getEast:()=>2.8,getSouth:()=>1.2,getNorth:()=>2.8};
 assert.equal(platformLabelAnchor(feature,bounds),null,'viewport entirely in a hole has no platform interior');
 const tip={getWest:()=>3.5,getEast:()=>4.5,getSouth:()=>2,getNorth:()=>3};
 const visible=platformLabelAnchor(feature,tip);assert.ok(visible[0]>3.5&&visible[0]<4&&visible[1]>2&&visible[1]<3);
});


test('a larger buffered tile fragment outside the viewport cannot displace the visible fragment',async()=>{
  const polygon=coordinates=>({properties:{id:'way-23'},geometry:{type:'Polygon',coordinates:[coordinates]}});
  const outside=polygon([[0,0],[.01,0],[.01,.001],[0,.001],[0,0]]),visible=polygon([[.019,.0001],[.021,.0001],[.021,.0009],[.019,.0009],[.019,.0001]]);
  const bounds={getWest:()=>.0195,getEast:()=>.0205,getSouth:()=>0,getNorth:()=>.001};let data;
  const map={getZoom:()=>19,getBounds:()=>bounds,queryRenderedFeatures:({layers})=>layers.includes('platform-areas')?[visible,outside]:[],getSource:id=>id==='platformNumbers'?{setData:d=>data=d}:null};
  const tracker=createPlatformLengths(map,{delay:0,geometry:{measure:async()=>({length:350,length_basis:'mapped_line'})},fetcher:async()=>({ok:true,json:async()=>({properties:{ref:['1']}})})});
  try{tracker.update();await new Promise(r=>setTimeout(r,20));assert.equal(data.features.length,1);assert.equal(data.features[0].properties.platform_length,350);assert.ok(data.features[0].geometry.coordinates[0]>=.0195);}finally{tracker.destroy();}
});


test('rotated viewport anchors use projected screen bounds instead of loose geographic bounds',async()=>{
  const {platformScreenAnchor}=await import('../styles/platform-length.mjs');
  const feature={geometry:{type:'Polygon',coordinates:[[[0,0],[4,0],[4,1],[0,1],[0,0]]]}};
  const bounds={getWest:()=>-1,getEast:()=>3,getSouth:()=>-1,getNorth:()=>3};
  const map={getBounds:()=>bounds,getContainer:()=>({clientWidth:100,clientHeight:100}),project:([x,y])=>({x:100*(x+y),y:100*(y-x)+150}),unproject:([x,y])=>({lng:(x-y+150)/200,lat:(x+y-150)/200})};
  assert.ok(map.project(platformLabelAnchor(feature,bounds)).x>100,'geographic rectangle permits an off-screen anchor');
  const point=map.project(platformScreenAnchor(feature,map));assert.ok(point.x>=0&&point.x<=100&&point.y>=0&&point.y<=100);
  const line={geometry:{type:'LineString',coordinates:[[0,0],[4,0]]}};
  const linePoint=map.project(platformScreenAnchor(line,map));assert.ok(linePoint.x>=0&&linePoint.x<=100&&linePoint.y>=0&&linePoint.y<=100);
});


test('large public platform geometry is withheld before quadratic hull and anchor scans',async()=>{
  const {PLATFORM_GEOMETRY_LIMITS,readPlatformResponse}=await import('../styles/platform-length.mjs');
  const count=32000,ring=Array.from({length:count},(_,i)=>[Math.cos(i/count*2*Math.PI)*.001,Math.sin(i/count*2*Math.PI)*.001]);ring.push(ring[0]);
  assert.equal(platformExtent({type:'Polygon',coordinates:[ring]}),0);assert.equal(platformLabelAnchor({geometry:{type:'Polygon',coordinates:[ring]}}),null);
  const body='x'.repeat(PLATFORM_GEOMETRY_LIMITS.responseBytes+1);await assert.rejects(readPlatformResponse(new Response(body)),/response budget/);
  assert.deepEqual(await readPlatformResponse(new Response('{"elements":[]}')),{elements:[]});
});

test('dense platform tiles share one anchor budget and reuse anchors for redraws',async()=>{
 const {PLATFORM_UPDATE_LIMITS}=await import('../styles/platform-length.mjs');
 const ring=Array.from({length:1024},(_,i)=>[.001*Math.cos(i*2*Math.PI/1023),.001*Math.sin(i*2*Math.PI/1023)]);
 const features=Array.from({length:500},(_,i)=>({properties:{id:`way-${i+1}`,ref:'1'},geometry:{type:'Polygon',coordinates:[ring]}}));
 let projects=0,data;
 const map={getZoom:()=>18,getLayer:()=>({}),getContainer:()=>({clientWidth:100,clientHeight:100}),project:([x,y])=>{projects++;return {x:50+x*1000,y:50+y*1000};},unproject:([x,y])=>({lng:(x-50)/1000,lat:(y-50)/1000}),queryRenderedFeatures:({layers})=>layers.includes('platform-edges')?[]:features,getSource:id=>id==='platformNumbers'?{setData:d=>data=d}:null};
 const p=createPlatformLengths(map,{delay:0,fetcher:async()=>({ok:true,json:async()=>({properties:{ref:'1'}})})});
 try{p.update();const first=projects;assert.ok(first>0&&first<PLATFORM_UPDATE_LIMITS.vertices);assert.ok(data.features.length>0&&data.features.length<500);await new Promise(r=>setTimeout(r,15));assert.ok(projects<=first*2+2,'the lookup redraw only projects its label point; its following update may recompute geometry anchors');}finally{p.destroy();}
});


test('separate parts of a multipolygon platform keep their own extents across tiles',async()=>{
 // Two 0.004°-long parts 0.01° apart; one crosses the zoom-15 tile edge at 0.010986°.
 const mp={type:'Feature',properties:{id:'relation-30'},geometry:{type:'MultiPolygon',coordinates:[
  [[[.0095,.002],[.0135,.002],[.0135,.0021],[.0095,.0021],[.0095,.002]]],
  [[[.0235,.002],[.0275,.002],[.0275,.0021],[.0235,.0021],[.0235,.002]]]]}};
 const {geometry}=providerTiles([mp]);
 const measured=await geometry.measure('relation-30',platformTilesFor(mp.geometry.coordinates));
 assert.ok(Math.abs(measured.length-444.78)<.6,String(measured.length));
});
test('an oversized platform tile gives no pieces instead of decoding every feature',async()=>{
 const {platformTilePieces}=await import('../styles/tile-labels.mjs');
 assert.deepEqual(platformTilePieces(new ArrayBuffer(16),'x',{bytes:8,features:1,vertices:1}),[]);
});

test('a narrow buffered platform keeps its full extent at high latitudes and across the date line',async()=>{
 const extent=4096,n=2**15;
 // The shared strip is three vector units wide. At 70° a tolerance
 // expressed as one longitude unit would swallow nearly three in latitude.
 for(const y of [16384,7350,25417])for(const x of [16200,n-1]){
  const id='way-52',other=(x+1)%n;
  const shapes=new Map([[x,[[3000,1000],[4160,1000],[4160,1003],[3000,1003],[3000,1000]]],
    [other,[[-64,1000],[1096,1000],[1096,1003],[-64,1003],[-64,1000]]]]);
  const tiles=createPlatformTileGeometry({tileURL:()=>'{x}',fetcher:async key=>({ok:true,arrayBuffer:async()=>Number(key)}),
   decode:key=>[{type:3,id,extent,geometry:[shapes.get(key)]}]});
  const complete=[[3000,1000],[5192,1000],[5192,1003],[3000,1003],[3000,1000]];
  const expected=platformExtent({type:'Polygon',coordinates:[complete.map(p=>tileToLngLat(15,x,y,extent,p))]});
  for(const seed of [x,other]){
   const result=await tiles.measure(id,[[seed,y]]);
   assert.equal(result.length_estimated,true);
   assert.ok(Math.abs(result.length-expected)<.01,JSON.stringify({x,y,seed,expected,length:result.length}));
  }
 }
});
test('interlocking multipolygon parts with overlapping bounds stay separate',async()=>{
 const {ringsOverlap}=await import('../styles/platform-length.mjs');
 // An L-shape and a block tucked into its corner: bounds overlap, rings do not meet.
 const l=[[0,0],[10,0],[10,1],[1,1],[1,10],[0,10],[0,0]],block=[[3,3],[9,3],[9,9],[3,9],[3,3]];
 assert.equal(ringsOverlap(l,block),false);
 assert.equal(ringsOverlap(l,[[9,0.5],[12,0.5],[12,2],[9,2],[9,0.5]]),true,'overlapping pieces share area');
 assert.equal(ringsOverlap(block,[[4,4],[5,4],[5,5],[4,5],[4,4]]),true,'a hole lies inside its outer ring');
 assert.equal(ringsOverlap([[0,4],[10,4],[10,5],[0,5],[0,4]],[[4,0],[5,0],[5,10],[4,10],[4,0]]),true,'crossing bars share area without a corner inside the other');
});
test('multipolygon parts that only touch keep their own extents',async()=>{
 const {ringsOverlap}=await import('../styles/platform-length.mjs');
 const a=[[0,0],[4,0],[4,1],[0,1],[0,0]];
 assert.equal(ringsOverlap(a,[[4,1],[8,1],[8,2],[4,2],[4,1]]),false,'corner to corner');
 assert.equal(ringsOverlap(a,[[4,0],[8,0],[8,1],[4,1],[4,0]]),false,'end to end along an edge');
 assert.equal(ringsOverlap(a,[[4.001,1.001],[8,1],[8,2],[4,2],[4.001,1.001]],.01),false,'a corner rounded slightly differently still only touches');
 // Two 0.004°-long parts meeting end to end at one corner, across a zoom-15 tile edge.
 const mp={type:'Feature',properties:{id:'relation-32'},geometry:{type:'MultiPolygon',coordinates:[
  [[[.0065,.002],[.0105,.002],[.0105,.0021],[.0065,.0021],[.0065,.002]]],
  [[[.0105,.0021],[.0145,.0021],[.0145,.0022],[.0105,.0022],[.0105,.0021]]]]}};
 const {geometry}=providerTiles([mp]);
 const measured=await geometry.measure('relation-32',platformTilesFor(mp.geometry.coordinates));
 assert.ok(Math.abs(measured.length-444.78)<1,String(measured.length));
});
test('a multipolygon part in tiles the first measurement never read is measured when it comes into view',async()=>{
 // A 0.002° part and a 0.004° part about three zoom-15 tiles apart.
 const short=[[[.0015,.002],[.0035,.002],[.0035,.0021],[.0015,.0021],[.0015,.002]]],long=[[[.0365,.002],[.0405,.002],[.0405,.0021],[.0365,.0021],[.0365,.002]]];
 const tiles=providerTiles([{type:'Feature',properties:{id:'relation-31'},geometry:{type:'MultiPolygon',coordinates:[short,long]}}]);
 let visible=short,data;
 const map={getZoom:()=>19,getLayer:()=>({}),queryRenderedFeatures:({layers})=>layers.includes('platform-edges')?[]:[{properties:{id:'relation-31'},geometry:{type:'Polygon',coordinates:visible}}],getSource:id=>id==='platformNumbers'?{setData:d=>data=d}:null};
 const p=createPlatformLengths(map,{delay:0,geometry:tiles.geometry,fetcher:async()=>({ok:true,json:async()=>({properties:{ref:'1'}})})});
 try{
  p.update();await new Promise(r=>setTimeout(r,30));
  assert.ok(Math.abs(data.features[0].properties.platform_length-222.4)<.6,String(data.features[0].properties.platform_length));
  const read=tiles.requests.length;p.update();await new Promise(r=>setTimeout(r,20));assert.equal(tiles.requests.length,read,'the same part is not measured again');
  visible=long;p.update();await new Promise(r=>setTimeout(r,30));
  assert.ok(Math.abs(data.features[0].properties.platform_length-444.78)<.6,String(data.features[0].properties.platform_length));
  visible=short;p.update();await new Promise(r=>setTimeout(r,20));
  assert.ok(Math.abs(data.features[0].properties.platform_length-444.78)<.6,'the longest part measured so far is kept');
  assert.equal(p.enrich({source:'platforms',properties:{id:'relation-31'}}).properties.measuredTiles,undefined);
 }finally{p.destroy();}
});
test('grouping densely drawn interlocking parts stays within a work budget and gives no length',async()=>{
 // Two comb-shaped parts whose teeth interlock without touching: bounds overlap and every pair must be compared.
 const comb=(teeth,flip)=>{const ring=[],w=.00002,h=.0003,y0=flip?.0023:.002;for(let k=0;k<teeth;k++){const x=.0005+k*2*w+(flip?w:0);ring.push([x,y0],[x+w*.8,y0],[x+w*.8,flip?y0-h:y0+h],[x,flip?y0-h:y0+h]);}
  const last=ring.at(-1);ring.push([last[0],y0+(flip?.00005:-.00005)],[ring[0][0],y0+(flip?.00005:-.00005)],ring[0]);return ring;};
 const mp={type:'Feature',properties:{id:'relation-33'},geometry:{type:'MultiPolygon',coordinates:[[comb(300,false)],[comb(300,true)]]}};
 const {geometry}=providerTiles([mp]);
 const started=performance.now(),measured=await geometry.measure('relation-33',platformTilesFor(mp.geometry.coordinates));
 assert.equal(measured,null);assert.ok(performance.now()-started<1000,`took ${performance.now()-started} ms`);
});
test('every visible part of a multipolygon platform seeds its measurement, not only the labelled one',async()=>{
 // A compact 0.003° square (the larger diagonal, so it labels the platform) and
 // a long thin 0.004° part about three zoom-15 tiles apart, both on screen at once.
 const short=[[[.0015,.002],[.0045,.002],[.0045,.005],[.0015,.005],[.0015,.002]]],long=[[[.0365,.002],[.0405,.002],[.0405,.0021],[.0365,.0021],[.0365,.002]]];
 const tiles=providerTiles([{type:'Feature',properties:{id:'relation-34'},geometry:{type:'MultiPolygon',coordinates:[short,long]}}]);
 let data;
 // The short part comes first; a renderer may return either fragment as the label anchor.
 const fragments=[{properties:{id:'relation-34'},geometry:{type:'Polygon',coordinates:short}},{properties:{id:'relation-34'},geometry:{type:'Polygon',coordinates:long}}];
 const map={getZoom:()=>19,getLayer:()=>({}),queryRenderedFeatures:({layers})=>layers.includes('platform-edges')?[]:fragments,getSource:id=>id==='platformNumbers'?{setData:d=>data=d}:null};
 const p=createPlatformLengths(map,{delay:0,geometry:tiles.geometry,fetcher:async()=>({ok:true,json:async()=>({properties:{ref:'1'}})})});
 try{
  p.update();await new Promise(r=>setTimeout(r,40));
  assert.ok(Math.abs(data.features[0].properties.platform_length-444.78)<.6,String(data.features[0].properties.platform_length));
 }finally{p.destroy();}
});
test('a platform area crossing the antimeridian is measured as one part',async()=>{
 const crossing={type:'Feature',properties:{id:'way-35'},geometry:{type:'Polygon',coordinates:[[[179.998,.002],[180.002,.002],[180.002,.0021],[179.998,.0021],[179.998,.002]]]}};
 const {geometry,requests}=providerTiles([crossing]);
 const measured=await geometry.measure('way-35',platformTilesFor([[179.999,.002]]));
 assert.ok(Math.abs(measured.length-444.78)<.6,String(measured?.length));
 assert.ok(requests.some(url=>/\/15\/0\//.test(url)),'the wrapped first tile column is read');
});
// Measurement stub: platforms listed in `hang` wait until aborted, those in `fail` reject.
function stubGeometry({hang=new Set(),fail=new Set()}={}){
 const calls=[],signals=new Map();
 return {calls,signals,measure:(id,seeds,signal)=>{calls.push(id);signals.set(id,signal);
  if(hang.has(id))return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
  if(fail.has(id))return Promise.reject(new Error('tile unavailable'));
  return Promise.resolve({length:100,length_estimated:true,length_basis:'mapped_extent',tiles:seeds.map(([x,y])=>`${x}/${y}`)});}};
}
const platformArea=id=>({properties:{id},geometry:{type:'Polygon',coordinates:[[[.0015,.002],[.0035,.002],[.0035,.0021],[.0015,.0021],[.0015,.002]]]}});
function platformMap(visible){
 return {getZoom:()=>19,getLayer:()=>({}),queryRenderedFeatures:({layers})=>layers.includes('platform-edges')?[]:visible(),getSource:id=>id==='platformNumbers'?{setData:()=>{}}:null};
}
test('a measurement for a platform no longer in view is cancelled and frees the slot',async()=>{
 const geometry=stubGeometry({hang:new Set(['way-40'])});let visible=[platformArea('way-40')];
 const p=createPlatformLengths(platformMap(()=>visible),{delay:0,geometry,fetcher:async()=>({ok:true,json:async()=>({properties:{ref:'1'}})})});
 try{
  p.update();await new Promise(r=>setTimeout(r,10));assert.deepEqual(geometry.calls,['way-40']);
  visible=[platformArea('way-41')];p.update();await new Promise(r=>setTimeout(r,10));
  assert.equal(geometry.signals.get('way-40').aborted,true);
  assert.deepEqual(geometry.calls,['way-40','way-41'],'the newly visible platform is measured at once');
 }finally{p.destroy();}
});
test('a platform whose tiles keep failing does not hold back the others',async()=>{
 const geometry=stubGeometry({fail:new Set(['way-42'])}),retryDelay=400;
 const until=async(done,ms)=>{const stop=Date.now()+ms;while(!done()&&Date.now()<stop)await new Promise(r=>setTimeout(r,5));};
 const p=createPlatformLengths(platformMap(()=>[platformArea('way-42'),platformArea('way-43')]),{delay:0,retryDelay,geometry,fetcher:async()=>({ok:true,json:async()=>({properties:{ref:'1'}})})});
 try{
  const started=Date.now();p.update();await until(()=>geometry.calls.includes('way-43'),retryDelay/2);
  assert.deepEqual(geometry.calls.slice(0,2),['way-42','way-43'],'the next platform is measured after one fails');
  if(Date.now()-started<retryDelay)assert.equal(geometry.calls.filter(id=>id==='way-42').length,1,'the failed one waits');
  await until(()=>geometry.calls.filter(id=>id==='way-42').length>1,retryDelay*5);
  assert.equal(geometry.calls.filter(id=>id==='way-42').length,2,'and is tried again after the delay');
  assert.ok(Date.now()-started>=retryDelay-5,'not before the delay');
 }finally{p.destroy();}
});
test('a tile is rejected by its vertex count before any geometry is built',async()=>{
 const {platformTilePieces,geometryVertices}=await import('../styles/tile-labels.mjs');
 const {VectorTile}=await import('@mapbox/vector-tile'),{default:Pbf}=await import('pbf'),{default:vtpbf}=await import('vt-pbf');
 const ring=Array.from({length:2001},(_,i)=>{const a=i/2000*2*Math.PI;return [.003+.002*Math.cos(a),.003+.002*Math.sin(a)];});
 const index=geojsonvt({type:'FeatureCollection',features:[{type:'Feature',properties:{id:'way-44'},geometry:{type:'Polygon',coordinates:[ring]}}]},{maxZoom:15,indexMaxZoom:15,extent:4096,buffer:64,tolerance:0});
 const [x,y]=platformTilesFor([[.003,.003]])[0],bytes=vtpbf.fromGeojsonVt({platforms:index.getTile(15,x,y)},{version:2});
 const data=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
 const feature=new VectorTile(new Pbf(new Uint8Array(data))).layers.platforms.feature(0),count=geometryVertices(feature);
 assert.equal(count,feature.loadGeometry().reduce((n,r)=>n+r.length,0));assert.ok(count>1000,String(count));
 const proto=Object.getPrototypeOf(feature),load=proto.loadGeometry;let built=0;proto.loadGeometry=function(){built++;return load.call(this);};
 try{
  assert.deepEqual(platformTilePieces(data,'platforms',{bytes:1<<20,features:10,vertices:count-1}),[]);assert.equal(built,0);
  assert.equal(platformTilePieces(data,'platforms',{bytes:1<<20,features:10,vertices:count})[0].geometry[0].length,count);
 }finally{proto.loadGeometry=load;}
});

test('Atlas edge lengths and platform numbers render and inspect with no per-object provider requests',async t=>{
 const boarding=edge(42);
 boarding.source='platformEdges';
 Object.assign(boarding.properties,{length:321.5,atlas_platform:true});
 const platform={source:'platforms',properties:{id:'node-11',ref:'4',atlas_platform:true},geometry:{type:'Point',coordinates:[.1,.1]}};
 const drawn={},reads=[];
 const map={getZoom:()=>19,queryRenderedFeatures:({layers})=>layers.includes('platform-edges')?[boarding]:[platform],
  getSource:name=>({setData:data=>drawn[name]=data.features})};
 const lengths=createPlatformLengths(map,{delay:0,fetcher:async url=>{reads.push(url);throw Error('offline');}});
 t.after(()=>lengths.destroy());
 lengths.update();
 await new Promise(resolve=>setTimeout(resolve,20));
 assert.deepEqual(reads,[]);
 assert.equal(drawn.platformLengths[0].properties.platform_length,321.5);
 assert.equal(drawn.platformNumbers[0].properties.ref,'4');
 assert.equal(lengths.enrich(boarding).properties.platform_length,321.5);
 assert.equal(lengths.enrich(platform).properties.ref,'4');
});
