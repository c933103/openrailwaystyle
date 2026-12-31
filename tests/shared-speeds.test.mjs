import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gzipSync, gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import encode from 'vt-pbf';
import {speedRecords} from '../scripts/speed-tags.mjs';
import {readSpeedPart,speedRows} from '../styles/speed-tags.mjs';
import {buildSharedSpeeds} from '../scripts/build-shared-speeds.mjs';
import {sharedSpeedIndex, sharedSpeedReader, correctSharedSpeed, SHARED_SPEED_BYTES} from '../styles/shared-speeds.mjs';
import {installLabelProtocols, readTile} from '../styles/tile-labels.mjs';
import {encodeLoadingGauges} from '../styles/loading-gauge-list.mjs';

const root = new URL('https://atlas.example/data/');
const source = {complete:true, extract:{index:'one'}, oldestSource:'2026-11-26T10:00:00Z', newestSource:'2026-11-27T00:00:00Z'};
const base = {schema:1, index:'one', complete:true, oldest:source.oldestSource, newest:source.newestSource,
  sha256:'c'.repeat(64), ways:5};
const row = {id:1, version:5, mode:'tram', highway:'service', flagged:false, general:'maxspeed=80'};
const second = {...row, id:65, rail:'maxspeed:tram=30 mph', limit:48.28, unit:'mph', label:'30 mph'};
const sample = {...base, rows:[row,second]};
const snapshot = sharedSpeedIndex(sample);
const provider = {feature:'tram', state:'present', id:'1-0', maxspeed:80, speed_label:'80', speed_unit:'km/h'};
const packed = obj => gzipSync(JSON.stringify(obj));

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'shared-speeds-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const records = speedRecords();
  const common = {railway:'tram', highway:'service', maxspeed:'80'};
  for (const [id, tags] of [
    [1,common], [2,{railway:'rail', maxspeed:'120'}], [3,{railway:'rail', highway:'track'}],
    [4,{...common, 'maxspeed:tram':'12', 'railway:maxspeed':'20'}],
    [5,{...common, 'maxspeed:railway':'30', construction:'yes'}],
    [6,{...common, 'railway:preferred_direction':'forward', 'maxspeed:tram:forward':'10 mph',
      'maxspeed:railway:backward':'40', 'maxspeed:conditional':'25 @ (wet)'}],
    [7,{...common, 'maxspeed:rail':'90', 'maxspeed:tram:conditional':'30 @ (snow)'}],
    [65,{...common, 'maxspeed:tram':'30 mph'}],
  ]) records.add(id, 5, tags);
  const manifest = {...source, speedTags:records.totals};
  const write = data => writeFile(join(dir, 'manifest.json'), JSON.stringify(data));
  await write(manifest);
  await records.write(join(dir, 'speed-tags'), manifest);
  return {dir, manifest, write, target:join(dir, 'shared-speeds.json.gz')};
}

test('derive only shared ways in numeric order from all partitions of the same dated snapshot', async t => {
  const {dir, write, target} = await fixture(t);
  const result = await buildSharedSpeeds(dir);
  assert.equal(result.ways, 8);
  assert.equal(result.shared, 7);
  const digest = createHash('sha256');
  for (let i = 0; i < 64; i++) digest.update(await readFile(join(dir, 'speed-tags', i + '.json.gz')));
  assert.equal(result.sha256, digest.digest('hex'));
  const stored = await readFile(target);
  assert.equal(stored.length, result.bytes);
  const {byWay, range} = sharedSpeedIndex(JSON.parse(gunzipSync(stored)));
  assert.equal(range, '2026-11-26 to 2026-11-27');
  assert.deepEqual([...byWay.keys()], [1,3,4,5,6,7,65]);
  assert.deepEqual(byWay.get(1), row);
  assert.deepEqual(byWay.get(65), second);
  assert.deepEqual(byWay.get(3), {id:3,version:5,mode:'rail',highway:'track',flagged:false});
  assert.equal(byWay.get(4).rail, 'railway:maxspeed=20 · maxspeed:tram=12');
  assert.equal(byWay.get(5).flagged, true);
  for (const id of [3,4,5,7]) assert.equal(byWay.get(id).limit, undefined);
  assert.equal(byWay.get(6).limit, 16.093);
  assert.equal(byWay.get(6).label, '10 mph / 40');
  assert.equal(byWay.get(6).preferred, 'forward');
  await write(source);
  assert.equal(await buildSharedSpeeds(dir), undefined);
  await assert.rejects(readFile(target), {code:'ENOENT'});
});

test('reject missing, mixed, malformed and incomplete partitions or totals', async t => {
  const {dir, manifest, write, target} = await fixture(t);
  for (const change of [{complete:false},{speedTags:null},{speedTags:{...manifest.speedTags,parts:4}},
    {speedTags:{...manifest.speedTags,ways:9}},{speedTags:{...manifest.speedTags,withSpeedKeys:0}}]) {
    await write({...manifest, ...change});
    await assert.rejects(buildSharedSpeeds(dir), /unsupported|counts/);
  }
  await write(manifest);
  const path = join(dir,'speed-tags','1.json.gz');
  const good = JSON.parse(gunzipSync(await readFile(path)));
  for (const change of [{oldest:source.newestSource}, {index:'two'}, {part:5}, {complete:false},
    {newest:source.oldestSource},{ways:[1,5,0,64,1,500]}]) {
    await writeFile(path, packed({...good, ...change}));
    await assert.rejects(buildSharedSpeeds(dir), /Mixed|Invalid/);
  }
  await rm(path);
  await assert.rejects(buildSharedSpeeds(dir), {code:'ENOENT'});
  await assert.rejects(readFile(target), {code:'ENOENT'});
});

test('one whole shared observation supplies label, units, limit and evidence or withholds them', () => {
  for (const id of [65,'65-0','way-65','65-3']) {
    const p = {...provider, id};
    assert.equal(correctSharedSpeed(p,snapshot), true);
    assert.equal(p.maxspeed, 48.28);
    assert.equal(p.speed_unit, 'mph');
    assert.equal(p.speed_label, '30 mph');
    assert.match(p.speed_snapshot, /way 65 v5 .*Tile version unknown/);
    assert.equal(p.speed_unscoped, 'maxspeed=80');
    assert.equal(p.speed_scoped, 'maxspeed:tram=30 mph');
  }
  const simple = {...provider, osm_version:5};
  assert.equal(correctSharedSpeed({id:'65-0'},snapshot), false);
  const missing = {feature:'tram', id:'65-0'};
  assert.equal(correctSharedSpeed(missing,snapshot), true);
  assert.equal(missing.maxspeed,48.28);
  for (const mode of ['narrow_gauge','preserved']) {
    const s = sharedSpeedIndex({...base,rows:[{...second,mode,rail:'railway:maxspeed=30 mph'}]});
    const p = {feature:'rail',id:'65-0',preferred_direction:'forward'};
    assert.equal(correctSharedSpeed(p,s),true);
    assert.equal(p.speed_conflict,undefined);
    assert.equal(p.preferred_direction,undefined);
    assert.equal(p.maxspeed,48.28);
    p.railway = 'rail';
    correctSharedSpeed(p,s);
    assert.equal(p.speed_conflict,'mode');
    assert.equal(p.maxspeed,undefined);
  }
  const preferred = {...provider, preferred_direction:'forward'};
  correctSharedSpeed(preferred,sharedSpeedIndex({...base,rows:[{...row,preferred:'both'}]}));
  assert.equal(preferred.preferred_direction,'both');
  assert.equal(preferred.maxspeed,undefined);
  correctSharedSpeed(simple,snapshot);
  assert.equal(simple.speed_highway,'service');
  assert.doesNotMatch(simple.speed_snapshot, /unknown/);
  for (const field of ['maxspeed','speed_label','speed_unit','speed_scoped']) assert.ok(!(field in simple));
  for (const [change, cause] of [[{osm_version:7},'version'], [{feature:'rail'},'mode'],
    [{railway:'rail'},'mode'], [{},'status']]) {
    const p = {...provider, id:65, ...change};
    const s = cause === 'status' ? sharedSpeedIndex({...base,rows:[{...row,id:65,flagged:true}]}) : snapshot;
    assert.equal(correctSharedSpeed(p,s),true);
    assert.equal(p.speed_conflict,cause);
    for (const field of ['maxspeed','speed_label','speed_unit']) assert.ok(!(field in p));
  }
  for (const change of [{id:'way-6'}, {osm_type:'node'}, {id:'w1'}, {osm_id:'2'}, {osm_way_count:1},
    {state:'proposed'}, {state:'disused'}, {id:null}, {id:'way-1;2'}]) {
    const p = {...provider, ...change};
    assert.equal(correctSharedSpeed(p,snapshot), false);
    assert.deepEqual(p,{...provider,...change});
  }
});

test('read a bounded snapshot once, share pending reads and fall back on unavailable or malformed lists', async () => {
  for (const body of [packed(sample),JSON.stringify(sample)]) {
    let calls = 0;
    const load = sharedSpeedReader(root, async (url, opts) => {
      assert.equal(url.href, 'https://atlas.example/data/shared-speeds.json.gz');
      assert.equal(opts.redirect, 'error');
      assert.equal(opts.cache, 'no-cache');
      calls++;
      return new Response(body);
    });
    const first = load();
    assert.equal(first,load());
    assert.deepEqual(await first,snapshot);
    assert.equal(await first, await load());
    assert.equal(calls,1);
  }
  for (const body of [new Response(null, {status:404}),new Response('{'),new Response(gzipSync(' '.repeat(SHARED_SPEED_BYTES + 1))),
    new Response(new Uint8Array(SHARED_SPEED_BYTES+1)),new Response(packed({...sample, complete:false}))]) {
    let calls = 0;
    const load = sharedSpeedReader(root, async () => { calls++; return body; });
    assert.equal(await load(), null);
    assert.equal(await load(), null);
    assert.equal(calls, 1, 'a missing first-party file must not start a request per tile');
  }
  assert.equal(await sharedSpeedReader(root, () => new Promise(() => {}), 5)(), null);
  for (const change of [{schema:2},{index:''},{sha256:'x'},{ways:1},{oldest:'none'},{newest:'2026-01-01T00:00:00Z'},
    {rows:[second,row]},{rows:[row,row]},...[{id:-1},{version:0},{mode:''},{flagged:1},{unit:'mps'},{highway:' '},
      {limit:-10},{limit:Infinity},{label:7},{rail:undefined},{flagged:true}].map(v=>({rows:[{...second,...v}]}))])
    assert.throws(() => sharedSpeedIndex({...sample,...change}), /Invalid shared/);
});

const observation = {id:2,version:3,mode:'preserved',tags:[['disused:railway','rail']]};
const flag = {id:3,version:5,mode:'rail',tags:[['construction','yes']]};

test('retain both the track and exact stage claims, independent of shared roads and speed keys', async t => {
  const dir = await mkdtemp(join(tmpdir(),'track-context-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const records = speedRecords();
  records.add(2,3,{railway:'preserved','disused:railway':'rail',disused:'no','source:railway':'x'});
  records.add(3,5,{railway:'rail',construction:'yes',maxspeed:'50'});
  records.add(64,1,{railway:'miniature',highway:'service',abandoned:'yes',razed:'yes',
    'disused:railway':'narrow_gauge','construction:railway':'tram','railway:construction':'x'});
  records.add(9,1,{railway:'tram','construction:railway':' ',construction:'no'});
  const meta = {...source,speedTags:records.totals};
  await writeFile(join(dir,'manifest.json'),JSON.stringify(meta));
  await records.write(join(dir,'speed-tags'),meta);
  const {ways,shared} = await buildSharedSpeeds(dir);
  assert.deepEqual([ways,shared],[4,1]);
  const data = JSON.parse(gunzipSync(await readFile(join(dir,'shared-speeds.json.gz'))));
  assert.deepEqual(data.lifecycle,[observation,flag,{id:64,version:1,mode:'miniature',
    tags:[['abandoned','yes'],['razed','yes'],['construction:railway','tram'],['disused:railway','narrow_gauge']]}]);
  const status = sharedSpeedIndex(data).lifecycle;
  assert.equal(status.size,3);
  assert.equal(status.get(2).flagged,false);
  assert.equal(status.get(3).flagged,true);
  const part = JSON.parse(gunzipSync(await readFile(join(dir,'speed-tags','2.json.gz'))));
  assert.deepEqual(part.dictionary,[[['railway','preserved'],['disused:railway','rail']]]);
  const rows = speedRows(readSpeedPart(part,2)(2),3);
  assert.match(JSON.stringify(rows),/disused:railway=rail/);
  assert.ok(!rows.some(([k])=>k==='Status flag'));
});

test('reject partial, duplicate, mismatched or unrelated stage observations',()=>{
  assert.equal(sharedSpeedIndex(sample).lifecycle.size,0);
  const bad = [{id:0},{version:0},{mode:''},{tags:[]},{tags:[['highway','track']]},
    {tags:[['disused','no']]},{tags:[['disused:railway',' ']]},{tags:[['razed','yes',0]]},
    {tags:[['removed','yes'],['removed','yes']]},{tags:[['notdisused:railway','rail']]}];
  for (const lifecycle of [null,{},[null],[observation,observation],[flag,observation],
    [{...flag,id:1,mode:'tram'}],[{...observation,id:1,mode:'tram'}],[{...observation,id:1,version:5}],
    ...bad.map(change=>[{...observation,...change}])])
    assert.throws(()=>sharedSpeedIndex({...sample,lifecycle}),/Invalid.*(stage|lifecycle)/i);
});

test('flagged tracks cannot set a present speed, historical prefixes alone preserve it', async () => {
  const present = {...provider,feature:'rail',owner:'a',osm_version:3};
  const body = tile({railway_line_high:{features:[
    line({...present,id:'2-1'}),line({...present,id:'3-0',osm_version:5}),
    line({...present,id:'4-0'}),line({...present,id:'3-2',state:'construction'}),
  ]}});
  for (const [scheme,source] of [['atlasrail','railway'],['atlasowner','ownerRail'],['atlasaxle','axleRail']]) {
    const {read,requests,protocol} = fixtureProtocols({body},()=>new Response(packed({...sample,lifecycle:[observation,flag]})));
    const layer = readTile(await read(scheme,'body')).layers.railway_line_high;
    const feature = i => ({source,sourceLayer:'railway_line_high',properties:layer.feature(i).properties});
    assert.equal(feature(0).properties.maxspeed,80);
    assert.equal(feature(1).properties.maxspeed,undefined);
    assert.equal(feature(1).properties.speed_label,undefined);
    assert.equal(feature(1).properties.speed_unit,undefined);
    assert.equal(feature(1).properties.state,'present');
    assert.equal(feature(2).properties.maxspeed,80);
    assert.equal(feature(3).properties.maxspeed,80);
    const prefix = protocol.trackStage(feature(0)), flagged = protocol.trackStage(feature(1));
    assert.equal(prefix.flagged,false);
    assert.equal(prefix.conflict,undefined);
    assert.equal(prefix.versionKnown,true);
    assert.equal(prefix.evidence,'disused:railway=rail');
    assert.match(prefix.source,/2 v3.*preserved.*2026-11-26/);
    assert.equal(flagged.flagged,true);
    assert.equal(flagged.evidence,'construction=yes');
    for (const f of [feature(2),feature(3),{...feature(1),source:'branchLines'},
      {...feature(1),sourceLayer:'signals_railway_line_low'},{...feature(1),properties:{...present,id:'2-0',osm_id:3}},
      {...feature(1),properties:{...present,id:'3-0',osm_way_count:2}}]) assert.equal(protocol.trackStage(f),undefined);
    const raw = properties=>({...feature(1),properties:{...present,id:'3-0',...properties}});
    assert.equal(protocol.trackStage(raw({})).conflict,'version');
    assert.equal(protocol.trackStage(raw({osm_version:5,feature:'tram'})).conflict,'mode');
    assert.equal(protocol.trackStage(raw({osm_version:undefined})).versionKnown,false);
    assert.equal(protocol.sharedSpeedCheck(raw({osm_version:5})),'status');
    assert.equal(requests.filter(k=>k==='shared-speeds.json.gz').length,1);
  }
});

const line = tags => ({type:2, geometry:[[[0,9],[3,5],[8,0]]], tags});
const tile = layers => encode.fromGeojsonVt(layers,{version:2,extent:4096});
function fixtureProtocols(tiles, response) {
  const protocols = {}, requests = [];
  const axle = encodeLoadingGauges([[65, JSON.stringify({maxaxleload:'20'})]]);
  const protocol = installLabelProtocols({addProtocol:(k,v) => protocols[k] = v}, {}, async url => {
    const name = new URL(url).pathname.split('/').pop();
    requests.push(name);
    if (name === 'shared-speeds.json.gz') return response();
    if (name === 'axle-load.json') return Response.json(axle);
    assert.ok(Object.hasOwn(tiles, name));
    return new Response(tiles[name]);
  }, {dataRoot:root});
  const read = async (scheme, name, controller = new AbortController()) =>
    (await protocols[scheme]({type:'arrayBuffer',url:scheme+'://https://tiles.example/'+name},controller)).data;
  return {requests,read,protocol,protocols};
}

test('a failed shared-track check qualifies the raw speed in all three protocols without changing the provider tile', async () => {
  const body = tile({railway_line_high:{features:[line({...provider,id:'65-0',owner:'owner'})]}});
  for (const [scheme,source] of [['atlasrail','railway'],['atlasowner','ownerRail'],['atlasaxle','axleRail']]) {
    for (const data of [() => new Response('',{status:404}), () => new Response(packed({...sample,rows:[row,row]}))]) {
      const {read,requests,protocol} = fixtureProtocols({body}, data);
      const raw = await read(scheme,'body');
      if (scheme === 'atlasrail') assert.deepEqual(new Uint8Array(raw),new Uint8Array(body));
      const properties = readTile(raw).layers.railway_line_high.feature(0).properties;
      const feature = {source,sourceLayer:'railway_line_high',properties};
      assert.equal(properties.maxspeed,80);
      assert.equal(protocol.sharedSpeedCheck(feature),'unavailable');
      assert.equal(protocol.matchesRecoveredSpeed(feature, feature),false);
      assert.deepEqual(protocol.trackStage(feature),{unavailable:'missing'});
      assert.equal(protocol.sharedSpeedCheck({...feature,sourceLayer:undefined,layer:{'source-layer':feature.sourceLayer}}),'unavailable');
      for (const change of [{id:'ambiguous'}, {osm_id:66}, {state:'proposed'}, {osm_way_count:2}, {speed_highway:'service'}])
        assert.equal(protocol.sharedSpeedCheck({...feature,properties:{...properties,...change}}),undefined);
      assert.equal(protocol.sharedSpeedCheck({...feature,source:'branchLines'}),undefined);
      assert.equal(protocol.sharedSpeedCheck({...feature,sourceLayer:'standard_railway_line_low'}),undefined);
      assert.equal(requests.filter(s=>s==='shared-speeds.json.gz').length,1);
    }
  }
});

test('retrying a failed check never relabels uncorrected tile speeds as rail limits', async t => {
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,11,29)});
  const body = tile({railway_line_high:{features:[line({...provider,id:'65-0'})]}});
  let calls = 0;
  const {read,protocol} = fixtureProtocols({body,other:body,fresh:body},
    () => ++calls === 1 ? new Response('',{status:503}) : new Response(packed(sample)));
  const feature = async name => ({
    source:'railway',sourceLayer:'railway_line_high',
    properties:readTile(await read('atlasrail',name)).layers.railway_line_high.feature(0).properties,
  });
  const first = await feature('body');
  assert.equal(first.properties.maxspeed,80);
  assert.equal(protocol.sharedSpeedCheck(first),'unavailable');
  t.mock.timers.tick(29999);
  assert.equal(protocol.sharedSpeedCheck(await feature('other')),'unavailable');
  assert.equal(calls,1);
  t.mock.timers.tick(1);
  const refreshed = await feature('fresh');
  assert.equal(calls,2);
  assert.equal(refreshed.properties.maxspeed,48.28);
  assert.equal(protocol.sharedSpeedCheck(refreshed),undefined);
  assert.equal(protocol.sharedSpeedCheck(first),'unapplied');
  assert.equal(protocol.matchesRecoveredSpeed(first, first),false);
  assert.equal(protocol.matchesRecoveredSpeed(first, refreshed),true);
  assert.equal(protocol.matchesRecoveredSpeed(first, {...refreshed,source:'ownerRail'}),false);
  assert.equal(protocol.matchesRecoveredSpeed(first, {...refreshed,sourceLayer:'railway_line_low'}),false);
  for (const update of [{id:'66-0'}, {osm_id:66}, {state:'construction'}, {osm_way_count:2},
    {osm_version:6}, {feature:'rail'}, {maxspeed:80}, {speed_label:'80'}, {speed_unit:'km/h'},
    {speed_highway:undefined}, {speed_snapshot:'an earlier observation'}]) {
    const wrong = {...refreshed, properties:{...refreshed.properties,...update}};
    assert.equal(protocol.matchesRecoveredSpeed(first, wrong),false,JSON.stringify(update));
  }
  assert.deepEqual(protocol.trackStage(first),{unavailable:'older'});
  assert.equal(first.properties.maxspeed,80);
});

test('the current comparison does not certify a previously uncorrected cached feature', async () => {
  const body = tile({railway_line_high:{features:[line({...provider,id:'65-0'})]}});
  const {read,protocol} = fixtureProtocols({body}, () => new Response(packed(sample)));
  const feature = {source:'railway',sourceLayer:'railway_line_high',properties:{...provider,id:'65-0'}};
  const corrected = readTile(await read('atlasrail','body')).layers.railway_line_high.feature(0).properties;
  assert.equal(protocol.sharedSpeedCheck(feature),'unapplied');
  assert.equal(protocol.sharedSpeedCheck({...feature,properties:corrected}),undefined);
  assert.equal(protocol.sharedSpeedCheck({...feature,properties:{...provider,id:'66-0'}}),undefined);
});

test('detailed rail, axle and owner agree without touching source bytes, text or overview groups', async () => {
  const tags = {...provider, id:'65-0', owner:'owner'};
  const group = {features:[line(tags)]};
  const body = tile({railway_line_high:{features:[line(tags),line(provider),line({...provider,id:'4-0'})]},
    railway_text_km:group, speed_railway_line_low:group});
  const low = tile({speed_railway_line_low:group});
  const {requests,read} = fixtureProtocols({body,low}, () => new Response(packed(sample)));
  assert.deepEqual(new Uint8Array(await read('atlasrail','low')),new Uint8Array(low));
  assert.deepEqual(new Uint8Array(await read('atlastext','body')),new Uint8Array(body));
  assert.ok(!requests.includes('shared-speeds.json.gz'));
  await Promise.all(['atlasrail','atlasaxle','atlasowner'].map(async scheme => {
    const {layers} = readTile(await read(scheme,'body'));
    const layer = layers.railway_line_high;
    const first = layer.feature(0);
    assert.equal(first.properties.maxspeed,48.28);
    assert.equal(first.properties.speed_label,'30 mph');
    assert.equal(first.properties.owner,'owner');
    if (scheme === 'atlasaxle') assert.equal(first.properties.axle_tonnes,20);
    if (scheme === 'atlasowner') assert.ok(first.properties.owner_color);
    assert.deepEqual(first.loadGeometry(),readTile(body).layers.railway_line_high.feature(0).loadGeometry());
    assert.equal(layer.feature(1).properties.maxspeed,undefined);
    assert.equal(layer.feature(1).properties.speed_label,undefined);
    assert.equal(layer.feature(2).properties.maxspeed,80);
    for (const k of ['railway_text_km','speed_railway_line_low']) assert.equal(layers[k].feature(0).properties.maxspeed,80);
  }));
  assert.equal(requests.filter(name=>name==='shared-speeds.json.gz').length,1);
  assert.deepEqual(new Uint8Array(await read('atlastext','body')),new Uint8Array(body));
  for (const data of [packed({...sample,rows:[]}),packed({...sample,rows:[row,row]})]) {
    const protocol = fixtureProtocols({body}, () => new Response(data));
    assert.deepEqual(new Uint8Array(await protocol.read('atlasrail','body')),new Uint8Array(body));
  }
});

test('cancelling one detailed tile releases its wait and leaves the shared read available', async () => {
  const body = tile({railway_line_high:{features:[line(provider)]}});
  for (const scheme of ['atlasrail','atlasaxle','atlasowner']) {
    let start, finish;
    const started = new Promise(resolve => { start = resolve; });
    const response = new Promise(resolve => { finish = resolve; });
    const {requests,read} = fixtureProtocols({body}, () => { start(); return response; });
    const controller = new AbortController();
    const cancelled = read(scheme,'body',controller);
    await started;
    const active = read('atlasrail','body');
    controller.abort();
    await assert.rejects(cancelled,{name:'AbortError'});
    finish(new Response(packed(sample)));
    const {layers} = readTile(await active);
    assert.equal(layers.railway_line_high.feature(0).properties.speed_highway,'service');
    assert.equal(requests.filter(name=>name==='shared-speeds.json.gz').length,1);
  }
});

test('a shared road on a miniature or preserved railway does not set its speed',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'shared-mode-speeds-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const records=speedRecords();
  for(const [i,railway] of ['miniature','preserved'].entries()){
    const tags={railway,highway:'service',maxspeed:'60'};
    records.add(10+i*10,3,tags);
    records.add(11+i*10,3,{...tags,'railway:maxspeed':'8'});
    records.add(12+i*10,3,{...tags,'railway:maxspeed':'8',disused:'yes'});
  }
  const meta={...source,speedTags:records.totals};
  await writeFile(join(dir,'manifest.json'),JSON.stringify(meta));
  await records.write(join(dir,'speed-tags'),meta);
  await buildSharedSpeeds(dir);
  const rows=JSON.parse(gunzipSync(await readFile(join(dir,'shared-speeds.json.gz')))).rows;
  assert.deepEqual(rows.map(({id,mode,flagged,limit})=>[id,mode,flagged,limit]),[
    [10,'miniature',false,undefined],[11,'miniature',false,8],[12,'miniature',true,undefined],
    [20,'preserved',false,undefined],[21,'preserved',false,8],[22,'preserved',true,undefined]
  ]);
});

test('only a cached detailed tile affected by a recovered observation needs replacement', async t => {
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,11,29)});
  const way = id => tile({railway_line_high:{features:[line({...provider,id:id+'-0'})]}});
  const overview = tile({speed_railway_line_low:{features:[line({...provider,id:'65-0'})]}});
  const schemes = ['atlasrail','atlasowner','atlasaxle'];
  for (const failAgain of [false,true]) {
    let calls = 0;
    const {protocols,requests} = fixtureProtocols({shared:way(65),ordinary:way(66),overview},
      () => ++calls === 1 || failAgain ? new Response('',{status:503}) : new Response(packed(sample)));
    const fetch = (name,scheme='atlasrail') => protocols[scheme]({
      type:'arrayBuffer',url:scheme+'://https://tiles.example/'+name,
    },new AbortController());
    const warning = await Promise.all(schemes.map(s => fetch('shared',s)));
    const ordinary = await fetch('ordinary');
    assert.equal((await fetch('overview')).speedRecheck,undefined);
    assert.equal((await fetch('shared','atlastext')).speedRecheck,undefined);
    assert.equal(calls,1);
    for (const result of [...warning,ordinary]) assert.equal(result.speedRecheck.delay,30000);
    t.mock.timers.tick(30000);
    assert.deepEqual(await Promise.all(warning.map(r=>r.speedRecheck.ready())),schemes.map(()=>!failAgain));
    assert.equal(await ordinary.speedRecheck.ready(),false);
    assert.equal(calls,2);
    if (!failAgain) for (const scheme of schemes) {
      const result = await fetch('shared',scheme);
      assert.equal(result.speedRecheck,undefined);
      assert.equal(result.atlasCoverage,'complete');
      assert.equal(readTile(result.data).layers.railway_line_high.feature(0).properties.maxspeed,48.28);
    }
    assert.equal(requests.filter(n=>n==='shared').length,1);
    assert.equal(requests.filter(n=>n==='ordinary').length,1);
  }
});

test('a closed rail protocol does not start a shared speed read when its recheck becomes due',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,11,29)});
  const body=tile({railway_line_high:{features:[line({...provider,id:'65-0'})]}});
  const {protocols,protocol,requests}=fixtureProtocols({body},()=>new Response('',{status:503}));
  const {speedRecheck}=await protocols.atlasrail({type:'arrayBuffer',url:'atlasrail://https://tiles.example/body'},new AbortController());
  protocol.dispose();
  t.mock.timers.tick(30000);
  assert.equal(await speedRecheck.ready(),false);
  assert.deepEqual(requests,['body','shared-speeds.json.gz']);
});
