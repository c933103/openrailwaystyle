import test from 'node:test';
import assert from 'node:assert/strict';
import {operatorBindingIndex} from '../scripts/timetable-operator-bindings.mjs';
import {publishedMetadata} from '../scripts/assemble-global-frequency.mjs';
import {createTimetableMatcher,bindTimetableSections,serviceGroupDigest} from '../scripts/timetable-frequency.mjs';
import {serviceRoutes,addResult,commitStage,toTable} from '../scripts/service-routes.mjs';
import {now,feed,points,operatorBindingsFor} from './fixtures/service-frequency/matching-fixture.mjs';

function corridor({returnCalls=[4,3,2,1],version=1,role='stop',competitor=false,operator='東京メトロ',removeTrack=false,siding=false}={}){
  const legs=[1,2,3].map(ref=>({type:'way',ref,role:''}));
  const relation=(id,calls,colour)=>({type:'relation',id,version:id===11?version:1,timestamp:'2026-10-01T00:00:00Z',
    tags:{route:'subway',ref:'G',name:'銀座線',colour,operator,network:'東京メトロ'},
    members:[...calls.map(ref=>({type:'node',ref:ref+100,role:id===11?role:'stop'})),...(id===11?legs.toReversed():legs)]});
  const t={routes:new Map(),ways:new Map()};
  addResult(t,toTable({osm3s:{timestamp_osm_base:'2026-10-02T00:00:00Z'},elements:[
    relation(10,[1,2,3,4],'#f39700'),
    ...returnCalls?[relation(11,returnCalls,'#f39700')]:[],
    ...siding?[{...relation(13,[1,2],'#f39700'),members:[
      {type:'node',ref:101,role:'stop'},{type:'node',ref:102,role:'stop'},{type:'way',ref:4,role:''}
    ]},{type:'way',id:4,geometry:points.slice(0,2).map(([lon,lat])=>({lon,lat:lat+0.0001}))}]:[],
    ...competitor?[relation(12,[1,2,3,4],'#556633')]:[],
    ...points.slice(1).map((b,i)=>({type:'way',id:i+1,geometry:[points[i],b].map(([lon,lat])=>({lon,lat}))}))
  ]}),'japan');
  commitStage(t,'japan');
  if(removeTrack)t.ways.delete(3);
  return t;
}
const digest=t=>serviceGroupDigest(t,serviceRoutes(t).get('r10'));
function reviewed(t=corridor()){
  const f=feed();f.agencies[0].agency_name='Metro brand';f.agencies[0].agency_url='https://operator.example.test/';
  f.routes[0].source_route_ids=['ginza'];
  const group_sha256=digest(t),operatorBindings=operatorBindingsFor(f);
  assert.match(group_sha256,/^[0-9a-f]{64}$/);
  operatorBindings.bindings[0].services=[{route_id:'ginza',ref:'G',group_sha256,through_relations:[10,11]}];
  const apply=(table=t,feeds=[f])=>{
    const m=createTimetableMatcher(table,{now,operatorBindings});
    for(const input of feeds)m.addFeed(input);
    return m.finish();
  };
  return {f,t,operatorBindings,group_sha256,apply};
}

test('a reviewed operator can be scoped to a single source route and complete OSM stop group',()=>{
  const {t,group_sha256,apply}=reviewed(),artifact=apply();
  assert.deepEqual(serviceRoutes(t).get('r10').relations,[10,11]);
  assert.equal(artifact.sections.length,3);
  assert.equal(artifact.records[0].profiles.am.rate,10);
  for(const record of artifact.records)assert.equal(record.stop_group_sha256,group_sha256);
  assert.equal(bindTimetableSections(corridor(),artifact).sections.size,3);
  assert.equal(bindTimetableSections(corridor(),artifact).staleSections,0);
  const published=JSON.parse(JSON.stringify(publishedMetadata(artifact)));
  assert.equal(published.records[0].stop_group_sha256,group_sha256);
  assert.equal(bindTimetableSections(corridor(),published).sections.size,3);
  assert.equal(bindTimetableSections(corridor({version:2}),published).staleSections,3);
});

test('a nearby terminal track used only by a short working cannot inherit the group rate',()=>{
  const {t,apply,operatorBindings}=reviewed(corridor({siding:true}));
  assert.deepEqual(serviceRoutes(t).get('r10').relations,[10,11,13]);
  const a=apply();
  assert.deepEqual(a.sections.map(x=>x.way),[1,2,3]);
  assert.equal(bindTimetableSections(t,a).sections.has(4),false);
  assert.ok(t.ways.has(4));
  operatorBindings.bindings[0].services[0].through_relations=[10,14];
  assert.equal(apply().matching.feeds[0].matchingReasons.reviewed_service_group_changed,1);
  // The old agency-wide assertion admitted the nearby fourth track.
  delete operatorBindings.bindings[0].services;
  assert.deepEqual(apply().sections.map(x=>x.way),[1,2,3,4]);
});

test('a changed stop, order, role, operator, member set or version retracts even otherwise identical shared edges',()=>{
  const {apply}=reviewed(),artifact=apply();
  for(const mutation of [{returnCalls:[4,3,5,1]},{returnCalls:[4,2,3,1]},{returnCalls:[4,2,1]},
    {role:'stop_exit_only'},{returnCalls:null},{operator:'Another operator'},{version:2}]){
    const changed=corridor(mutation),a=apply(changed);
    assert.equal(a.sections.length,0);
    assert.equal(a.matching.feeds[0].matchingReasons.reviewed_service_group_changed,1);
    assert.equal(a.matching.feeds[0].unmatchedRoutes,1);
    assert.equal(a.matching.feeds[0].ambiguousRoutes,0);
    assert.equal(bindTimetableSections(changed,artifact).staleSections,3);
  }
  // A conflicting declaration drops out of this group. The surviving
  // singleton has a valid revision of its own, but cannot reuse the pair.
  const conflicted=corridor();
  conflicted.routes.get('r11').evidence.conflict=true;
  assert.deepEqual(serviceRoutes(conflicted).get('r10').relations,[10]);
  assert.equal(digest(conflicted),digest(corridor({returnCalls:null})));
  assert.equal(apply(conflicted).sections.length,0);
  assert.equal(bindTimetableSections(conflicted,artifact).staleSections,3);
  for(const change of [r=>{r.evidence.snapshot=null;},r=>{r.evidence.complete=false;}]){
    const t=corridor();change(t.routes.get('r11'));
    assert.equal(digest(t),null);
    assert.equal(apply(t).sections.length,0);
    assert.equal(bindTimetableSections(t,artifact).staleSections,3);
  }
  assert.equal(digest(corridor({returnCalls:[1]})),null);
  assert.equal(digest(corridor({removeTrack:true})),null);
  for(const record of artifact.records)delete record.stop_group_sha256;
  assert.equal(bindTimetableSections(corridor(),artifact).staleSections,3);
});

test('a route-limited review cannot admit sibling, renamed or consolidated records, or suppress competing services',()=>{
  const {apply}=reviewed();
  for(const mutation of [r=>{delete r.source_route_ids;},r=>{r.source_route_ids=['ginza','other'];},
    r=>{r.source_route_ids=['other'];},r=>{r.route_id='other';r.source_route_ids=['other'];},
    r=>{r.route_short_name='g';},r=>{r.route_short_name='';},r=>{delete r.agency_id;}]){
    const {f,apply}=reviewed();
    mutation(f.routes[0]);
    for(const s of f.segments)s.route_id=f.routes[0].route_id;
    assert.equal(apply().sections.length,0);
  }
  const ambiguous=apply(corridor({competitor:true}));
  assert.equal(ambiguous.sections.length,0);
  assert.equal(ambiguous.matching.feeds[0].matchingReasons.multiple_corroborated_osm_services,1);
});

test('verified duplicates retain a stop constraint even if the other source expires first',()=>{
  const {f,t,apply,operatorBindings,group_sha256}=reviewed();
  f.source.input_signature='c'.repeat(64);
  const other=structuredClone(f);
  other.source.id='duplicate';other.source.valid_until=now/1000+5000;
  const binding=structuredClone(operatorBindings.bindings[0]);
  binding.id='agency-review';binding.feed=other.source.id;delete binding.services;
  operatorBindings.bindings.push(binding);
  for(const feeds of [[other,f],[f,other]]){
    const a=apply(t,feeds);
    assert.equal(a.sections.length,3);
    assert.equal(a.records[0].stop_group_sha256,group_sha256);
    assert.equal(a.records[0].properties.frequency_until,other.source.valid_until);
    assert.equal(bindTimetableSections(corridor({version:2}),a).staleSections,3);
  }
});

test('invalid route limits fail the registry instead of falling back to a whole agency',()=>{
  const {operatorBindings}=reviewed();
  const [b]=operatorBindings.bindings,[s]=b.services;
  for(const services of [null,undefined,[],new Array(1),[null],[s,s],Array(65).fill(s),
    ...[undefined,[],new Array(1),[0],['11'],[3,3],Array.from({length:65},(_,i)=>i+1)].map(through_relations=>[{...s,through_relations}]),
    [{...s,ref:''}],[{...s,route_id:3}],[{...s,group_sha256:'A'.repeat(64)}],[{...s,unknown:1}]]){
    assert.throws(()=>operatorBindingIndex({schema:1,bindings:[{...b,services}]}),/Invalid reviewed/);
  }
});
