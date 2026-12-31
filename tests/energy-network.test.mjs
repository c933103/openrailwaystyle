import test from 'node:test';
import assert from 'node:assert/strict';
import {powerFacilityEnergyRows} from '../styles/power-facilities.mjs';
import {energyNetworkKind,energyNetworkGeoJSON,railRelationship} from '../scripts/energy-network-data.mjs';
const way=(id,points,tags)=>({type:'way',id,tags,geometry:points.map(([lon,lat])=>({lon,lat}))});
const area=way(1,[[0,0],[.001,0],[.001,.001],[0,.001],[0,0]],{industrial:'refinery'});
test('civil electricity and all supply domains are classified from their own tags',()=>{
  for(const [tags,domain,minzoom] of [[{power:'line',voltage:'400000'},'electricity',5],[{power:'minor_line'},'electricity',12],[{power:'generator','generator:source':'battery'},'battery',10],[{man_made:'pipeline',substance:'hydrogen'},'hydrogen',8],[{man_made:'pipeline',substance:'water'},'water',10],[{industrial:'refinery'},'fuel',8],[{resource:'coal'},'coal',9]]){
    const kind=energyNetworkKind(tags);assert.equal(kind.domain,domain);assert.equal(kind.minzoom,minzoom);
  }
  assert.equal(energyNetworkKind({name:'Railway hydrogen depot'}),null);
  assert.equal(energyNetworkKind({'disused:power':'plant'}).state,'disused');
});
test('rail intersection, 35m adjacency and civil absence remain distinct evidence',()=>{
  const crossing=[{id:'way-2',line:[[-.001,.0005],[.002,.0005]]}];
  assert.match(railRelationship(area,crossing).siding_evidence,/intersects/);
  assert.equal(railRelationship(area,crossing).rail_served,false);
  assert.equal(railRelationship(area,crossing).intersecting_track,'way-2');
  const near=[{id:'way-3',line:[[.0012,0],[.0012,.001]]}];
  assert.match(railRelationship(area,near).siding_evidence,/connection unverified/);
  assert.equal(railRelationship(area,near).rail_served,false);
  assert.equal(railRelationship(area,near).nearby_track,'way-3');
  assert.equal(railRelationship(area,[{id:'way-4',line:[[.002,0],[.002,.001]]}]).supply_tier,'civil_network');
});
test('tracks within a multipolygon hole do not establish a rail-served site',()=>{
  const hole=way(9,[[.0002,.0002],[.0008,.0002],[.0008,.0008],[.0002,.0008],[.0002,.0002]],{});
  const relation={type:'relation',id:3,tags:{type:'multipolygon',industrial:'refinery'},members:[{type:'way',role:'outer',geometry:area.geometry},{type:'way',role:'inner',geometry:hole.geometry}]};
  assert.equal(railRelationship(relation,[{id:'way-8',line:[[.0003,.0003],[.0004,.0004]]}]).rail_served,false);
});
test('raw fuel tags survive and unknown fuel is never invented',()=>{
  const data=energyNetworkGeoJSON([{type:'node',id:6,lon:0,lat:0,tags:{railway:'fuel','fuel:diesel':'no','fuel:hydrogen':'yes'}},{type:'node',id:7,lon:1,lat:1,tags:{railway:'fuel'}}]);
  assert.equal(data.features[0].properties['fuel:diesel'],'no');
  assert.equal(data.features[0].properties['fuel:hydrogen'],'yes');
  assert.equal(data.features[1].properties['fuel:diesel'],undefined);
  assert.equal(data.features[0].properties.supply_tier,'trackside');
});
test('invalid energy geometry fails instead of certifying a partial feature',()=>{
  assert.throws(()=>energyNetworkGeoJSON([{type:'way',id:1,tags:{power:'line'},geometry:[{lon:0,lat:0}]}]),/Incomplete/);
});
test('complete-only extract builder checks filter provenance and emits readable bundles',async t=>{
  const {mkdtemp,readFile,writeFile,readdir,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');const {join}=await import('node:path');
  const {gunzipSync}=await import('node:zlib');
  const {buildExtractEnergyNetwork}=await import('../scripts/build-extract-energy-network.mjs');
  const {currentFilter}=await import('../scripts/extract-release.mjs');
  const {decodeBundle}=await import('../styles/tile-bundles.mjs');
  const dir=await mkdtemp(join(tmpdir(),'energy-network-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const report={schema:1,regions:2,oldestTimestamp:'2026-11-01T00:00:00Z',newestTimestamp:'2026-11-02T00:00:00Z',missingNodeRefs:0,missingRegions:[],selectionFilters:{region:currentFilter('region'),gap:currentFilter('gap/0')}};
  const read=async(pbf,{keep,onElement})=>{for(const e of [area,{type:'node',id:20,lon:.0005,lat:.0005,tags:{power:'transformer'}}])if(keep(e))onElement(e);return {withoutGeometry:0};};
  await assert.rejects(buildExtractEnergyNetwork('fixture',{...report,selectionFilters:{}},dir,{read}),/current selection filters/);
  assert.equal(await buildExtractEnergyNetwork('fixture',{...report,missingRegions:['gap']},dir,{read}),null);
  assert.deepEqual(await readdir(dir),[]);
  const output=join(dir,'snapshot');
  const phases=[];
  const manifest=await buildExtractEnergyNetwork('fixture',report,output,{read,observe:phase=>phases.push(phase)});
  const fixtureElements=[area,{type:'node',id:20,lon:.0005,lat:.0005,tags:{power:'transformer'}}];
  const exported=JSON.parse(gunzipSync(await readFile(join(output,'energy-network.geojson.gz'))).toString('utf8'));
  assert.deepEqual(exported,energyNetworkGeoJSON(fixtureElements),'streamed GeoJSON preserves exact feature properties and ordering');
  assert.deepEqual(phases.map(p=>p.stage),
    ['input:start','input:done','relations:start','relations:done','classification:start','classification:done','density:done',
      ...Array.from({length:3},()=>['tier:start','tier:tiles','tier:bundles','tier:done']).flat(),'export:start','export:done']);
  assert.ok(phases.every(p=>p.rss>0&&p.heapUsed>0&&p.external>=0),'every phase records real process memory');
  await assert.rejects(buildExtractEnergyNetwork('fixture',report,output,{read}),/already exists/);
  const {validateEnergyNetwork}=await import('../scripts/validate-energy-network.mjs');
  assert.deepEqual(await validateEnergyNetwork(output),manifest);
  const {measureEnergyNetwork}=await import('../scripts/measure-energy-network.mjs');
  const budget=await measureEnergyNetwork(output);assert.equal(budget.withinBudget,true);assert.equal(budget.pitchedAndGlobeVerified,false);assert.equal(budget.rotatedViewsVerified,false);assert.equal(budget.viewport.bearing,0);assert.equal(budget.tiers.length,10);
  assert.equal(manifest.complete,true);assert.equal(manifest.features,2);assert.ok(manifest.largestBundleBytes<350000);
  assert.deepEqual(JSON.parse(await readFile(join(output,'overview/index.json'))).bundles,[], 'z8+ refinery is absent from coarse overview');
  const index=JSON.parse(await readFile(join(output,'detail/index.json')));
  const bytes=gunzipSync(await readFile(join(output,`detail/12/${index.bundles[0]}.bundle.gz`)));
  const tiles=decodeBundle(bytes);assert.ok(tiles.size>0);
  const {createEnergyNetworkProtocol}=await import('../styles/energy-network.mjs');
  const requests=[];const root=new URL('https://atlas.test/energy/');
  const protocol=createEnergyNetworkProtocol({root,active:()=>true,fetcher:async url=>{const path=new URL(url).pathname.slice('/energy/'.length);requests.push(path);return new Response(await readFile(join(output,path)));}});
  const coordinate=[...tiles.keys()][0];
  const loaded=await protocol({url:`energynetwork://detail/${coordinate}`},new AbortController());
  assert.deepEqual(new Uint8Array(loaded.data),new Uint8Array(tiles.get(coordinate)));
  assert.equal(requests.length,3,'one manifest, one index and one required bundle');
  await writeFile(join(output,'manifest.json'),JSON.stringify({...manifest,bytes:manifest.bytes+1}));
  await assert.rejects(validateEnergyNetwork(output),/size mismatch/);

  const {VectorTile}=await import('@mapbox/vector-tile');const {default:Pbf}=await import('pbf');
  const records=[];for(const data of tiles.values()){const layer=new VectorTile(new Pbf(data)).layers.atlas_energy_network;for(let i=0;i<layer.length;i++)records.push(layer.feature(i));}
  assert.ok(records.some(f=>f.type===1&&f.properties.energy_kind==='transformer'&&f.properties.energy_minzoom===13),'detail retains high-zoom point threshold');
  assert.ok(records.some(f=>f.type===3&&f.properties.energy_kind==='refinery'),'detail retains area geometry');
});

test('closed line circuits remain lines, and detailed points stay out of overview',async()=>{
  for(const tags of [{power:'line'},{power:'cable'},{power:'minor_line'},{man_made:'pipeline',substance:'gas'}]){
    const feature=energyNetworkGeoJSON([way(900,[[0,0],[.001,0],[.001,.001],[0,0]],tags)]).features[0];
    assert.equal(feature.geometry.type,'LineString');
  }
});
test('oversized bundles refuse publication without dropping source features',async t=>{
 const {mkdtemp,readdir,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const {randomBytes}=await import('node:crypto');
 const {buildExtractEnergyNetwork}=await import('../scripts/build-extract-energy-network.mjs');const {currentFilter}=await import('../scripts/extract-release.mjs');
 const dir=await mkdtemp(join(tmpdir(),'energy-limit-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const report={schema:1,regions:1,oldestTimestamp:'2026-11-01T00:00:00Z',newestTimestamp:'2026-11-01T00:00:00Z',missingNodeRefs:0,missingRegions:[],selectionFilters:{region:currentFilter('region'),gap:currentFilter('gap/0')}};
 const element={...area,tags:{...area.tags,name:randomBytes(500000).toString('base64')}};
 const read=async(pbf,{onElement})=>{onElement(element);return {withoutGeometry:0};};
 await assert.rejects(buildExtractEnergyNetwork('fixture',report,join(dir,'snapshot'),{read}),/350 KB/);
 assert.deepEqual(await readdir(dir),[],'no incomplete output or stale manifest');
});

test('closed network circuits never establish site interiors',()=>{
 for(const tags of [{power:'line'},{power:'cable'},{man_made:'pipeline',substance:'gas'},{'disused:man_made':'pipeline',substance:'gas'}]){
  const circuit=way(101,[[0,0],[.01,0],[.01,.01],[0,.01],[0,0]],tags);
  const track=way(102,[[.004,.004],[.005,.005]],{railway:'rail'});
  const feature=energyNetworkGeoJSON([circuit,track]).features[0];
  assert.equal(feature.geometry.type,'LineString');assert.equal(feature.properties.rail_served,false);
  assert.equal(railRelationship(circuit,[{id:'way-102',line:[[.004,.004],[.005,.005]]}]).rail_served,false);
 }
});
test('lifecycle types retain shared descriptors with explicit prefixed precedence',()=>{
 assert.equal(energyNetworkKind({'disused:man_made':'pipeline',substance:'gas'}).domain,'fuel');
 assert.equal(energyNetworkKind({'disused:man_made':'storage_tank',content:'hydrogen'}).domain,'hydrogen');
 assert.equal(energyNetworkKind({'disused:man_made':'pipeline',substance:'gas','disused:substance':'water'}).domain,'water');
 assert.equal(energyNetworkKind({'disused:power':'line',voltage:'400000'}).minzoom,5);
 assert.equal(energyNetworkKind({man_made:'pipeline','disused:substance':'gas'}),null);
});

test('detail tile geometry preserves an eleven-metre site footprint',async()=>{
 const {networkTiles}=await import('../scripts/build-extract-energy-network.mjs');
 const {VectorTile}=await import('@mapbox/vector-tile');const {default:Pbf}=await import('pbf');
 const data=energyNetworkGeoJSON([way(200,[[.0001,.0001],[.0002,.0001],[.0002,.0002],[.0001,.0002],[.0001,.0001]],{man_made:'storage_tank',content:'hydrogen'})]);
 const tiles=networkTiles(data,{minZoom:12,maxZoom:14});
 const tile=tiles.get('14/8192/8191');assert.ok(tile);
 const feature=new VectorTile(new Pbf(tile)).layers.atlas_energy_network.feature(0).toGeoJSON(8192,8191,14);
 const points=feature.geometry.coordinates.flat();
 const width=(Math.max(...points.map(p=>p[0]))-Math.min(...points.map(p=>p[0])))*111195;
 assert.ok(Math.abs(width-11.1195)<1,`eleven-metre footprint became ${width} metres`);
});

test('individual generation equipment is retained at detail zoom without delaying the plant',async()=>{
  const {networkTiles}=await import('../scripts/energy-network-tiles.mjs');
  const {VectorTile}=await import('@mapbox/vector-tile');
  const {default:Pbf}=await import('pbf');
  const panel='solar_photovoltaic_panel',collector='solar_thermal_collector';
  const item=(type,extra={})=>({power:'generator','generator:type':type,...extra});
  for(const type of [panel,collector,' '+panel.toUpperCase()+' ',panel+';'+collector]){
    assert.equal(energyNetworkKind(item(type)).minzoom,14);
    assert.equal(energyNetworkKind({'proposed:power':'generator','generator:type':type}).minzoom,14);
    assert.equal(energyNetworkKind({'disused:power':'generator','disused:generator:type':type,'generator:type':'steam_turbine'}).minzoom,14);
  }
  for(const tags of [item(panel+'s'),item('steam_turbine'),item(panel+';steam_turbine'),
    {power:'generator','generator:source':'solar'},item(''),{power:'generator'},
    {'proposed:power':'generator','generator:type':panel,'proposed:generator:type':'horizontal_axis'}])
    assert.equal(energyNetworkKind(tags).minzoom,11);
  assert.equal(energyNetworkKind(item(panel,{'generator:source':'battery'})).minzoom,10);
  const plant={power:'plant','plant:source':'solar','generator:type':panel};
  assert.equal(energyNetworkKind(plant).minzoom,9);
  const point=(id,tags)=>({type:'node',id,lat:26.3,lon:57.5,tags});
  const polygon=way(2,[[57.5,26.3],[57.501,26.3],[57.501,26.301],[57.5,26.301],[57.5,26.3]],item(collector));
  const set=energyNetworkGeoJSON([point(1,item(panel)),polygon,point(3,plant),point(4,item('steam_turbine'))]);
  assert.equal(set.features.length,4);
  const at=new Map();
  for(const [key,body] of networkTiles(set,{minZoom:9,maxZoom:14})){
    const zoom=Number(key.split('/')[0]);
    const layer=new VectorTile(new Pbf(body)).layers.atlas_energy_network;
    const ids=at.get(zoom)??new Set();
    for(let i=0;i<layer.length;i++)ids.add(Number(layer.feature(i).properties.osm_id));
    at.set(zoom,ids);
  }
  for(let z=9;z<=14;z++)assert.deepEqual(at.get(z),new Set(z<11?[3]:z<14?[3,4]:[1,2,3,4]));
});

test('extra-high-voltage grid begins at the plan zoom five',async()=>{
 const {networkTiles}=await import('../scripts/build-extract-energy-network.mjs');
 const data=energyNetworkGeoJSON([way(300,[[0,0],[1,1]],{power:'line',voltage:'400000'})]);
 assert.equal(data.features[0].properties.energy_minzoom,5);
 const {ENERGY_TIERS}=await import('../scripts/energy-network-schema.mjs');
 assert.equal(ENERGY_TIERS.overview.minzoom,5);
 assert.ok([...networkTiles(data,{minZoom:5,maxZoom:7}).keys()].some(k=>k.startsWith('5/')));
});

test('named supply domains preserve explicit material and unknown pumping contents',()=>{
 for(const [tags,kind,domain,zoom] of [
 [{man_made:'goods_conveyor',resource:'coal'},'coal_conveyor','coal',12],
 [{man_made:'petroleum_well',substance:'gas'},'petroleum_well','fuel',12],
 [{man_made:'storage_tank',content:'coal'},'storage','coal',10],
 [{man_made:'pumping_station',substance:'gas'},'pumping_station','fuel',11],
 [{man_made:'pumping_station'},'pumping_station','unknown',11],
 [{man_made:'water_tank'},'water_tank','water',11],
 [{railway:'fuel','fuel:hydrogen':'yes'},'fuel','hydrogen',11],
 [{railway:'insulator'},'insulator','electricity',14],
 [{industrial:'oil_field'},'oil_field','fuel',9],
 [{industrial:'coal_washery'},'coal_washery','coal',10],
 ]){const actual=energyNetworkKind(tags);assert.equal(actual.kind,kind);assert.equal(actual.domain,domain);assert.equal(actual.minzoom,zoom);}
 assert.equal(energyNetworkKind({man_made:'goods_conveyor',resource:'gravel'}),null);
 const conveyor=energyNetworkGeoJSON([way(400,[[0,0],[.001,0],[.001,.001],[0,0]],{man_made:'goods_conveyor',resource:'coal'})]).features[0];assert.equal(conveyor.geometry.type,'LineString');assert.equal(conveyor.properties.energy_line_style,'coal');
});

test('material descriptors do not preempt lifecycle feature types',()=>{
 const conveyor={'disused:man_made':'goods_conveyor',resource:'coal'};
 assert.deepEqual(energyNetworkKind(conveyor),{kind:'coal_conveyor',domain:'coal',minzoom:12,state:'disused'});
 assert.equal(energyNetworkGeoJSON([way(912,[[0,0],[.001,0],[.001,.001],[0,0]],conveyor)]).features[0].geometry.type,'LineString');
 assert.deepEqual(energyNetworkKind({'proposed:man_made':'petroleum_well',resource:'oil'}),{kind:'petroleum_well',domain:'fuel',minzoom:12,state:'proposed'});
 assert.equal(energyNetworkKind({power:'plant','disused:man_made':'goods_conveyor',resource:'coal'}).kind,'plant');
 assert.equal(energyNetworkKind({'disused:resource':'coal'}).state,'disused');
 assert.equal(energyNetworkKind({resource:'coal',disused:'yes'}).state,'disused');
 assert.equal(energyNetworkKind({resource:'oil',proposed:'yes'}).state,'proposed');
});

test('shared railway loading rack is geometry evidence, without proximity or hole inference',()=>{
 const rack=(lon,lat)=>({type:'node',id:90,lon,lat,tags:{railway:'loading_rack'}});
 const feature=(site,r)=>energyNetworkGeoJSON([site,r]).features.find(f=>f.id===`${site.type}-${site.id}`);
 const recorded=feature(area,rack(.0005,.0005)).properties;
 assert.match(recorded.siding_evidence,/loading rack intersects site/);
 assert.equal(recorded.loading_rack_evidence,'node-90');
 assert.equal(recorded.rail_sidings,undefined);
 assert.equal(recorded.rail_served,false);
 assert.equal(recorded.supply_tier,'civil_network');
 assert.equal(feature(area,rack(.00101,.0005)).properties.rail_served,false);
 assert.equal(feature(area,{...rack(.0005,.0005),tags:{'disused:railway':'loading_rack'}}).properties.rail_served,false);
 assert.equal(feature(area,{...rack(.0005,.0005),tags:{railway:'loading_rack',proposed:'yes'}}).properties.rail_served,false);
 const hole=way(9,[[.0002,.0002],[.0008,.0002],[.0008,.0008],[.0002,.0008],[.0002,.0002]],{});
 const site={type:'relation',id:3,tags:{type:'multipolygon',industrial:'refinery'},members:[{type:'way',role:'outer',geometry:area.geometry},{type:'way',role:'inner',geometry:hole.geometry}]};
 assert.equal(feature(site,rack(.0005,.0005)).properties.rail_served,false);
});
test('traction frequency and mapped circuit evidence control line visibility while civil plants remain contextual',()=>{
 for(const frequency of ['16.7','25']){const line=energyNetworkGeoJSON([way(1,[[0,0],[.001,0]],{power:'line',frequency})]).features[0];assert.equal(line.properties.energy_minzoom,5);assert.equal(line.properties.energy_line_style,'traction');}
 const facility={type:'node',id:90,lon:0,lat:0,tags:{power:'substation',usage:'traction',voltage:'15000',frequency:'50'}};
 const line={...way(1,[[0,0],[.001,0]],{power:'line',voltage:'15000',frequency:'50'}),nodes:[90,91]};
 const props=energyNetworkGeoJSON([facility,line]).features.find(f=>f.id==='way-1').properties;
 assert.match(props.circuit_connection_basis,/Shared node/);assert.equal(props.energy_minzoom,9);assert.equal(props.energy_line_style,'grid');assert.equal(props.traction_basis,undefined);
 assert.equal(energyNetworkGeoJSON([{...area,tags:{power:'plant'}}]).features[0].properties.energy_minzoom,9);
 const plant=(line,tags)=>energyNetworkGeoJSON([{...area,tags:{power:'plant'}},way(9,line,{railway:'rail',...tags})]).features.find(f=>f.id==='way-1').properties;
 const crossing=[[0,.0005],[.001,.0005]];
 assert.equal(plant(crossing,{service:'siding'}).energy_minzoom,6);
 assert.equal(plant(crossing,{usage:'main'}).energy_minzoom,9);
 assert.equal(plant([[.00105,0],[.00105,.001]],{service:'siding'}).energy_minzoom,9);
 assert.equal(plant(crossing,{railway:'loading_rack'}).energy_minzoom,9);
});
test('planned removed and inactive tracks never establish current site servicing evidence',()=>{
 const track=tags=>way(992,[[-.001,.0005],[.002,.0005]],tags);
 const props=tags=>energyNetworkGeoJSON([area,track(tags)]).features.find(f=>f.id==='way-1').properties;
 assert.equal(props({railway:'rail',service:'siding'}).rail_served,true);
 for(const state of ['proposed','construction','removed','razed','demolished','abandoned','disused']){
  for(const tags of [{[state+':railway']:'rail'},{railway:'rail',[state]:'yes'}]){
   assert.equal(props(tags).rail_served,false,JSON.stringify(tags));
   assert.equal(props(tags).supply_tier,'civil_network');
  }
 }
});
test('explicit non-area standalone ways retain lines and never create interior site evidence',()=>{
 const ring=[[0,0],[.01,0],[.01,.01],[0,.01],[0,0]];
 for(const tags of [{power:'plant',area:'no'},{'disused:power':'plant',area:'no'},{industrial:'refinery',area:'no'}]){
  const site=way(1,ring,tags),track=way(992,[[.004,.004],[.005,.005]],{railway:'rail'});
  const feature=energyNetworkGeoJSON([site,track]).features.find(f=>f.id==='way-1');
  assert.equal(feature.geometry.type,'LineString');assert.deepEqual(feature.geometry.coordinates,ring);
  assert.equal(feature.properties.rail_served,false);assert.equal(feature.properties.supply_tier,'civil_network');
  assert.equal(railRelationship(site,[{id:'way-992',line:[[.004,.004],[.005,.005]]}]).rail_served,false);
 }
});
test('dateline track edges cannot invent global site intersections',()=>{
 const site=way(1,[[-.001,-.001],[.001,-.001],[.001,.001],[-.001,.001],[-.001,-.001]],{industrial:'refinery'});
 const track=way(993,[[179.9,0],[-179.9,0]],{railway:'rail'});
 const feature=energyNetworkGeoJSON([site,track]).features.find(f=>f.id==='way-1');
 assert.equal(feature.properties.rail_served,false);assert.equal(feature.properties.siding_evidence,'Not recorded');
 const local=way(2,[[179.94,-.001],[179.96,-.001],[179.96,.001],[179.94,.001],[179.94,-.001]],{industrial:'refinery'});
 const near=energyNetworkGeoJSON([local,track]).features.find(f=>f.id==='way-2');
 assert.equal(near.properties.rail_served,false);assert.match(near.properties.siding_evidence,/Dateline.*unverified/);
 const mixed=way(994,[[-.002,0],[.002,0],[179.9,0],[-179.9,0]],{railway:'rail',service:'spur'});
 assert.equal(energyNetworkGeoJSON([site,mixed]).features.find(f=>f.id==='way-1').properties.rail_served,true,'ordinary non-crossing runs retain real intersection evidence');
});
test('spatial bins agree with direct metric adjacency across both datelines and high latitudes',()=>{
 const wrap=x=>((x+180)%360+360)%360-180;
 for(const lat of [-80,0,80,89.99])for(const west of [-179.9999,0,179.9998])for(const direction of [-1,1])for(const metres of [20,34.9,35.1,40]){
  const east=west+.0001,north=lat+.0001;
  const site=way(1,[[west,lat],[east,lat],[east,north],[west,north],[west,lat]],{industrial:'refinery'});
  const lon=wrap((direction===1?east:west)+direction*metres/(111195*Math.cos(lat*Math.PI/180)));
  const line=[[lon,lat],[lon,north]],track=way(994,line,{railway:'rail'});
  const expected=railRelationship(site,[{id:'way-994',line}]);
  assert.equal(expected.nearby_track,metres<=35?'way-994':undefined,'metric threshold stays unchanged');
  assert.equal(expected.rail_served,false);
  const actual=energyNetworkGeoJSON([site,track]).features.find(f=>f.id==='way-1').properties;
  assert.equal(actual.rail_served,expected.rail_served,JSON.stringify({lat,west,direction,metres}));
  assert.equal(actual.nearby_track,expected.nearby_track,JSON.stringify({lat,west,direction,metres}));
 }
 const site=way(1,[[179.9998,0],[179.9999,0],[179.9999,.001],[179.9998,.001],[179.9998,0]],{industrial:'refinery'});
 const adjacent=energyNetworkGeoJSON([site,way(995,[[180,0],[180,.001]],{railway:'rail'})]).features[0].properties;
 assert.equal(adjacent.nearby_track,'way-995','longitude180 shares canonical bin−1800');
 assert.equal(adjacent.rail_served,false);
});
test('wrapped-bin candidates still respect mapped polygon holes',()=>{
 const ring=points=>points.map(([lon,lat])=>({lon,lat}));
 const site={type:'relation',id:1,tags:{type:'multipolygon',industrial:'refinery'},members:[
  {type:'way',role:'outer',geometry:ring([[179.998,0],[179.9998,0],[179.9998,.002],[179.998,.002],[179.998,0]])},
  {type:'way',role:'inner',geometry:ring([[179.9985,.0005],[179.9995,.0005],[179.9995,.0015],[179.9985,.0015],[179.9985,.0005]])}
 ]};
 const track=way(996,[[179.999,.0007],[179.999,.0013]],{railway:'rail'});
 const props=energyNetworkGeoJSON([site,track]).features[0].properties;
 assert.equal(props.rail_served,false);
 assert.equal(props.nearby_track,undefined);
 assert.equal(props.intersecting_track,undefined);
});

test('site evidence is deterministic and preserves a separate loading rack and inspector qualifiers',()=>{
 const rack={type:'node',id:7,lon:.0005,lat:.0005,tags:{railway:'loading_rack'}};
 const line=[[-.001,.0005],[.002,.0005]];
 const main=way(2,line,{railway:'rail',usage:'main'});
 const near=way(3,[[.0011,0],[.0011,.001]],{railway:'rail',service:'siding'});
 const inside=way(4,line,{railway:'narrow_gauge',service:'spur'});
 const props=tracks=>energyNetworkGeoJSON([area,...tracks]).features.find(f=>f.id==='way-1').properties;
 const p=props([near,main,rack,inside,way(5,line,{railway:'rail',service:'siding'})]);
 assert.deepEqual(p,props([way(5,line,{railway:'rail',service:'siding'}),inside,rack,main,near]));
 assert.equal(p.rail_served,true);
 assert.equal(p.rail_sidings,'way-4');
 assert.equal(p.loading_rack_evidence,'node-7');
 const rows=Object.fromEntries(powerFacilityEnergyRows(p));
 assert.equal(rows['Supply role'],'Rail-related site');
 assert.match(rows['Siding evidence'],/siding or spur enters site; servicing unverified.*loading rack/);
 for(const tracks of [[near],[main],[main,near],[near,rack],[rack]]){
  const q=props(tracks);
  assert.equal(q.rail_served,false);
  assert.equal(q.rail_sidings,undefined);
  const rows=Object.fromEntries(powerFacilityEnergyRows(q));
  assert.equal(rows['Supply role'],'Civil network');
  assert.match(rows['Siding evidence'],/unverified/);
 }
 const raw={...area,tags:{...area.tags,rail_sidings:'fake',nearby_track:'fake',intersecting_track:'fake',loading_rack_evidence:'fake',rail_served:'yes'}};
 assert.deepEqual(energyNetworkGeoJSON([raw]).features[0].properties,props([]));
});

test('only a present siding or spur with interior length qualifies, including between distant vertices',()=>{
 const tags={railway:'rail',service:'siding'};
 const classify=(line,overrides={},site=area)=>railRelationship(site,[{id:'way-8',line,tags:{...tags,...overrides}}]);
 const across=[[-1,.0005],[1,.0005]];
 for(const bad of [{service:'yard'},{service:'crossover'},{service:'siding;yard'},{service:''},{bridge:'yes'},{tunnel:'culvert'},{layer:'-1'},{location:'underground'},{area:'yes'},{railway:'rail;abandoned'},{construction:' YES '},{disused:'no;yes'}]){
  const p=classify(across,bad);
  assert.equal(p.rail_served,false,JSON.stringify(bad));
  assert.equal(p.rail_sidings,undefined);
 }
 for(const line of [[[-1,-1],[0,0]],[[0,0],[.001,0]],[[.001,-1],[.001,1]],[[.0004,.0004],[.0004,.0004]]]){
  assert.equal(classify(line).rail_served,false,JSON.stringify(line));
 }
 for(const line of [across,[[.0004,.0004],[.0005,.0005]],[[0,0],[.002,.002]],[[.0004,.0004],[.001,.0004]]]){
  assert.equal(classify(line,{service:' SPUR ',bridge:'no',layer:'0'}).rail_served,true,JSON.stringify(line));
 }
 const hole=way(9,[[.0001,.0001],[.0009,.0001],[.0009,.0009],[.0001,.0009],[.0001,.0001]],{});
 const site={type:'relation',id:3,tags:{type:'multipolygon',industrial:'refinery'},members:[{type:'way',role:'outer',geometry:area.geometry},{type:'way',role:'inner',geometry:hole.geometry}]};
 assert.equal(classify([[.0001,.0001],[.0009,.0001]],{},site).rail_served,false);
 assert.equal(classify([[.0002,.0002],[.0007,.0007]],{},site).rail_served,false);
 assert.equal(classify(across,{},site).rail_served,true,'midpoint alone would only see the hole');
 const slope=way(10,[[123,55],[123.01,55.003],[123.01,55.004],[123,55]],area.tags);
 assert.equal(classify([[123,55],[123.01,55.003]],{},slope).rail_served,false);
 assert.equal(classify([[123,55],[123.01,55.0030001]],{},slope).rail_served,true);
});
