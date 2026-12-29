import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {powerMethodQuery,powerMethodsGeoJSON} from '../scripts/power-method-data.mjs';
import {powerFacility,createPowerFacilityLoader} from '../styles/power-facilities.mjs';
import {powerMethodLayers} from '../scripts/style/layers/power-methods.mjs';
import {featureFilter,validateStyleMin} from '@maplibre/maplibre-gl-style-spec';
import {layerVisibility,annotateLayers} from '../styles/layer-semantics.mjs';
import {osmObject} from '../styles/map-model.mjs';
import {powerSupplyRows, trackSupplyRows} from '../styles/feature-inspector.mjs';
import {railwayThemeProperties} from '../scripts/branch-lines.mjs';
const prefixes=['','construction:','proposed:','disused:','abandoned:','razed:','demolished:','removed:'];
const geometry=[{lon:135,lat:34},{lon:135.001,lat:34.001}];
const way=(tags,id=12)=>({type:'way',id,tags,geometry});
test('third/fourth/ground-level supply keeps OSM geometry and method without voltage inference',()=>{
  for(const method of ['rail','4th_rail','ground-level_power_supply','contact_line;rail',' rail ; 4th_rail ']) {
    const data=powerMethodsGeoJSON({elements:[way({railway:'subway',electrified:method,voltage:'750',frequency:'0','electrified:rail':'bottom'})]});
    assert.equal(data.features.length,1);const f=data.features[0];
    assert.equal(f.properties.voltage,750);assert.equal(f.properties.frequency,0);
    assert.deepEqual(f.geometry.coordinates,geometry.map(p=>[p.lon,p.lat]));
    assert.equal(f.properties['electrified:rail'],'bottom');
    assert.deepEqual(osmObject({source:'electricMethods',properties:f.properties}),{type:'way',id:'12'});
  }
  for(const tags of [{railway:'subway',voltage:'750',frequency:'0'},{railway:'rail',electrified:'contact_line'},{highway:'primary',electrified:'rail'}])assert.equal(powerMethodsGeoJSON({elements:[way(tags)]}).features.length,0);
  assert.throws(()=>powerMethodsGeoJSON({remark:'timed out',elements:[]}),/timed out/);
  assert.throws(()=>powerMethodsGeoJSON({elements:[{...way({railway:'subway',electrified:'rail'}),geometry:undefined}]}),/Incomplete geometry/);
  assert.throws(()=>powerMethodsGeoJSON({elements:[{...way({railway:'subway',electrified:'rail'}),geometry:[{lon:135,lat:34},{}]}]}),/Incomplete geometry/);
});
test('railway chargers are explicit: train/rail tags accepted, station car parks and ordinary supplies excluded',()=>{
  for(const prefix of prefixes) {
    for(const tags of [{[prefix+'railway']:'charging_station'}, {[prefix+'amenity']:'charging_station',train:'yes'}, {[prefix+'man_made']:'charge_point',tram:'designated'}]) {
      assert.equal(powerFacility(tags).kind,'charging_station');
      assert.equal(powerMethodsGeoJSON({elements:[{type:'node',id:1,lon:135,lat:34,tags}]}).features[0].properties.power_state,prefix.slice(0,-1)||'present');
    }
  }
  for(const tags of [{amenity:'charging_station'},{amenity:'charging_station',landuse:'railway',motorcar:'yes'}, {amenity:'charging_station',train:'no'}, {railway:'power_supply'}]) {
    assert.equal(powerMethodsGeoJSON({elements:[{type:'node',id:1,lon:135,lat:34,tags}]}).features.length,0);
  }
  assert.equal(powerFacility({railway:'disused',amenity:'charging_station',train:'yes'}).state,'disused');
  assert.equal(powerMethodsGeoJSON({elements:[way({railway:'construction',construction:'subway',electrified:'rail'})]}).features[0].properties.power_state,'construction');
  const polygon=way({amenity:'charging_station',train:'yes'});
  const f=powerMethodsGeoJSON({elements:[polygon]}).features[0];assert.equal(f.geometry.type,'LineString','an open charger way keeps its mapped line');assert.deepEqual(f.geometry.coordinates,[[135,34],[135.001,34.001]]);
});
test('supplement query uses literal, bounded lifecycle selectors and requests geometry',()=>{
  const query=powerMethodQuery([-90,-180,0,-90]);
  for(const prefix of prefixes)assert.ok(query.includes(JSON.stringify(prefix+'electrified')));
  assert.ok(query.includes('out body geom qt'));assert.ok(!query.includes('[~'));
  assert.ok(!query.includes('contact_line|'),'ordinary overhead network is already provided');
  for(const box of [null,[],[0,0,0,1],[0,0,91,1],[0,0,1,Infinity]])assert.throws(()=>powerMethodQuery(box),/Invalid/);
});
test('track and electrification lifecycle both keep conductor rails behind the former setting',()=>{
  for(const state of prefixes.slice(1)) {
    for(const tags of [{[state+'railway']:'subway',electrified:'rail'}, {railway:'subway',[state+'electrified']:'rail'}])assert.equal(powerMethodsGeoJSON({elements:[way(tags)]}).features[0].properties.power_state,state.slice(0,-1));
  }
  const layers=annotateLayers(powerMethodLayers()), settings={mode:'electrification',labels:true,inactive:true,background:'map'};
  for(const l of layers) {
    assert.equal(layerVisibility(l,settings),true,l.id);
    assert.equal(layerVisibility(l,{...settings,destinations:false}),true,l.id);
    assert.equal(layerVisibility(l,{...settings,mode:'control'}),false,l.id);
    assert.equal(layerVisibility(l,{...settings,inactive:false}),!l.id.includes('former-'),l.id);
  }
  const line=layers.find(l=>l.id==='electrification-conductor-rails'),filter=featureFilter(line.filter).filter;
  assert.equal(filter({zoom:14},{type:2,properties:{power_state:'present',method_rail:true}}),true);
  assert.equal(filter({zoom:14},{type:2,properties:{power_state:'present',method_rail:false}}),false,'a line without third rail is not drawn as one');
  assert.equal(filter({zoom:14},{type:1,properties:{power_state:'present',method_rail:true}}),false);
  assert.deepEqual(validateStyleMin({version:8,glyphs:'https://example.org/{fontstack}/{range}.pbf',sources:{electricMethods:{type:'geojson',data:{type:'FeatureCollection',features:[]}},railway:{type:'vector',tiles:['https://example.org/{z}/{x}/{y}']},electricCatenary:{type:'vector',tiles:['https://example.org/{z}/{x}/{y}.pbf']}},layers}),[]);
  assert.deepEqual(osmObject({source:'electricCatenary',properties:{id:'123-mast'}}),{type:'node',id:'123'});
  assert.deepEqual(osmObject({source:'electricCatenary',properties:{id:'124-portal'}}),{type:'way',id:'124'});
});
test('facility data is restored into a replaced style source without another download',async()=>{
  let calls=0,source,language='en';const shown=[];
  const next=()=>source={setData:data=>shown.push(data)};next();
  const refresh=createPowerFacilityLoader({getSource:()=>source},{url:'fixture',sourceId:'electricMethods',language:()=>language,fetcher:async()=>{calls++;return new Response(JSON.stringify({type:'FeatureCollection',features:[]}));}});
  await refresh();await refresh();assert.equal(shown.length,1);next();await refresh();assert.equal(shown.length,2);assert.equal(calls,1);
  source=undefined;await refresh();next();await refresh();assert.equal(shown.length,3);language='ja';await refresh();assert.equal(shown.length,4);
});

test('maintenance builder publishes all eight regions, reuses exact caches and refuses failed/empty data',async()=>{
  const {mkdtemp,writeFile,readFile,access,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');const {join}=await import('node:path');const {spawnSync}=await import('node:child_process');
  const script=fileURLToPath(new URL('../scripts/build-power-methods.mjs',import.meta.url));
  for(const outcome of ['success','empty','partial','budget']) {
    const dir=await mkdtemp(join(tmpdir(),'atlas-power-methods-'));
    try {
      const bootstrap=join(dir,'fixture.mjs');
      await writeFile(bootstrap,`let elapsed=0;Object.defineProperty(performance,'now',{value:()=>elapsed});globalThis.setTimeout=(fn,ms)=>{elapsed+=ms;queueMicrotask(fn);return 0;};\nglobalThis.fetch=async()=>{\nif(process.env.FIXTURE_CACHE_ONLY==='1')throw new Error('Unexpected network request');\nconst json=${JSON.stringify(outcome==='partial'?{remark:'timed out',elements:[]}:outcome==='empty'?{elements:[]}:{elements:[way({railway:'subway',electrified:'rail'})]})};\nreturn {ok:true,body:new ReadableStream({start(controller){controller.enqueue(${outcome==='budget'?'{length:100000001}':'Buffer.from(JSON.stringify(json))'});controller.close();}})};\n};`);
      const env={...process.env,POWER_OUTPUT:join(dir,'power'),OVERPASS_URL:'http://127.0.0.1:1/fixture'};
      const run=spawnSync(process.execPath,['--import',bootstrap,script],{cwd:dir,env,encoding:'utf8',timeout:15000});
      assert.equal(run.error,undefined,run.stderr);
      if(outcome==='success') {
        assert.equal(run.status,0,run.stderr);const manifest=JSON.parse(await readFile(join(dir,'power/methods-manifest.json')));
        assert.equal(manifest.complete,true);assert.equal(manifest.coverage.length,8);assert.equal(manifest.requests,8);assert.equal(manifest.features,1);
        const reused=spawnSync(process.execPath,['--import',bootstrap,script],{cwd:dir,env:{...env,FIXTURE_CACHE_ONLY:'1'},encoding:'utf8',timeout:15000});
        assert.equal(reused.status,0,reused.stderr);assert.equal(JSON.parse(await readFile(join(dir,'power/methods-manifest.json'))).requests,0);
      } else {assert.notEqual(run.status,0);await assert.rejects(access(join(dir,'power/power-methods.geojson')));await assert.rejects(access(join(dir,'power/methods-manifest.json')));}
    }finally{await rm(dir,{recursive:true,force:true});}
  }
});

test('every means of delivery and traction is kept with exact per-method fields',()=>{
  const cases=[
    [{railway:'subway',electrified:'rail'},{method_rail:true,method_fourth_rail:false}],
    [{railway:'subway',electrified:'4th_rail'},{method_rail:false,method_fourth_rail:true}],
    [{railway:'tram',electrified:'ground-level_power_supply'},{method_ground:true}],
    [{railway:'tram',electrified:'inductive'},{method_inductive:true}],
    [{railway:'monorail',propulsion:'linear_motor',electrified:'contact_line'},{propulsion_linear_motor:true,method_rail:false}],
    [{railway:'narrow_gauge',traction:'rack',electrified:'no'},{traction_rack:true}],
    [{railway:'funicular',traction:'cable'},{traction_cable:true}],
    [{railway:'rail',electrified:'contact_line;rail'},{method_rail:true}],
  ];
  for(const [tags,expected] of cases) {
    const data=powerMethodsGeoJSON({elements:[way(tags)]});
    assert.equal(data.features.length,1,JSON.stringify(tags));
    for(const [key,value] of Object.entries(expected))assert.equal(data.features[0].properties[key],value,`${JSON.stringify(tags)} ${key}`);
  }
  assert.equal(powerMethodsGeoJSON({elements:[way({railway:'rail',traction:'adhesion',propulsion:'motor'})]}).features.length,0,'ordinary adhesion and motor propulsion are not separate means');
  assert.equal(powerMethodsGeoJSON({elements:[way({railway:'rail',electrified:'rail;contact_line',traction:'rack'})]}).features[0].properties.power_method_label,'Third rail + Rack railway');
  const query=powerMethodQuery([-90,-180,0,-90]);
  for(const key of ['propulsion','traction'])for(const prefix of prefixes)assert.ok(query.includes(JSON.stringify(prefix+key)),prefix+key);
  assert.ok(query.includes('inductive'));
});

test('each means has its own stroke, a fourth-rail track is dashed on both sides, and older snapshots still draw',async()=>{
  const {POWER_METHOD_STROKES}=await import('../styles/power-facilities.mjs');
  const layers=powerMethodLayers();
  for(const {id} of POWER_METHOD_STROKES)for(const suffix of ['','former-'])assert.ok(layers.some(l=>l.id===`electrification-${suffix}${id}`),id);
  const filter=id=>featureFilter(layers.find(l=>l.id===id).filter).filter;
  const at=properties=>({type:2,properties:{power_state:'present',...properties}});
  assert.equal(filter('electrification-conductor-rails')({zoom:12},at({method_rail:false,method_fourth_rail:true})),true,'fourth-rail tracks draw both sides');
  assert.equal(filter('electrification-fourth-rails')({zoom:12},at({method_rail:true,method_fourth_rail:false})),false,'third rail is not mistaken for fourth');
  assert.equal(filter('electrification-linear-motors')({zoom:12},at({propulsion_linear_motor:true})),true);
  assert.equal(filter('electrification-rack-traction')({zoom:12},at({traction_rack:false})),false);
  // Published before the per-method fields: only power_method is recorded.
  assert.equal(filter('electrification-conductor-rails')({zoom:12},at({power_method:'rail'})),true);
  assert.equal(filter('electrification-fourth-rails')({zoom:12},at({power_method:'rail'})),false);
  assert.equal(filter('electrification-fourth-rails')({zoom:12},at({power_method:'4th_rail'})),true);
  assert.equal(filter('electrification-ground-supply')({zoom:12},at({power_method:'ground-level_power_supply'})),true);
  assert.equal(filter('electrification-former-conductor-rails')({zoom:12},at({method_rail:true})),false,'present tracks stay out of former layers');
});
test('planned or former propulsion and traction keep their own lifecycle on an operating line',()=>{
  const features=powerMethodsGeoJSON({elements:[
    way({railway:'rail',electrified:'rail','proposed:traction':'rack'},31),
    way({railway:'monorail','disused:propulsion':'linear_motor'},32),
    way({'abandoned:railway':'rail',traction:'cable'},33),
  ]}).features;
  const byId=Object.fromEntries(features.map(f=>[f.id,f.properties]));
  assert.deepEqual(Object.keys(byId).sort(),['way-31','way-31-proposed','way-32','way-33']);
  assert.equal(byId['way-31'].power_state,'present');
  assert.equal(byId['way-31'].method_rail,true);
  assert.equal(byId['way-31'].traction_rack,false,'operating feature must not draw the planned rack');
  assert.equal(byId['way-31-proposed'].power_state,'proposed');
  assert.equal(byId['way-31-proposed'].traction_rack,true);
  assert.equal(byId['way-31-proposed'].method_rail,false);
  assert.equal(byId['way-31-proposed'].osm_id,'31');
  assert.equal(byId['way-32'].power_state,'disused');
  assert.equal(byId['way-32'].propulsion_linear_motor,true);
  assert.equal(byId['way-33'].power_state,'abandoned','a former track makes its traction former too');
  assert.equal(byId['way-31'].power_method_label,'Third rail');
  assert.equal(byId['way-31-proposed'].power_method_label,'Rack railway (proposed)','a planned means is labelled as planned');
  assert.equal(byId['way-33'].power_method_label,'Cable traction (abandoned)');
  const mixed=Object.fromEntries(powerMethodsGeoJSON({elements:[way({railway:'rail',traction:'rack','proposed:traction':'cable'},34)]}).features.map(f=>[f.id,f.properties]));
  assert.equal(mixed['way-34'].power_traction,'rack');
  assert.equal(mixed['way-34-proposed'].power_traction,'cable','the inspector reads the planned feature\'s own traction');
  assert.equal(byId['way-32'].power_propulsion,'linear_motor','prefixed-only propulsion is still reported');
  const [rack]=powerMethodsGeoJSON({elements:[way({railway:'rail',electrified:'contact_line',traction:'rack',voltage:'1500',frequency:'0'},35)]}).features;
  assert.equal(rack.properties.voltage,1500,'a rack line under contact line keeps a numeric voltage');
  assert.equal(rack.properties.frequency,0);
  const [planned]=powerMethodsGeoJSON({elements:[way({railway:'rail','proposed:traction':'rack','proposed:voltage':'750',voltage:'1500'},36)]}).features;
  assert.equal(planned.properties.voltage,750,'a planned means reads its own lifecycle\'s voltage');
  const layers=powerMethodLayers(),present=layers.find(l=>l.id==='electrification-rack-traction'),former=layers.find(l=>l.id==='electrification-former-rack-traction');
  const draws=(layer,p)=>featureFilter(layer.filter).filter({zoom:14},{type:2,properties:p,geometry:[]});
  assert.equal(draws(present,byId['way-31']),false);
  assert.equal(draws(present,byId['way-31-proposed']),false);
  assert.equal(draws(former,byId['way-31-proposed']),true);
});
test('no type words are printed on the Power map; chargers use the shared facility shapes',()=>{
  const layers=powerMethodLayers();
  assert.equal(layers.some(l=>l.type==='symbol'&&l.id!=='electrification-catenary-references'),false,'only mast numbers are text');
  assert.ok(layers.find(l=>l.id==='electrification-catenary-references').metadata['atlas:settings'].includes('labels'));
  for(const part of ['areas','outlines','points'])assert.ok(layers.some(l=>l.id===`electrification-charging-${part}`),part);
  const outline=featureFilter(layers.find(l=>l.id==='electrification-charging-outlines').filter).filter;
  assert.equal(outline({zoom:14},{type:2,properties:{power_state:'present',method_rail:true}}),false,'track lines in the same source are not drawn as charger outlines');
  assert.equal(outline({zoom:14},{type:3,properties:{power_state:'present',power_kind:'charging_station'}}),true);
  assert.equal(outline({zoom:14},{type:2,properties:{power_state:'present',power_kind:'charging_station'}}),true,'a charger mapped as an open way is drawn as its line');
  const dot=featureFilter(layers.find(l=>l.id==='electrification-charging-points').filter).filter;
  assert.equal(dot({zoom:14},{type:1,properties:{power_state:'present',power_kind:'charging_station'}}),true);
});
test('rack railways come from the provider rack=* field, any rack system, with lifecycle',()=>{
  const layers=powerMethodLayers(),present=layers.find(l=>l.id==='electrification-provider-rack'),former=layers.find(l=>l.id==='electrification-former-provider-rack');
  assert.equal(present.source,'railway');assert.equal(present['source-layer'],'railway_line_high');
  const draws=(layer,p)=>featureFilter(layer.filter).filter({zoom:14},{type:2,properties:{feature:'rail',...p},geometry:[]});
  for(const rack of ['yes','abt','strub','riggenbach','locher','von_roll','Abt'])assert.equal(draws(present,{state:'present',rack}),true,rack);
  for(const rack of ['no','NO',''])assert.equal(draws(present,{state:'present',rack}),false,rack);
  assert.equal(draws(present,{state:'present'}),false,'no rack tag, no rack stroke');
  assert.equal(draws(present,{state:'disused',rack:'abt'}),false);
  assert.equal(draws(former,{state:'disused',rack:'abt'}),true);
  assert.equal(draws(present,{state:'present',rack:'abt',feature:'ferry'}),false);
});

test('explicit new propulsion strokes do not infer a means from absent or false flags',()=>{
 const layers=powerMethodLayers();
 for(const kind of ['steam','maglev','battery','hydrogen']){
  const layer=layers.find(l=>l.id===`electrification-${kind}-propulsion`);
  const draws=properties=>featureFilter(layer.filter).filter({zoom:14},{type:2,properties:{power_state:'present',...properties}});
  assert.equal(draws({[`propulsion_${kind}`]:true}),true);
  assert.equal(draws({[`propulsion_${kind}`]:false}),false);
  assert.equal(draws({electrified:'no'}),false);
  assert.equal(draws({}),false);
 }
});

test('steam and maglev casings leave the system-coloured track centre visible',()=>{
 const layers=powerMethodLayers();
 for(const kind of ['steam','maglev'])for(const former of ['', 'former-']){
  const paint=layers.find(l=>l.id===`electrification-${former}${kind}-propulsion`).paint;
  assert.ok(paint['line-gap-width']>=3);
  assert.equal(paint['line-width'],1);
 }
});

test('power details keep each published frequency with its own voltage',()=>{
  const read=tags=>Object.fromEntries(powerSupplyRows(powerMethodsGeoJSON({elements:[
    way({railway:'rail',electrified:'contact_line',...tags})
  ]},{expanded:true}).features[0].properties));
  assert.deepEqual(read({voltage:'750;25000',frequency:'0;50'}),{
    'First supply':'750 V DC','Second supply':'25000 V AC 50 Hz'
  });
  assert.deepEqual(read({voltage:'15000;15000;900;750',frequency:'16.7;16.7;0;0'}),{
    'First supply':'15000 V AC 16.7 Hz','Second supply':'900 V DC','Further voltages':'750 V'
  });
  assert.deepEqual(read({voltage:'0;750',frequency:'0'}),{
    'First supply':'0 V DC','Second supply':'750 V DC'
  });
  const projected=read({'proposed:electrified':'contact_line','proposed:voltage':'1500;25000','proposed:frequency':'0;50',voltage:'750',frequency:'60'});
  assert.equal(projected['First supply'],'1500 V DC');
  assert.equal(projected['Second supply'],'25000 V AC 50 Hz');
  const unknown=read({voltage:'600;750',frequency:'perennial'});
  assert.equal(unknown['Frequency tag'],'perennial');
  assert.equal(unknown['Second supply'],'750 V, current type unknown');
  const unequal=read({voltage:'750;25000',frequency:'0;50;60'});
  assert.equal(unequal['Frequency tag'],'0;50;60');
  assert.equal(unequal['First supply'],'750 V, current type unknown');
  assert.equal(unequal['Second supply'],'25000 V, current type unknown');
  const legacy=Object.fromEntries(powerSupplyRows({voltage:750,frequency:0,voltages_secondary:'1500;25000'}));
  assert.equal(legacy.Current,'750 V DC');
  assert.equal(legacy['Secondary voltages'],'1500;25000');
  assert.equal(legacy['Second supply'],undefined);
});

test('dual voltage frequency pairs retain source positions and unknown values',()=>{
 const get=(voltage,frequency)=>powerMethodsGeoJSON({elements:[way({railway:'rail',electrified:'contact_line',voltage,frequency})]},{expanded:true}).features[0].properties;
 const paired=get('750;25000','0;50');assert.equal(paired.voltage,750);assert.equal(paired.voltage_secondary,25000);assert.equal(paired.frequency,0);assert.equal(paired.frequency_secondary,50);
 const duplicate=get('750;750;25000','0;0;50');assert.equal(duplicate.frequency_secondary,50);
 const unknown=get('750;25000','0;50;60');assert.equal(unknown.frequency_secondary,undefined);
});

test('overview and detailed power lists agree on duplicates, missing positions, zero and invalid values', () => {
  for (const [voltage,frequency,first,second] of [
    ['15000;15000;750','16.7;16.7;0','15000 V AC 16.7 Hz','750 V DC'],
    ['15000;15000;750','16.7;50;0','15000 V, current type unknown','750 V DC'],
    ['0;750','0','0 V DC','750 V DC'],
    [' 750 ; 15000 ','0;16.7','750 V DC','15000 V AC 16.7 Hz'],
    ['600;750','perennial','600 V, current type unknown','750 V, current type unknown'],
    ['750;15000;3000','0;;50','750 V DC','15000 V, current type unknown'],
    ['750;15000;3000','0;50','750 V, current type unknown','15000 V, current type unknown'],
    ['600;750',undefined,'600 V, current type unknown','750 V, current type unknown'],
  ]) {
    const tags = {railway:'rail',electrified:'contact_line',voltage,frequency};
    const p = powerMethodsGeoJSON({elements:[way(tags)]},{expanded:true}).features[0].properties;
    const overview = railwayThemeProperties(tags);
    for (const rows of [trackSupplyRows(overview),powerSupplyRows(p)]) {
      const byName = Object.fromEntries(rows);
      assert.equal(byName['First supply'],first);
      assert.equal(byName['Second supply'],second);
    }
  }
});
