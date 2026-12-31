import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync, gunzipSync} from 'node:zlib';
import {ownerField, ownerWay, readOwnerPart, ownerLookup, ownerRows} from '../styles/owner-tags.mjs';
import {isOwnerRelation, ownerRecords} from '../scripts/owner-tags.mjs';
import {lifecycleFeatures} from '../scripts/build-extract-lifecycle.mjs';
import {TRACKS} from '../scripts/lifecycle.mjs';

const source = {complete:true, extract:{index:'sample'},
  oldestSource:'2026-12-26T21:21:21Z', newestSource:'2026-12-28T20:33:06Z'};
const file = {schema:1, kind:'owner-tags', index:'sample', complete:false,
  oldest:source.oldestSource, newest:source.newestSource, parts:64,part:0,count:2,
  ways:[64,10,0,64,3,1],dictionary:[
    [['stage','present'],['owner','A; B'],['operator','B'],['highway','residential'],['owner:wikidata','Q123;Q234']],
    [['stage','abandoned'],['operator','Z'],['historic:owner','A']],
  ], relations:[[1,6,'railway','County',[64,128]],[2,1,'tracks','Both',[64,192]]]};
const row = (id,p) => ownerRows(readOwnerPart(structuredClone(file),0)(id),p).map(r=>r.join(' ')).join('\n');
const member = (ref,role='',type='way') => ({type,ref,role});
const relation = (id,route,owner,members) => ({id,version:3,type:'relation',tags:{type:'route',route,owner},members});

test('only explicit individual track IDs can trigger owner comparison', () => {
  for (const [source,sourceLayer] of [['ownerRail','railway_line_high'],['branchLines','branch_lines'],['inactiveRegional','lifecycle']]) {
    const lookup = (properties,layer=sourceLayer) => ownerWay({source,sourceLayer:layer,id:23,properties});
    assert.equal(lookup({id:'way-7-2',osm_id:7}),7);
    assert.equal(lookup({osm_id:7,osm_type:'way'}),7);
    for (const p of [{},{id:'0'},{id:7,osm_way_count:1},{osm_id:12,id:7},{osm_id:'7',osm_type:'relation'},
      {id:-7},{id:'foo-7'},{id:'way-3.2'},{id:Number.MAX_SAFE_INTEGER+1}]) assert.equal(lookup(p),undefined);
    for (const layer of ['operator_railway_line_low','atlas_mainline_overview','stations',null])
      assert.equal(lookup({id:7},layer),undefined);
  }
  for (const source of ['ownerLow','railReference','railway','service','stations'])
    assert.equal(ownerWay({source,sourceLayer:'railway_line_high',properties:{id:1}}),undefined);
});

test('raw ownership evidence keeps scoped, translated, indirect and historical fields separate', () => {
  for (const key of ['owner','Owner','owner:ref','owner:short:eu','owner:type','owner:owner','operator:owner','owner:wikidata',
    'ownership','massgis:FEE_OWNER','source:owner','was:ownership','historic:owner','railway:owner','landowner','alt_owner',
    'owner:start_date','highway','operator','construction:owner:wikidata']) assert.equal(ownerField(key),true,key);
  for (const key of ['ownerless','ownername','homepage','operator:wikidata','network','name','source','name:en','note',
    'railway','stage','infrastructure_ownerless','toString','__proto__']) assert.equal(ownerField(key),false,key);
});

test('a list or a parent does not resolve ownership of a particular shared track', () => {
  const a = row(64,{owner:'A; B',osm_version:11});
  for (const text of ['Owner snapshot Partial · 2026-12-26 to 2026-12-28','64 v10 · present','Way owner A; B','Way operator B',
    'highway=residential','owner:wikidata=Q123;Q234','Track relation 1 v6 · railway · County','Track relation 2 v1 · tracks · Both',
    'different owner labels','Different observation','ownership shares','Relation coverage is limited']) assert.ok(a.includes(text),text);
  assert.match(row(64,{osm_version:'10'}),/layer omits the owner/);
  assert.doesNotMatch(row(64,{osm_version:'10'}),/Different observation/);
  const b = row(128,{owner:'County',state:'abandoned',osm_version:3});
  assert.match(b,/Way owner No owner name/);
  assert.match(b,/Way operator Z/);
  assert.match(b,/historic:owner=A/);
  assert.match(b,/cannot establish current ownership/);
  assert.match(b,/displayed owner is absent/);
  assert.doesNotMatch(b,/Different observation|Way owner County|Way owner Z|different owner labels/);
  assert.match(row(128,{state:'present'}),/Different observation/);
  assert.match(row(192),/Way 192 has no match[\s\S]*Track relation 2 v1/);
  assert.doesNotMatch(row(192),/No owner name|Way operator|Way owner/);
  assert.doesNotMatch(row(256),/Track relation|Way owner/);
});

test('an owner identifier, qualification or unrecognized value never replaces the missing owner name', () => {
  const result=ownerRows({way:1,version:3,complete:true,oldest:file.oldest,newest:file.oldest,relations:[],
    tags:[['stage','ambiguous'],['operator','Operator'],['owner:wikidata','Q750832'],['Owner','Other'],['owner:en','English'],
      ['ownership','public'],['operator:owner','Parent']]});
  assert.deepEqual(result[0],['Owner snapshot','2026-12-26']);
  assert.equal(result.filter(([key])=>key==='Related tag').length,5);
  assert.equal(result.find(([key])=>key==='Way owner')[1],'No owner name on this version of the way');
  assert.match(result.map(r=>r.join(' ')).join(' '),/Different observation/);
});

test('generic labels and malformed references remain visible with an explanation', () => {
  const r={way:4744516,version:25,complete:true,oldest:file.oldest,newest:file.newest,relations:[],
    tags:[['stage','present'],['owner','state'],['owner:wikidata','Q358752  passenger_lines = 2']]};
  const values = ownerRows(r).map(pair=>pair.join(' ')).join(' ');
  assert.match(values,/Way owner state Owner description/);
  assert.match(values,/owner:wikidata=Q358752  passenger_lines = 2 Identifier/);
  assert.doesNotMatch(row(64),/Identifier|Owner description/);
});

test('owner parts reject unrelated data, invalid versions, duplicated claims and cross-part member IDs', () => {
  for(const diff of [{kind:'control-tags'},{complete:null},{index:''},{part:1},{schema:2},
    {dictionary:[[['stage','unknown']]]},{dictionary:[[['stage','present'],['control','yes']]]},
    {ways:[64,1,0,0,2,1]},{ways:[64,0,0,64,1,1]},{relations:undefined},{relations:[null]},
    {relations:[file.relations[0],file.relations[0]]},{relations:file.relations.slice().reverse()}])
    assert.throws(()=>readOwnerPart(structuredClone({...file,...diff}),0));
  for (const [key,values] of [[0,[-1,0,'1',2**53]],[1,[null,{},0,-4]],[2,['train','subway',null]],[3,['',42,' ']],
    [4,[[65],[64,64],[128,64],[0],[-64],['64'],[],'64']]]) {
    for (const value of values) {
      const data=structuredClone(file);
      data.relations[0][key]=value;
      assert.throws(()=>readOwnerPart(data,0));
    }
  }
});

test('all modes and lifecycle rows survive one pass without borrowing ownership or double counting repeated members', async t => {
  const dir=await mkdtemp(join(tmpdir(),'atlas-owners-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=ownerRecords();
  const rows = [
    ...TRACKS.map((railway,i)=>({type:'way',id:i+1,version:3,tags:{railway,operator:'Metro'}})),
    {type:'way',id:63,version:1,tags:{railway:'station',owner:'Station'}},
    {type:'way',id:64,version:4,tags:{railway:'rail',construction:'yes',owner:'City','source:owner':'Survey'}},
    {type:'way',id:128,version:5,tags:{'abandoned:railway':'rail',owner:'Other'}},
    {type:'way',id:192,version:2,tags:{railway:'tram',proposed:'yes',highway:'service','operator:owner':'A'}},
    relation(23,'railway','Region',[member(1),member(1),member(64),member(128),member(192,'platform'),member(192,'','node')]),
    relation(27,'tracks','West',[member(64),member(256)]),
    relation(32,'train','Service',[member(64)]),
    relation(33,'railway','  ',[member(64)]),
    relation(35,'railway','Operator',[member(64,'forward')]),
    {...relation(41,'tracks','Line',[member(64)]),tags:{type:'route_master',route:'tracks',owner:'Line'}},
  ];
  for(const r of rows.slice(-6))assert.equal(isOwnerRelation(r),[23,27,35].includes(r.id));
  const read=async (pbf,{keep,onElement,onWayTags})=>{
    for(const r of rows){
      if(r.type==='way')onWayTags(r.id,r.version,r.tags);
      if(keep(r))await onElement({...r,geometry:[{lat:0,lon:1},{lat:1,lon:1}]});
    }
    return {read:rows.length,kept:5,withoutGeometry:0};
  };
  const result=await lifecycleFeatures('fixture',{read,...store});
  assert.deepEqual(result.features.map(f=>f.id),[64,128]);
  assert.deepEqual(store.totals,{schema:1,parts:64,ways:TRACKS.length+3,withOwner:2,relations:2,memberships:5});
  await store.write(dir,source);
  assert.equal((await readdir(dir)).length,64);
  const readPart=async part=>readOwnerPart(JSON.parse(gunzipSync(await readFile(join(dir,part+'.json.gz')))),part);
  const first=await readPart(1);
  assert.deepEqual(first(1).tags,[['stage','present'],['operator','Metro']]);
  assert.deepEqual(first(1).relations,[{id:23,version:3,route:'railway',owner:'Region'}]);
  assert.equal((await readPart(63))(63).tags,undefined);
  const group=await readPart(0);
  assert.deepEqual(group(64).tags,[['stage','construction'],['owner','City'],['source:owner','Survey']]);
  assert.deepEqual(group(64).relations.map(r=>r.id),[23,27]);
  assert.deepEqual(group(128).tags,[['stage','abandoned'],['owner','Other']]);
  assert.deepEqual(group(192).tags,[['stage','ambiguous'],['highway','service'],['operator:owner','A']]);
  assert.deepEqual(group(192).relations,[]);
  assert.equal(group(256).tags,undefined);
  assert.equal(group(256).relations[0].owner,'West');
});

test('shared request checks gzip, versions and identity and recovers after a broken part',async()=>{
  let reads=0;
  const get=ownerLookup(async (url,options)=>{
    assert.equal(url,'data/owner-tags/0.json.gz');
    assert.equal(options.redirect,'error');
    if(++reads===1)return Response.json({...file,kind:'control-tags'});
    return new Response(gzipSync(JSON.stringify(file)));
  });
  await assert.rejects(get(64));
  const [a,b]=await Promise.all([get(64),get(128)]);
  assert.equal(reads,2);
  assert.ok(a.some(([key])=>key==='Way operator'));
  assert.ok(b.some(([key])=>key==='Ownership date'));
  await assert.rejects(get(0));
  await assert.rejects(ownerLookup(async()=>new Response('',{status:404}))(64));
});
