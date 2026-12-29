import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gzipSync, gunzipSync} from 'node:zlib';
import {controlField, controlLookup, controlRows, controlWay, readControlPart} from '../styles/control-tags.mjs';
import {controlRecords} from '../scripts/control-tags.mjs';

const source = {complete:true, extract:{index:'sample'}, oldestSource:'2026-12-26T21:21:21Z', newestSource:'2026-12-28T20:33:06Z'};
const fixture = {schema:1, kind:'control-tags', index:'sample', complete:true, oldest:source.oldestSource, newest:source.newestSource,
  parts:64,part:0,count:2,ways:[64,10,0,64,3,1],dictionary:[
    [['stage','present'],['railway:etcs','no'],['railway:train_protection','TR:TSI']],
    [['stage','construction']],
  ]};

test('observations distinguish protection, operation, authority and qualifications without inferring a system', () => {
  for (const key of ['etcs','kavach','ktcs','atb-eg','zub123','sop','train_protection','crocodile'])
    assert.equal(controlField('railway:'+key),'Protection tag');
  for (const key of ['twc','tcb','ctc','dtc','bapr','staff']) assert.equal(controlField('railway:'+key),'Operating method tag');
  assert.equal(controlField('railway:ato'),'Automatic operation tag');
  for (const key of ['railway:block_section','railway:radio','railway:TSI']) assert.equal(controlField(key),'Control context tag');
  for (const key of ['train_control','train_protection','lzb']) assert.equal(controlField(key),'Unprefixed tag');
  for (const key of ['railway:imu','railway:cts','railway:avr','railway:ari']) assert.equal(controlField(key),'Other railway tag');
  for (const key of ['construction:railway:etcs','source:railway:twc','railway:train_protection:ETCS','railway:pzb:type',
    'railway:aws:backward','railway:integra_signum:ALS','railway:ETCS:conditional'])
    assert.equal(controlField(key),'Qualified tag');
  for (const key of ['name','note','railway:operator','railway:signal:etcs','maxspeed:etcs','railway:etcs_test','tramway:ctc','radio','maxspeed:lzb','train_control_note',
    'railway:toString','railway:__proto__','railway:train_protection_ref']) assert.equal(controlField(key),undefined);
});

test('one version per track including flagged and untagged lines, retaining the raw list and negative together', async t => {
  const dir = await mkdtemp(join(tmpdir(),'control-tags-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=controlRecords();
  store.onWayTags(1,1,{railway:'signal_box','railway:ctc':'yes'});
  store.onWayTags(2,1,{highway:'residential','railway:ato':'yes'});
  store.onWayTags(64,10,{railway:'rail',operator:'A','railway:train_protection':'TR:TSI','railway:etcs':'no'});
  store.onWayTags(128,3,{railway:'construction',construction:'rail'});
  store.onStage(128,3,'construction',{railway:'construction',construction:'rail'});
  const past={railway:'rail',disused:'yes','disused:railway:ctc':'yes','railway:ato':'no'};
  store.onWayTags(129,2,past);
  store.onStage(129,2,'disused',past);
  store.onWayTags(130,4,{railway:'subway',disused:'yes',abandoned:'yes','railway:ato':'dto'});
  store.onWayTags(131,6,{railway:'preserved','railway:twc':'noyes'});
  store.onWayTags(132,4,{railway:'miniature'});
  await store.write(dir,source);
  assert.deepEqual(store.totals,{schema:1,parts:64,ways:6,withControlKeys:4});
  assert.equal((await readdir(dir)).length,64);
  const part = async n=>JSON.parse(gunzipSync(await readFile(join(dir,n+'.json.gz'))));
  assert.deepEqual(await part(0),fixture);
  const read = async way=>readControlPart(await part(way%64),way%64)(way);
  assert.equal((await read(1)).tags,undefined);
  assert.equal((await read(2)).tags,undefined);
  assert.deepEqual((await read(129)).tags,[['stage','disused'],['disused:railway:ctc','yes'],['railway:ato','no']]);
  assert.equal((await read(130)).tags[0][1],'ambiguous');
  assert.deepEqual((await read(131)).tags[1],['railway:twc','noyes']);
  assert.equal((await read(132)).tags.length,1);
});

test('control observations require a single track ID in a supported layer', () => {
  const item={source:'railway',sourceLayer:'railway_line_high',properties:{id:'64-0'}};
  assert.equal(controlWay(item),64);
  assert.equal(controlWay({source:'branchLines',sourceLayer:'branch_lines',properties:{osm_id:64}}),64);
  assert.equal(controlWay({source:'inactiveRegional',sourceLayer:'lifecycle',properties:{id:'way-64'}}),64);
  for (const change of [{source:'control'},{sourceLayer:'signals_railway_line_low'},{source:'railReference'},
    {sourceLayer:'railway_station'},{sourceLayer:'atlas_mainline_overview'},{properties:{id:64,osm_way_count:1}},
    {properties:{id:64,osm_type:'node'}},{properties:{osm_id:64,id:'65-0'}},{id:64,properties:{}}])
    assert.equal(controlWay({...item,...change}),undefined);
});

test('missing matches, no keys, partial data and a different stage or version remain distinguishable', () => {
  const read=readControlPart({...structuredClone(fixture),complete:false},0);
  const text=(way,props)=>controlRows(read(way),props).flat().join(' ');
  assert.match(text(64),/Partial.*64 v10.*railway:etcs=no.*railway:train_protection=TR:TSI/);
  assert.match(text(64,{osm_version:11}),/Different observation/);
  assert.match(text(128),/Different observation.*No recognized/);
  assert.doesNotMatch(text(128,{state:'construction',osm_version:'3'}),/Different observation/);
  assert.match(text(192),/no match/);
  for (const replacement of [{kind:'stage-gauges'},{part:1},{ways:[64,10,0,0,3,1]},
    {dictionary:[[['stage','bad'],['railway:etcs','no']],fixture.dictionary[1]]},
    {dictionary:[[['stage','present'],['operator','label']],fixture.dictionary[1]]}])
    assert.throws(()=>readControlPart(structuredClone({...fixture,...replacement}),0));
});

test('the selection uses one bounded, retryable partition without requiring the provider to supply original keys',async()=>{
  const reads=[];
  const load=controlLookup(async url=>{
    reads.push(url);
    return reads.length===1 ? new Response('',{status:404}) : new Response(gzipSync(JSON.stringify(fixture)));
  });
  assert.deepEqual(reads,[]);
  await assert.rejects(load(64));
  const [a,b]=await Promise.all([load(64),load(128)]);
  assert.equal(a[1][1],'64 v10 · present');
  assert.equal(b[1][1],'128 v3 · construction');
  assert.deepEqual(reads,['data/control-tags/0.json.gz','data/control-tags/0.json.gz']);
  await assert.rejects(controlLookup(()=>new Promise(()=>{}),5)(64),/timed out/);
});
