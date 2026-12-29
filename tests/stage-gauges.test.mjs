import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync, gunzipSync} from 'node:zlib';
import {stageGaugeRecords} from '../scripts/stage-gauges.mjs';
import {readStagePart, stageGaugeLookup, stageRows, stageWay} from '../styles/stage-gauges.mjs';
import {lifecycleFeatures} from '../scripts/build-extract-lifecycle.mjs';
import {readSpeedPart} from '../styles/speed-tags.mjs';

const source = {complete:true, extract:{index:'one'}, oldestSource:'2026-12-26T23:00:00Z', newestSource:'2026-12-28T04:00:00Z'};
const fixture = {schema:1, kind:'stage-gauges', index:'one', complete:true, oldest:source.oldestSource, newest:source.newestSource,
  parts:64,part:0,count:2,ways:[64,17,0,64,3,1],dictionary:[
    [['stage','construction'],['railway:loading_gauge','TSI_GC'],['gauge','1668'],['railway:gauge','1435']],
    [['stage','razed']],
  ]};

test('the gauge supplement covers exactly the accepted lifecycle features, including ways without fields', async t => {
  const dir = await mkdtemp(join(tmpdir(),'stage-gauges-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const geometry = [{lat:4,lon:5},{lat:5,lon:6}];
  const inputs = [
    {railway:'rail', gauge:'1435'},
    {railway:'proposed', proposed:'tram', 'proposed:loading_gauge':'A','gauge':'1000;1435'},
    {railway:'construction',construction:'rail','construction:railway:loading_gauge':'TSI_GC',gauge:'1668','railway:gauge':'1435'},
    {railway:'rail', 'disused':'yes','gauge:1932-1985':'1000','structure_gauge':'DE2','disused:loading_gauge:ref':'local'},
    {railway:'abandoned',highway:'path', 'historic:gauge':'750','was:gauge':'1000', 'loading_gauge:maxwidth':'2500'},
    {'razed:railway':'light_rail'},
    {railway:'demolished', 'gauge:note':'Given as narrow', 'loading_gauge:combined_traffic:2':'80'},
    {railway:'removed','source:gauge':'map', 'footgauge':'unrelated','gauge_hint':'unrelated'},
    {railway:'proposed',proposed:'platform','proposed:loading_gauge':'B'},
    {railway:'rail',disused:'yes',highway:'service',gauge:'1435'},
    {railway:'construction',construction:'rail',gauge:'1435'},
  ].map((tags,i)=>({type:'way',id:i+1,version:i+6,tags,geometry:i===10?[]:geometry}));
  const read = async (_, {keep,onElement}) => {
    for (const element of inputs) if (keep(element)) await onElement(element);
    return {read:inputs.length,withoutGeometry:0,kept:inputs.filter(keep).length};
  };
  const store = stageGaugeRecords();
  const result = await lifecycleFeatures('',{read,onStage:store.add});
  assert.deepEqual(result,await lifecycleFeatures('',{read}),'no geometry or ordinary lookup changes');
  assert.deepEqual(result.features.map(f=>f.id), [2,3,4,5,6,7,8]);
  assert.deepEqual(store.totals,{schema:1,parts:64,ways:7,withGaugeKeys:6,withAxleKeys:0});
  await store.write(dir,source);
  for (const {id,tags,version} of inputs) {
    const body = JSON.parse(gunzipSync(await readFile(join(dir,id+'.json.gz'))));
    const record = readStagePart(body,id)(id);
    const match = result.features.find(f=>f.id===id);
    if (!match) { assert.equal(record.tags,undefined); continue; }
    assert.equal(record.version,version);
    const keys = Object.keys(tags).filter(k=>/(^|:)(gauge|loading_gauge|structure_gauge)(:|$)/.test(k)).sort();
    assert.deepEqual(record.tags,[['stage',match.properties.state],...keys.map(k=>[k,tags[k]])]);
  }
});

test('only a single stage way in an eligible layer can query the independent lookup', () => {
  const feature={source:'inactiveRegional',sourceLayer:'lifecycle',properties:{id:64,state:'proposed'}};
  assert.equal(stageWay(feature),64);
  const high={source:'railway',sourceLayer:'railway_line_high',properties:{id:'64-0',state:'construction'}};
  assert.equal(stageWay(high),64);
  for (const source of ['speed','branchLines','inactiveRegional','network','railReference','openmaptiles'])
    assert.equal(stageWay({...high,source}),undefined);
  for (const sourceLayer of ['speed_railway_line_low','lifecycle','railway_text_km',undefined])
    assert.equal(stageWay({...high,sourceLayer}),undefined);
  for (const change of [{id:'node-64'}, {state:'present'},{state:undefined},{id:'64;65'},
    {osm_way_count:2},{osm_type:'relation'},{osm_id:65},{id:''}])
    assert.equal(stageWay({...high,properties:{...high.properties,...change}}),undefined);
  assert.equal(stageWay({source:'inactiveRegional',sourceLayer:'lifecycle',id:64,properties:{state:'abandoned'}}),undefined);
});

test('differing dates, stages and versions stay separate from missing fields and missing ways', () => {
  const get = readStagePart(structuredClone(fixture),0);
  const rows = stageRows(get(64),{state:'construction',osm_version:17});
  assert.deepEqual(rows.slice(0,5),[
    ['Gauge snapshot','2026-12-26 to 2026-12-28'],['OSM way','64 v17 · construction'],
    ['Loading gauge tag','railway:loading_gauge=TSI_GC'],['Track gauge tag','gauge=1668'],['Track gauge tag','railway:gauge=1435']]);
  assert.match(rows.at(-1)[1],/current track width or route clearance/);
  for (const observation of [{state:'abandoned'},{state:'construction',osm_version:16}])
    assert.equal(stageRows(get(64),observation)[2][0],'Different observation');
  assert.match(stageRows(get(128),{state:'razed'}).at(-1)[1],/No gauge keys/);
  assert.match(stageRows(get(192),{state:'razed'}).at(-1)[1],/no match/);
  assert.match(stageRows({...get(128),complete:false},{state:'razed'})[0][1],/^Partial/);
  assert.throws(()=>readSpeedPart(structuredClone(fixture),0),/Invalid/);
  for (const record of [[['railway','rail']],[['stage','operating']],[['stage','proposed'],['motorcar','yes']],
    [['stage','disused'],['gauge','1435'],['gauge','1450']]])
    assert.throws(()=>readStagePart({...structuredClone(fixture),dictionary:[record,fixture.dictionary[1]]},0),/Invalid/);
});

test('even an empty partition cannot be mistaken for another observation', () => {
  const empty = {...fixture, count:0, dictionary:[], ways:[]};
  assert.equal(readStagePart(empty,0)(64).tags,undefined);
  assert.throws(()=>readSpeedPart(empty,0),/Invalid/);
  const {kind, ...speed} = empty;
  assert.equal(readSpeedPart(speed,0)(64).tags,undefined);
  assert.throws(()=>readStagePart(speed,0),/Invalid/);
});

test('compressed and transparent responses share a pending gauge request and retry failures', async () => {
  for (const body of [gzipSync(JSON.stringify(fixture)),JSON.stringify(fixture)]) {
    const requests=[];
    const load=stageGaugeLookup(async (url,options)=>{
      requests.push(url);
      assert.equal(options.redirect,'error');
      assert.equal(options.cache,'no-cache');
      return requests.length===1 ? new Response(null,{status:404}) : new Response(body);
    });
    await assert.rejects(load(64,{}),/unavailable/);
    const [a,b]=await Promise.all([load(64,{state:'construction'}), load(128,{state:'razed'})]);
    assert.match(a[1][1],/64 v17/);
    assert.match(b[1][1],/128 v3/);
    assert.deepEqual(requests,['data/stage-gauges/0.json.gz','data/stage-gauges/0.json.gz']);
  }
  await assert.rejects(stageGaugeLookup(()=>new Promise(()=>{}),5)(64,{}),/timed out/);
  await assert.rejects(stageGaugeLookup(async()=>Response.json(fixture))(65,{}),/Invalid/);
});

test('stage axle and class observations do not depend on a gauge, nearby track, or a live lookup',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'stage-capacities-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=stageGaugeRecords();
  store.add(64,21,'disused',{railway:'rail',disused:'yes',maxaxleload:'22.5',track_class:'CM4','source:axle_load':'plate','axle_loading':'other'});
  store.add(128,6,'proposed',{gauge:'1435','proposed:axle_load':'20','railway:track_class':'D4','structure_gauge':'G2'});
  store.add(192,9,'razed',{name:'Gone'});
  await store.write(dir,source);
  const file=JSON.parse(gunzipSync(await readFile(join(dir,'0.json.gz'))));
  const previous=structuredClone(file);
  delete previous.capacities;
  assert.equal(readStagePart(previous,0)(64).axleTags,undefined);
  assert.equal(store.totals.withAxleKeys,2);
  assert.equal(store.totals.withGaugeKeys,1);
  const lookup=readStagePart(file,0);
  assert.deepEqual(lookup(64).axleTags,[['maxaxleload','22.5'],['source:axle_load','plate'],['track_class','CM4']]);
  assert.deepEqual(lookup(128).axleTags,[['proposed:axle_load','20'],['railway:track_class','D4']]);
  assert.deepEqual(lookup(192).axleTags,[]);
  assert.equal(lookup(256).axleTags,undefined);
  const rows=stageRows(lookup(64),{state:'disused',osm_version:21});
  assert.ok(rows.some(([k,v])=>k==='Axle tag'&&v==='maxaxleload=22.5'));
  assert.ok(rows.some(([k,v])=>k==='Gauge tags'&&v.includes('No gauge keys')));
  assert.ok(rows.some(([k,v])=>k==='Axle interpretation'&&v.includes('stage')));
  const other=stageRows(lookup(128),{state:'construction',osm_version:7});
  assert.ok(other.some(([k])=>k==='Different observation'));
  assert.ok(other.some(([k,v])=>k==='Axle tag'&&v==='railway:track_class=D4'));
  assert.ok(other.some(([k,v])=>k==='Track gauge tag'&&v==='gauge=1435'));
  assert.ok(!other.some(([,v])=>v.includes('22.5')));
  assert.ok(stageRows(lookup(192),{state:'razed'}).some(([k,v])=>k==='Axle tags'&&v.includes('No axle')));
});

test('a broken axle observation never replaces a valid gauge observation',()=>{
  const fields=[['maxaxleload','13']],valid=[64,17,fields];
  for(const capacities of [null,{}, {schema:2,rows:[]}, {schema:1,rows:'bad'},
    ...[[null],[[1,17,fields]],[[64,16,fields]],[[192,3,fields]],[valid,valid],
      [[128,3,fields],valid],[[64,17,[]]],[[64,17,[...fields,...fields]]],
      [[64,17,[['loading_gauge','D4']]]],[[64,17,[['maxaxleload',22]]]],
      [[64,17,[['track_class','D4','extra']]]]].map(rows=>({schema:1,rows}))]){
    const data={...fixture,capacities};
    assert.throws(()=>readStagePart(structuredClone(data),0,{strict:true}));
    const match=readStagePart(structuredClone(data),0)(64);
    assert.equal(match.axleTags,null);
    const rows=stageRows(match,{state:'construction'});
    assert.ok(rows.some(([k,v])=>k==='Track gauge tag'&&v==='gauge=1668'));
    assert.ok(rows.some(([k,v])=>k==='Axle tags'&&v.includes('unavailable')));
    assert.ok(!rows.some(([k])=>k==='Axle tag'));
  }
  const legacy=readStagePart(structuredClone(fixture),0)(64);
  assert.ok(!stageRows(legacy,{state:'construction'}).some(([k])=>k.startsWith('Axle')));
});
