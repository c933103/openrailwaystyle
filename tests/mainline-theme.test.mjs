import test from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {normalizeMainlineWay, mainlineTiles, MAINLINE_LAYER, MAINLINE_THEME_FIELDS} from '../scripts/mainline-overview.mjs';
import {mainlineChains} from '../scripts/mainline-chains.mjs';
import {ownerColor, trackGauges, trainProtectionEvidence, trainProtectionStages} from '../styles/map-model.mjs';
import {trackSupplyRows} from '../styles/feature-inspector.mjs';
import {railwayThemeProperties, toFeatures, buildTiles, LAYER} from '../scripts/branch-lines.mjs';
const way=(id,tags={})=>({type:'way',id,version:1,nodes:[id,id+1],tags:{railway:'rail',usage:'main',...tags},geometry:[{lon:id,lat:0},{lon:id+1,lat:0}]});
const thematic={maxspeed:'60 mph',electrified:'contact_line',voltage:'25000',frequency:'50',gauge:'1435;1000',loading_gauge:'GC','railway:etcs':'2','railway:pzb':'yes',operator:'Example operator',owner:'Infrastructure owner'};
test('train control levels separate chains and preserve concurrent and conflicting evidence',()=>{
 const pair=tags=>tags.map((t,i)=>normalizeMainlineWay(way(i+1,t)));
 for(const [system,levels] of [['etcs',['2','3']],['ctcs',['0','1']],['etcs',['1;2','1;3']],
   ['ktcs',['1','M']],['ktcs',['1;2','1;M']],['kavach',['4.0','no']]]){
  const features=pair(levels.map(n=>({['railway:'+system]:n})));
  assert.equal(mainlineChains(features).features.length,2);
 }
 const ktcs={'railway:ktcs':'1;2','railway:kavach':'4.0','construction:railway:ktcs':'M'};
 const result=mainlineTiles(mainlineChains([normalizeMainlineWay(way(3,ktcs))]).features,{allowChains:true});
 const korean=new VectorTile(new Pbf(gunzipSync(result.tiles.get('0/0/0')))).layers[MAINLINE_LAYER].feature(0).properties;
 for(const p of [korean,toFeatures({elements:[way(3,ktcs)]})[0].properties]){
  assert.equal(p.ktcs_variants,'1;2');
  assert.deepEqual(trainProtectionEvidence(p).systems,['ktcs','kavach']);
  assert.deepEqual(trainProtectionStages(p)[0].systems,['ktcs_m']);
 }
 const ambiguous={'railway:etcs':'1;2','railway:ctcs':'0','railway:train_protection':'ETCS;CTCS;PZB',
  'railway:train_protection:ETCS':'2','railway:train_protection:CTCS':'2'};
 const mixed=normalizeMainlineWay(way(1,ambiguous));
 const {features}=mainlineChains([mixed]);
 const {tiles}=mainlineTiles(features,{allowChains:true});
 const tile=new VectorTile(new Pbf(gunzipSync(tiles.get('0/0/0')))).layers[MAINLINE_LAYER].feature(0).properties;
 for(const p of [tile,toFeatures({elements:[way(2,ambiguous)]})[0].properties]){
  assert.equal(p.etcs_levels,'1;2');
  assert.equal(p.ctcs_levels,'0;2');
  assert.deepEqual([p.train_protection0,p.train_protection1,p.train_protection2],['etcs','ctcs','pzb']);
 }
});
test('operating methods survive chaining and never use the no-protection or unknown swatch', async()=>{
 const {controlPaint, NO_PROTECTION, UNKNOWN_COLOR} = await import('../styles/map-model.mjs');
 const {expression} = await import('@maplibre/maplibre-gl-style-spec');
 const colours = [0,1,2].map(i=>expression.createExpression(controlPaint(i)).value);
 const element=way(1,{'railway:etms':'yes','railway:tcb':'yes','railway:twc':'yes'});
 const {features}=mainlineChains([normalizeMainlineWay(element),normalizeMainlineWay(way(2,{'railway:etms':'yes'}))]);
 assert.equal(features.length,2);
 const {tiles}=mainlineTiles(features,{allowChains:true});
 const layer=new VectorTile(new Pbf(gunzipSync(tiles.get('0/0/0')))).layers[MAINLINE_LAYER];
 const main=Array.from({length:layer.length},(_,i)=>layer.feature(i).properties).find(p=>p.train_protection2);
 assert.ok(main);
 for (const properties of [main,toFeatures({elements:[element]})[0].properties]) {
  assert.deepEqual(trainProtectionEvidence(properties).systems,['etms','tcb','twc']);
  const keys=colours.map(c=>c.evaluate({zoom:5},{properties}));
  assert.equal(new Set([NO_PROTECTION, UNKNOWN_COLOR, ...keys]).size,5);
 }
});
test('mainline and branch tiles use the same mapped thematic normalization',()=>{
 const element=way(1,thematic),main=normalizeMainlineWay(element),branch=toFeatures({elements:[element]})[0];
 const expected=railwayThemeProperties(element.tags);
 for(const [key,value] of Object.entries(expected)){assert.deepEqual(main.properties[key],value,key);assert.deepEqual(branch.properties[key],value,key);}
 assert.equal(main.properties.maxspeed,96.561);assert.equal(main.properties.speed_label,'60 mph');
 assert.equal(main.properties.electrification_state,'present');assert.equal(main.properties.gaugeint1,1000);
 assert.equal(main.properties.train_protection0,'etcs_2');assert.equal(main.properties.train_protection1,'pzb');
 assert.equal(main.properties.operator,'Example operator');
});
test('missing tags stay unknown and proposed electrification never becomes current voltage',()=>{
 const absent=normalizeMainlineWay(way(1)).properties;
 for(const key of MAINLINE_THEME_FIELDS.filter(k=>k!=='state'))assert.equal(absent[key],undefined,key);
 const future=normalizeMainlineWay(way(1,{electrified:'no','proposed:electrified':'contact_line','proposed:voltage':'25000'})).properties;
 assert.equal(future.electrification_state,'proposed');assert.equal(future.voltage,undefined);assert.equal(future.future_voltage,25000);
});
test('chain joins retain every thematic boundary and deterministic identities',()=>{
 for(const [field,other] of [['maxspeed','100'],['operator','Other operator'],['owner','Other owner'],['gauge','1067'],['voltage','1500'],['frequency','0'],['loading_gauge','GA'],['railway:etcs','1']]){
  const features=[normalizeMainlineWay(way(1,thematic)),normalizeMainlineWay(way(2,{...thematic,[field]:other}))];
  assert.equal(mainlineChains(features).features.length,2,field);
  const stable=result=>Object.fromEntries(Object.entries(result).map(([key,rows])=>[key,rows.sort((a,b)=>String(a.id).localeCompare(String(b.id)))]));
  assert.deepEqual(stable(mainlineChains(features)),stable(mainlineChains([...features].reverse())));
 }
 const features=[1,2].map(id=>normalizeMainlineWay(way(id,thematic))),joined=mainlineChains(features);
 assert.equal(joined.features.length,1);assert.equal(joined.features[0].properties.osm_way_count,2);
 for(const key of MAINLINE_THEME_FIELDS)assert.deepEqual(joined.features[0].properties[key],features[0].properties[key],key);
 const unknown=normalizeMainlineWay(way(2));assert.equal(mainlineChains([features[0],unknown]).features.length,2);
});
test('thematic values survive chain projection and actual MVT encoding',()=>{
 const {features}=mainlineChains([normalizeMainlineWay(way(1,thematic))]);
 const {tiles}=mainlineTiles(features,{allowChains:true});
 const layer=new VectorTile(new Pbf(gunzipSync(tiles.get('0/0/0')))).layers[MAINLINE_LAYER];
 assert.equal(layer.length,1);
 for(const key of MAINLINE_THEME_FIELDS.filter(k=>features[0].properties[k]!==undefined))
  assert.deepEqual(layer.feature(0).properties[key],features[0].properties[key],key);
});

test('direction-sensitive connected ways retain their original orientation',()=>{
 for(const tags of [
  {'maxspeed:forward':'80','maxspeed:backward':'120'},
  {maxspeed:'100','railway:preferred_direction':'forward'},
  {'maxspeed:backward':'70','railway:preferred_direction':'backward'}
 ]){
  const first=way(1,tags),second=way(2,tags);
  second.nodes.reverse();second.geometry.reverse();
  const originals=[first,second].map(normalizeMainlineWay);
  const result=mainlineChains(originals);
  assert.equal(result.features.length,2);
  for(let i=0;i<2;i++){
   assert.equal(result.features[i].properties.osm_way_count,1);
   assert.deepEqual(result.features[i].geometry,originals[i].geometry);
   assert.equal(result.features[i].properties.speed_label,originals[i].properties.speed_label);
   assert.equal(result.features[i].properties.preferred_direction,originals[i].properties.preferred_direction);
  }
 }
});

test('mainline ownership and its existing color contract remain distinct from operation',()=>{
 const mapped=normalizeMainlineWay(way(1,{owner:' Infrastructure owner ',operator:'Train operator'})).properties;
 assert.equal(mapped.owner,'Infrastructure owner');
 assert.equal(mapped.owner_color,ownerColor('Infrastructure owner'));
 assert.equal(mapped.operator,'Train operator');
 for(const tags of [{operator:'Train operator'},{owner:'   ',operator:'Train operator'},{}]){
  const p=normalizeMainlineWay(way(1,tags)).properties;
  assert.equal(p.owner,undefined);
  assert.equal(p.owner_color,undefined,'operator-only or absent ownership retains unknown owner color');
 }
 const owned=normalizeMainlineWay(way(1,{owner:'Infrastructure owner',operator:'Train operator'}));
 const operationOnly=normalizeMainlineWay(way(2,{operator:'Train operator'}));
 assert.equal(mainlineChains([owned,operationOnly]).features.length,2,'unknown ownership cannot inherit its neighbor owner');
});

test('gauge descriptions survive without inventing precise widths in static rail tiles', () => {
 for (const [gauge, widths] of [
  ['narrow', [undefined]], ['broad', [undefined]], ['1520 (1524)', [undefined]],
  ['standard', [1435]], ['1067;1668', [1067, 1668]], ['narrow;1435', [undefined, 1435]],
  ['1435;broad', [1435, undefined]],
 ]) {
  const element = way(1, {gauge});
  const main = normalizeMainlineWay(element);
  const [branch] = toFeatures({elements:[way(2, {usage:'branch', gauge})]});
  for (const {properties} of [main, branch]) {
   for (const [i, text] of gauge.split(';').entries()) {
    assert.equal(properties[`gauge${i}`], text);
    assert.equal(properties[`gaugeint${i}`], widths[i], gauge);
   }
  }
 }
});

test('additional gauges survive branch, metro and mainline MVT without changing either painted slot', () => {
  for (const gauge of ['600;1000;1435','600;762;1435', ' 600 ;; 762 ; broad ; 1676 ', '600;762;1,435']) {
    const entries = gauge.split(';').map(v=>v.trim()).filter(Boolean);
    const tagged = way(1,{gauge});
    const {features} = mainlineChains([normalizeMainlineWay(tagged)]);
    const overview = mainlineTiles(features,{allowChains:true}).tiles.get('0/0/0');
    const local = toFeatures({elements:[way(2,{usage:'branch',gauge}),way(3,{railway:'subway',gauge})]});
    const tiles = buildTiles(new Map(local.map(f=>[f.id,f])));
    const verified = new Set();
    for (const [key,bytes] of [['main',gunzipSync(overview)], ...tiles]) {
      const layer = new VectorTile(new Pbf(bytes)).layers[key==='main' ? MAINLINE_LAYER : LAYER];
      for (let i=0;i<layer.length;i++) {
        const p=layer.feature(i).properties;
        assert.equal(p.gauges,entries.join(';'));
        assert.deepEqual(trackGauges(p),entries);
        assert.deepEqual([p.gaugeint0,p.gaugeint1],[Number(entries[0]),Number(entries[1])]);
        verified.add(key.split('/')[0]);
      }
    }
    assert.deepEqual([...verified].sort(),['4','5','6','7','8','9','main']);
  }
  for (const gauge of [undefined, '600', '600;762', '600;762; ;']) {
    assert.equal(railwayThemeProperties({gauge}).gauges,undefined);
  }
});

test('third and later gauges are mainline chain boundaries', () => {
  const count = (a,b) => mainlineChains([way(1,{gauge:a}),way(2,{gauge:b})].map(normalizeMainlineWay)).features.length;
  assert.equal(count('600;762','600;762;1435'),2);
  assert.equal(count('600;762;1435','600;762;1520'),2);
  assert.equal(count('600;762;1435;1676','600;762;1435;1668'),2);
  assert.equal(count('600;762;1435',' 600 ; 762 ; 1435 '),1);
});

test('track details read full provider lists and fall back to individual slots', () => {
  assert.deepEqual(trackGauges({gauges:'600, 762, 1435',gauge0:'600'}),['600','762','1435']);
  assert.deepEqual(trackGauges({gauge0:'600',gauge1:'762',gauge2:'1435'}),['600','762','1435']);
  assert.deepEqual(trackGauges({gauge0:'narrow',gauge1:'1435'}),['narrow','1435']);
  assert.deepEqual(trackGauges({gaugeint0:1435,gaugeint1:1067,gaugeint2:762}),[1435,1067,762]);
  assert.deepEqual(trackGauges({}),[]);
});

test('track details preserve punctuation inside individual provider gauge fields', () => {
  for (const entry of ['610,1067','1435,_1067','2½",3½",5",7"','610, 1067']) {
    assert.deepEqual(trackGauges({gauges:entry,gauge0:entry}),[entry]);
    assert.deepEqual(trackGauges({gauges:'1435, '+entry+', 1520, 1676',gauge0:'1435',gauge1:entry,gauge2:'1520'}),
      ['1435',entry,'1520','1676']);
    assert.deepEqual(trackGauges({gauges:'600, 762, '+entry,gauge0:'600',gauge1:'762',gauge2:entry}),
      ['600','762',entry]);
    assert.deepEqual(trackGauges({gauges:entry+';1435;1520',gauge0:entry,gauge1:'1435'}),
      [entry,'1435','1520']);
  }
  assert.deepEqual(trackGauges({gauges:' 600,762, 1435 ',gauge0:'600',gauge1:'762'}),['600','762','1435']);
  assert.deepEqual(trackGauges({gauges:'600, 762',gauge0:'60',gauge1:'1000'}),['600','762']);
  assert.deepEqual(trackGauges({gauges:'600, 762',gauge0:'600',gauge1:'1000'}),['600','762']);
});

test('a control conflict is inspectable on both tile paths and separates otherwise identical chains',()=>{
 const disputed = {'railway:pzb':'yes','railway:lzb':'yes; no'};
 const feature = normalizeMainlineWay(way(1,disputed));
 const adjacent = normalizeMainlineWay(way(2,{'railway:pzb':'yes'}));
 assert.equal(mainlineChains([feature,adjacent]).features.length,2);
 const {features} = mainlineChains([feature]);
 const {tiles} = mainlineTiles(features,{allowChains:true});
 const main = new VectorTile(new Pbf(gunzipSync(tiles.get('0/0/0')))).layers[MAINLINE_LAYER].feature(0).properties;
 const branch = toFeatures({elements:[way(1,{...disputed,usage:'branch'})]});
 const branchTile = [...buildTiles(branch).values()][0];
 const mapped = new VectorTile(new Pbf(branchTile)).layers[LAYER].feature(0).properties;
 for (const p of [main,mapped]) {
  assert.equal(p.train_protection0,'pzb');
  assert.equal(p.train_protection1,undefined);
  assert.equal(p.train_protection_conflicts,'lzb');
 }
});

test('planned, proposed, former and construction evidence survive chains and all three Atlas tile paths', () => {
  const tags = {
    'railway:etcs':'no', 'railway:aws':'yes', 'construction:railway:etcs':'2',
    'construction:railway:cbtc':'sto', 'proposed:railway:train_protection':'ETCS;DE:ZBS',
    'proposed:railway:train_protection:ETCS':'1', 'planned:railway:etcs':'3',
    'disused:railway:lzb':'no', 'disused:railway:pzb':'yes',
  };
  const first = normalizeMainlineWay(way(1, tags));
  const swapped = Object.fromEntries(Object.entries(tags).reverse());
  const joined = mainlineChains([first, normalizeMainlineWay(way(2, swapped))]);
  assert.equal(joined.features.length, 1);
  for (const changed of [{'construction:railway:etcs':'1'}, {'construction:railway:cbtc':'IL'},
      {'planned:railway:etcs':''}, {'disused:railway:lzb':'yes'}]) {
    assert.equal(mainlineChains([first, normalizeMainlineWay(way(2, {...tags,...changed}))]).features.length, 2);
  }
  const {tiles} = mainlineTiles(joined.features, {allowChains:true});
  const main = new VectorTile(new Pbf(gunzipSync(tiles.get('0/0/0')))).layers[MAINLINE_LAYER].feature(0).properties;
  const snapshots = ['rail','subway'].map(railway => {
    const features = toFeatures({elements:[way(1,{...tags,railway,usage:'branch'})]});
    const tile = [...buildTiles(features).values()][0];
    return new VectorTile(new Pbf(tile)).layers[LAYER].feature(0).properties;
  });
  for (const p of [main, ...snapshots]) {
    assert.deepEqual(trainProtectionEvidence(p), {systems:['aws'], conflicts:[]});
    assert.deepEqual(JSON.parse(p.train_protection_stages),
      Object.fromEntries(Object.entries(tags).filter(([key]) => !key.startsWith('railway:'))));
    assert.deepEqual(trainProtectionStages(p).map(r => [r.stage,r.systems,r.conflicts]), [
      ['construction',['etcs_2','cbtc'],[]], ['planned',['etcs_3'],[]],
      ['proposed',['etcs_1','DE:ZBS'],[]], ['disused',['pzb'],[]],
    ]);
  }
});

test('a staged denial, conflict or qualification cannot change current evidence or certify an installation', () => {
  const p = railwayThemeProperties({'construction:railway:train_protection':'none',
    'planned:railway:pzb':'no', 'proposed:railway:pzb':'no', 'proposed:railway:train_protection':'PZB;CTCS_0',
    'removed:railway:etcs':'1;2', 'abandoned:railway:train_protection:etcs':'2',
    'demolished:railway:atc':'yes', 'razed:railway:atp':'no'});
  assert.deepEqual(trainProtectionEvidence(p), {systems:[],conflicts:[]});
  assert.deepEqual(trainProtectionStages(p).map(r => [r.stage,r.systems,r.conflicts]), [
    ['construction',[],[]], ['planned',[],[]], ['proposed',['ctcs_0'],['pzb']],
    ['abandoned',[],[]], ['removed',['etcs'],[]], ['razed',[],[]], ['demolished',['atc'],[]],
  ]);
  assert.equal(trainProtectionStages(p)[4].recorded, 'railway:etcs=1;2');
  for (const key of ['source:construction:railway:etcs','note:railway:pzb','construction:railway:etcs:source',
    'proposed:railway:line','proposed:railway','operator:railway:etcs','planned:railway:__proto__']) {
    assert.equal(railwayThemeProperties({[key]:'yes'}).train_protection_stages, undefined);
  }
});

test('legacy and provider tiles have independent construction evidence even beside invalid optional properties', () => {
  assert.deepEqual(trainProtectionStages({train_protection0:'etcs_1'}), []);
  for (const staged of [undefined,'[','null','42','[]','{"construction:railway:etcs":{}}']) {
    const p = {train_protection_construction:'etcs_2;LZB',train_protection_stages:staged};
    assert.deepEqual(trainProtectionStages(p).map(r => [r.stage,r.systems]), [['construction',['etcs_2','lzb']]]);
  }
  assert.deepEqual(trainProtectionStages({train_protection_construction:'none'})[0].systems, []);
});

test('Atlas overviews retain the whole electrical list and separate chains even with identical primary colours', () => {
  const tags = {electrified:'contact_line;rail', voltage:'25000;750', frequency:'50;0'};
  const first = normalizeMainlineWay(way(1,tags));
  for (const change of [{voltage:'25000;1500'}, {frequency:'50;60'}, {voltage:'25000',frequency:'50'}]) {
    assert.equal(mainlineChains([first,normalizeMainlineWay(way(2,{...tags,...change}))]).features.length,2);
  }
  const {features} = mainlineChains([first,normalizeMainlineWay(way(2,tags))]);
  assert.equal(features.length,1);
  const {tiles} = mainlineTiles(features,{allowChains:true});
  const main = new VectorTile(new Pbf(gunzipSync(tiles.get('0/0/0')))).layers[MAINLINE_LAYER].feature(0).properties;
  const snapshots = ['rail','subway'].map(railway => {
    const lines = toFeatures({elements:[way(1,{...tags,railway,usage:'branch'})]});
    const bytes = [...buildTiles(lines).values()][0];
    return new VectorTile(new Pbf(bytes)).layers[LAYER].feature(0).properties;
  });
  for (const p of [main, ...snapshots]) {
    assert.equal(p.voltage,25000);
    assert.equal(p.frequency,50);
    assert.deepEqual(Object.fromEntries(trackSupplyRows(p)),{
      'First supply':'25000 V AC 50 Hz', 'Second supply':'750 V DC',
      'Voltage tag':'25000;750', 'Frequency tag':'50;0',
    });
  }
});

test('supply lists stay with their electrification stage and never infer that a track is powered', () => {
  const bare = {voltage:'1200;1500',frequency:'0'};
  for (const electrified of [undefined,'no','unknown']) {
    const p = railwayThemeProperties({electrified,...bare});
    assert.equal(p.voltage,undefined);assert.equal(p.supply_voltage,undefined);
    assert.equal(p.frequency,undefined);assert.equal(p.supply_frequency,undefined);
  }
  for (const [stage,label] of [['proposed','Proposed'],['construction','Construction']]) {
    const tags = {electrified:'no',...bare,[stage+':electrified']:'contact_line',
      [stage+':voltage']:'15000;25000',[stage+':frequency']:'16.7;50'};
    const p = railwayThemeProperties(tags);
    assert.equal(p.electrification_state,stage);
    assert.equal(p.voltage,undefined);assert.equal(p.frequency,undefined);
    assert.equal(p.future_voltage,15000);assert.equal(p.future_frequency,16.7);
    const rows = Object.fromEntries(trackSupplyRows(p));
    assert.equal(rows[label+' first supply'],'15000 V AC 16.7 Hz');
    assert.equal(rows[label+' second supply'],'25000 V AC 50 Hz');
    assert.equal(rows['First supply'],undefined);assert.equal(rows.Current,undefined);
    const live = railwayThemeProperties({...tags,electrified:'rail'});
    const now = Object.fromEntries(trackSupplyRows(live));
    assert.equal(now['First supply'],'1200 V DC');assert.equal(now['Second supply'],'1500 V DC');
    assert.equal(now[label+' second supply'],undefined);
  }
  const old = Object.fromEntries(trackSupplyRows({voltage:750,frequency:0}));
  assert.equal(old.Current,'750 V DC');
  assert.equal(old['Second supply'],undefined);
});

test('an unequal frequency list cannot paint a false current or lose unpaired details', () => {
  const p = railwayThemeProperties({electrified:'contact_line;rail',frequency:'25;0'});
  assert.equal(p.frequency,undefined);
  assert.deepEqual(trackSupplyRows(p),[['Frequency tag','25;0']]);
  const longer = railwayThemeProperties({electrified:'rail',voltage:'0;750',frequency:'50;0;60'});
  assert.equal(longer.voltage,0);assert.equal(longer.frequency,undefined);
  assert.deepEqual(Object.fromEntries(trackSupplyRows(longer)),{
    'First supply':'0 V, current type unknown','Second supply':'750 V, current type unknown',
    'Voltage tag':'0;750','Frequency tag':'50;0;60',
  });
});
