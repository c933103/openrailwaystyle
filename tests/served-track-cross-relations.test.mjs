import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import test from 'node:test';
import {buildServedTrack} from '../scripts/station-anchors/served-track.mjs';

const station=(id,mode='train')=>({id,station:mode,lat:47.908,lon:106.8,osm_version:1});
const stop=(id,modes=['train'])=>({type:'node',id,version:1,lat:47.908,lon:106.8001,tags:{public_transport:'stop_position',...Object.fromEntries(modes.map(mode=>[mode,'yes']))}});
const track=(id,ref,railway='rail')=>({type:'way',id,version:1,tags:{railway},nodes:[901,ref,902]});
const area=(id,stationId,ref,extra={})=>{const [type,num]=stationId.split('-');return {type:'relation',id,version:1,tags:{public_transport:'stop_area',...extra},members:[{type,ref:Number(num),role:'station'},{type:'node',ref,role:'stop'}]}};
const s1=station('node-101'),s2=station('way-102');
const n1=stop(501),n2=stop(502),t1=track(701,501),t2=track(702,502);
const a1=area(801,s1.id,501),a2=area(802,s2.id,501);
const resolve=async(stations,areas,nodes=[n1,n2],ways=[t1,t2])=>{
  const answer=await buildServedTrack(stations,areas,async function*(refs){yield* nodes.filter(n=>refs.has(n.id))},async function*(refs){yield* ways.filter(w=>w.nodes.some(id=>refs.has(id)))});
  return answer.results;
};
const states=rows=>Object.fromEntries(rows.map(row=>[row.stationId,row.state]));
const assertConflict=rows=>{
  assert.deepEqual(states(rows),{'node-101':'ambiguous','way-102':'ambiguous'});
  assert.ok(rows.every(x=>!('stopId' in x)&&!('coordinates' in x)&&!('railWayIds' in x)),JSON.stringify(rows));
};
test('separate stop areas cannot independently certify the same stop for distinct compatible typed IDs',async()=>assertConflict(await resolve([s1,s2],[a1,a2])));
test('ownership conflict is relation and station traversal-order independent',async()=>{
  const rows=await resolve([s1,s2],[a1,a2]);
  const reverse=await resolve([s2,s1],[a2,a1]);
  assertConflict(rows);assertConflict(reverse);assert.deepEqual(reverse,rows);
});
test('repeated same typed station and stop across relations are a single explicit claim',async()=>{
  const rows=await resolve([s1],[a1,area(802,s1.id,501)]);
  assert.equal(rows.length,1);assert.equal(rows[0].state,'explicit');
  assert.deepEqual(rows[0].areaIds,['relation-801','relation-802']);
  assert.equal(rows[0].stopId,'node-501');
});
test('distinct stops in separate relations remain explicit',async()=>{
  const rows=await resolve([s1,s2],[a1,area(802,s2.id,502)]);
  assert.deepEqual(states(rows),{'node-101':'explicit','way-102':'explicit'});
  assert.equal(rows[0].stopId,'node-501');assert.equal(rows[1].stopId,'node-502');
});
test('same numeric OSM station ID with different object types are distinct ownership claims',async()=>{
  const other=station('way-101');
  const rows=await resolve([s1,other],[a1,area(802,other.id,501)]);
  assert.deepEqual(states(rows),{'node-101':'ambiguous','way-101':'ambiguous'});
});
test('separate relation with incompatible mode cannot compete for the train stop',async()=>{
  const other=station(s2.id,'subway');
  const rows=await resolve([s1,other],[a1,a2]);
  assert.deepEqual(states(rows),{'node-101':'explicit','way-102':'unverified'});
});
test('inactive competing stop area is not a claim',async()=>{
  const rows=await resolve([s1,s2],[a1,area(802,s2.id,501,{disused:'yes'})]);
  assert.deepEqual(states(rows),{'node-101':'explicit'});
});
test('cross-relation ambiguity does not leak into a different independently served station',async()=>{
  const s3=station('relation-103');
  const rows=await resolve([s1,s2,s3],[a1,a2,area(803,s3.id,502)]);
  assert.deepEqual(states(rows),{'node-101':'ambiguous','relation-103':'explicit','way-102':'ambiguous'});
  assert.equal(rows.find(x=>x.stationId===s3.id).stopId,'node-502');
});
test('shared node with simultaneous separately tagged modes retains conservative same-area policy',async()=>{
  const other=station(s2.id,'subway');
  const modal=stop(501,['train','subway']);
  const tracks=[t1,track(703,501,'subway')];
  const separate=await resolve([s1,other],[a1,a2],[modal],tracks);
  const same=await resolve([s1,other],[{...a1,members:[...a1.members,a2.members[0]]}],[modal],tracks);
  assertConflict(separate);assertConflict(same);
});

// Region clipping can hide a competitor even after regional construction is
// conservative. The final assembly must preserve the same typed-stop invariant.
import {sealRegional,mergeRegionalAnchors} from '../scripts/station-anchors/anchor-binding.mjs';
const digest='a'.repeat(64);
const canonical=new Map([[s1.id,{sourceCoordinates:[s1.lon,s1.lat],sourceVersion:1,possibleRegions:['a']}],[s2.id,{sourceCoordinates:[s2.lon,s2.lat],sourceVersion:1,possibleRegions:['b']}]]);
function regional(region,claims) {
 const m={region,sourceTimestamp:'2026-11-01T00:00:00Z',pbfSha256:digest,filteredSha256:digest,filter:digest};
 const inventory=claims.map(({stationId,sourceVersion=1})=>({stationId,sourceCoordinates:canonical.get(stationId).sourceCoordinates,sourceVersion}));
 const relationNumber=id=>1000+Number(id.split('-')[1]);
 const results=claims.map(({stationId,stopId='node-501',state='explicit',stopClaims})=>({stationId,sourceCoordinates:canonical.get(stationId).sourceCoordinates,state,
   ...(state==='explicit'?{stopId,coordinates:[106.8001,47.908],railWayIds:['way-701'],areaIds:['relation-'+relationNumber(stationId)]}:{stopClaims:stopClaims??[]})}));
 const relationRevisions=results.filter(r=>r.state==='explicit').map(r=>[relationNumber(r.stationId),1,createHash('sha256').update(r.stationId+r.stopId).digest('hex'),[r.stationId],[r.stopId]]);
 const sealed=sealRegional(m,{inventory,results,relationRevisions});
 return [{...m,anchors:{sha256:sealed.sha256}},sealed.bytes];
}
function assemble(parts,c=canonical) {
 return mergeRegionalAnchors(parts.map(([e])=>e),new Map(parts.map(([e,b])=>[e.region,b])),c);
}
test('independently certified region sidecars cannot both publish one stop for distinct station IDs',()=>{
 const a=regional('a',[{stationId:s1.id}]),b=regional('b',[{stationId:s2.id}]);
 const merged=assemble([a,b]);
 assert.equal(merged.anchors.size,0);
 assert.deepEqual(Object.fromEntries(merged.withheld),{[s1.id]:'shared-stop-conflict',[s2.id]:'shared-stop-conflict'});
 const rev=assemble([b,a]);assert.deepEqual(Object.fromEntries(rev.withheld),Object.fromEntries(merged.withheld));
});
test('repeated same station and stop across verified regions is one eligible owner',()=>{
 const a=regional('a',[{stationId:s1.id}]),b=regional('b',[{stationId:s1.id}]);
 const c=new Map(canonical);c.set(s1.id,{...c.get(s1.id),possibleRegions:['a','b']});
 const merged=assemble([a,b],c);
 assert.equal(merged.anchors.size,1);assert.equal(merged.anchors.get(s1.id).stopId,'node-501');
});
test('separate regional stops do not suppress unrelated verified station anchors',()=>{
 const a=regional('a',[{stationId:s1.id}]),b=regional('b',[{stationId:s2.id,stopId:'node-502'}]);
 const merged=assemble([a,b]);assert.equal(merged.anchors.size,2);
});
test('stale regional competing station revision leaves raw ownership unresolved',()=>{
 const a=regional('a',[{stationId:s1.id}]),b=regional('b',[{stationId:s2.id}]);
 const c=new Map(canonical);c.set(s2.id,{...c.get(s2.id),sourceVersion:2});
 const merged=assemble([a,b],c);assert.equal(merged.anchors.size,0);assert.equal(merged.withheld.get(s1.id),'unreconciled-stop-owner');
});
test('explicit canonical competing claim still blocks a different anchor if competitor itself is withheld',()=>{
 const a=regional('a',[{stationId:s1.id},{stationId:s2.id}]),b=regional('b',[{stationId:s2.id,state:'ambiguous'}]);
 const c=new Map(canonical);c.set(s2.id,{...c.get(s2.id),possibleRegions:['a','b']});
 const result=assemble([a,b],c);
 assert.equal(result.anchors.size,0);
 assert.equal(result.withheld.get(s1.id),'shared-stop-conflict');
 assert.equal(result.withheld.get(s2.id),'not-explicit-in-all-matching-regions');
});

test('clipped station-role member withholds a regional claim through assembly',async()=>{
 const shared={...a1,members:[...a1.members,a2.members[0]]};
 const first=await resolve([s1],[shared]);
 const second=await resolve([s2],[shared],[]);
 assert.deepEqual(states(first),{'node-101':'incomplete'});
 assert.deepEqual(states(second),{'way-102':'incomplete'});
 assert.ok([...first,...second].every(r=>!('stopId' in r)));
 const combined=assemble([regional('a',first),regional('b',second)]);
 assert.equal(combined.anchors.size,0);
 assertConflict(await resolve([s1,s2],[shared]));
});
test('unclassified empty-role member does not suppress a known station and stop',async()=>{
 const shared={...a1,members:[...a1.members,{type:'way',ref:999,role:''}]};
 assert.deepEqual(states(await resolve([s1],[shared])),{'node-101':'explicit'});
});


test('ambiguous regional row retains both evidenced stop claims and blocks a competing anchor',async()=>{
 const multi={...a2,members:[...a2.members,{type:'node',ref:502,role:'stop'}]};
 const first=await resolve([s1],[a1]);
 const second=await resolve([s2],[multi]);
 assert.deepEqual(states(first),{[s1.id]:'explicit'});
 assert.deepEqual(states(second),{[s2.id]:'ambiguous'});
 const merged=assemble([regional('a',first),regional('b',second)]);
 assert.equal(merged.anchors.size,0);
 assert.equal(merged.withheld.get(s1.id),'shared-stop-conflict');
 assertConflict(await resolve([s1,s2],[a1,multi]));
});

test('incomplete regional row retains independently evidenced stop claims without becoming publishable',async()=>{
 const partial={...a2,members:[...a2.members,{type:'node',ref:502,role:'stop'}]};
 const first=await resolve([s1],[a1]);
 const second=await resolve([s2],[partial],[n1],[t1]);
 assert.deepEqual(states(second),{[s2.id]:'incomplete'});
 const merged=assemble([regional('a',first),regional('b',second)]);
 assert.equal(merged.anchors.size,0);
 assert.equal(merged.withheld.get(s1.id),'shared-stop-conflict');
});

test('stale or unrelated nonexplicit claims cannot suppress a current explicit anchor',()=>{
 const a=regional('a',[{stationId:s1.id}]);
 const stale=regional('b',[{stationId:s2.id,sourceVersion:2,state:'ambiguous',stopClaims:['node-501','node-502']}]);
 const separate=regional('b',[{stationId:s2.id,state:'ambiguous',stopClaims:['node-502','node-503']}]);
 for(const b of [stale,separate])assert.ok(assemble([a,b]).anchors.has(s1.id));
});

test('old schema sidecars with lost ownership or relation evidence are not eligible for assembly',()=>{
 const [entry,bytes]=regional('a',[{stationId:s1.id}]);
 for(const schema of [1,2,3,4]){
 const legacy=JSON.parse(bytes);legacy.schema=schema;
 const body=Buffer.from(JSON.stringify(legacy)+'\n');
 const descriptor={...entry,anchors:{sha256:createHash('sha256').update(body).digest('hex')}};
 const merged=assemble([[descriptor,body]]);
 assert.equal(merged.anchors.size,0);
 assert.equal(merged.rejected.length,1);
 }
});

test('invalid or missing nonexplicit claim lists fail closed',()=>{
 const [entry,bytes]=regional('b',[{stationId:s2.id,state:'ambiguous',stopClaims:['node-501']}]);
 for(const claims of [undefined,['way-501'],['node-501','node-501']]){
  const sidecar=JSON.parse(bytes);sidecar.stations[0].stopClaims=claims;
  const body=Buffer.from(JSON.stringify(sidecar)+'\n');
  const descriptor={...entry,anchors:{sha256:createHash('sha256').update(body).digest('hex')}};
  const merged=assemble([[descriptor,body]]);
  assert.equal(merged.anchors.size,0);assert.equal(merged.rejected.length,1);
 }
});

test('explicit negative train mode cannot fall through to mode-less eligibility',async()=>{
 for(const train of ['no','false','0']){
  const denied={...n1,tags:{public_transport:'stop_position',train}};
  assert.equal((await resolve([s1],[a1],[denied],[t1]))[0].state,'unverified');
 }
 assert.equal((await resolve([s1],[a1],[{...n1,tags:{public_transport:'stop_position'}}],[t1]))[0].state,'explicit');
 assert.equal((await resolve([s1],[a1],[{...n1,tags:{public_transport:'stop_position',train:'yes',bus:'no'}}],[t1]))[0].state,'explicit');
});
test('newer clipped inactive relation with no station row withdraws older proof',async()=>{
 const original={...a1,version:1};
 const newer={...original,version:2,tags:{...original.tags,disused:'yes'}};
 const build=async (stations,areas)=>buildServedTrack(stations,areas,async function*(refs){yield* [n1].filter(n=>refs.has(n.id))},async function*(refs){yield* [t1].filter(w=>w.nodes.some(id=>refs.has(id)))});
 const before=await build([s1],[original]),after=await build([],[newer]);
 assert.equal(before.results[0].state,'explicit');
 assert.equal(after.results.length,0);
 const bind=(region,value)=>{
  const m={region,sourceTimestamp:'2026-11-01T00:00:00Z',pbfSha256:digest,filteredSha256:digest,filter:digest};
  const sealed=sealRegional(m,value);
  return [{...m,anchors:{sha256:sealed.sha256}},sealed.bytes];
 };
 const a=bind('a',before),b=bind('b',after);
 for(const parts of [[a,b],[b,a]]){
  const merged=assemble(parts);
  assert.equal(merged.anchors.size,0);
  assert.equal(merged.withheld.get(s1.id),'relation-revision-conflict');
 }
 for(const change of [
  {...original,version:2,tags:{type:'route',route:'train'},members:[]},
  {...original,version:2,members:original.members.filter(m=>m.role!=='stop')},
  {...original,version:1,tags:{...original.tags,disused:'yes'}},
  {...original,version:null},
 ]){
  const clipped=await build([],[change]);
  const merged=assemble([a,bind('b',clipped)]);
  assert.equal(merged.withheld.get(s1.id),'relation-revision-conflict',JSON.stringify(change));
 }
 for(const change of [
  {...original,version:2}, // unchanged membership at a later revision
  {...original,id:999,version:2,tags:{...original.tags,disused:'yes'}},
 ]){
  const clipped=await build([],[change]);
  assert.ok(assemble([a,bind('b',clipped)]).anchors.has(s1.id));
 }
 const later=await build([s1],[{...original,version:3}]);
 assert.ok(assemble([bind('a',later),b]).anchors.has(s1.id));
});

test('invalid or missing compressed relation receipt or absent explicit area proof fails closed',()=>{
 const [entry,bytes]=regional('a',[{stationId:s1.id}]);
 for(const modify of [p=>delete p.relationRevisions,p=>p.relationRevisions='not base64',p=>delete p.stations[0].areaIds,p=>p.stations[0].areaIds=['relation-999']]){
  const p=JSON.parse(bytes);modify(p);
  const body=Buffer.from(JSON.stringify(p)+'\n');
  const merged=assemble([[{...entry,anchors:{sha256:createHash('sha256').update(body).digest('hex')}},body]]);
  assert.equal(merged.anchors.size,0);assert.equal(merged.rejected.length,1);
 }
});
test('additional active stop area outside clipped station inventory withdraws the old single-stop proof',async()=>{
 const build=async (stations,areas)=>buildServedTrack(stations,areas,async function*(refs){yield* [n1,n2].filter(n=>refs.has(n.id))},async function*(refs){yield* [t1,t2].filter(w=>w.nodes.some(id=>refs.has(id)))});
 const bind=(region,value)=>{
  const m={region,sourceTimestamp:'2026-11-01T00:00:00Z',pbfSha256:digest,filteredSha256:digest,filter:digest};
  const sealed=sealRegional(m,value);
  return [{...m,anchors:{sha256:sealed.sha256}},sealed.bytes];
 };
 const extra={...area(999,s1.id,502),version:2};
 const original=bind('a',await build([s1],[a1]));
 const hidden=bind('b',await build([],[extra]));
 assert.equal((await build([s1],[a1,extra])).results[0].state,'ambiguous');
 for(const parts of [[original,hidden],[hidden,original]]){
  const result=assemble(parts);
  assert.equal(result.anchors.size,0);
  assert.equal(result.withheld.get(s1.id),'unreconciled-stop-area');
 }
 const unrelated=bind('b',await build([],[area(998,'way-101',502)]));
 assert.ok(assemble([original,unrelated]).anchors.has(s1.id));
 const inactive=bind('c',await build([],[{...extra,version:3,tags:{...extra.tags,disused:'yes'}}]));
 assert.ok(assemble([original,hidden,inactive]).anchors.has(s1.id));
 const unknown=bind('b',await build([],[{...extra,version:null}]));
 assert.equal(assemble([original,unknown]).anchors.size,0);
 const contradictory=bind('c',await build([],[{...extra,members:extra.members.filter(m=>m.role!=='station')}]));
 assert.equal(assemble([original,hidden,contradictory]).anchors.size,0);
});

test('present incomplete or stale negative competing stop rows cannot establish exclusive ownership',async()=>{
 const build=async(stations,areas,nodes,ways)=>buildServedTrack(stations,areas,async function*(refs){yield* nodes.filter(n=>refs.has(n.id))},async function*(refs){yield* ways.filter(w=>w.nodes.some(id=>refs.has(id)))});
 const bind=(region,value)=>{
  const m={region,sourceTimestamp:'2026-11-01T00:00:00Z',pbfSha256:digest,filteredSha256:digest,filter:digest};
  const sealed=sealRegional(m,value);return [{...m,anchors:{sha256:sealed.sha256}},sealed.bytes];
 };
 const current={...n1,version:2},old={...n1,tags:{...n1.tags,train:'no'}};
 const a=bind('a',await build([s1],[a1],[current],[t1]));
 const missing=await build([s2],[a2],[],[]);
 const negative=await build([s2],[a2],[old],[t1]);
 assert.equal(missing.results[0].state,'incomplete');
 assert.equal(negative.results[0].state,'unverified');
 assert.deepEqual(missing.results[0].stopClaims,[]);
 assert.deepEqual(negative.results[0].stopClaims,[]);
 assertConflict((await build([s1,s2],[a1,a2],[current],[t1])).results);
 const outcomes=[];
 for(const evidence of [missing,negative]){
  const b=bind('b',evidence);
  for(const parts of [[a,b],[b,a]]){
   const final=assemble(parts);
   outcomes.push([final.anchors.size,final.withheld.get(s1.id)]);
  }
 }
 assert.deepEqual(outcomes,Array(4).fill([0,'unreconciled-stop-owner']));
 // A newer negative relation revision that removes the actual membership
 // can still remove the witness; a negative stop result alone cannot.
 const removed=bind('c',await build([],[{...a2,version:2,members:[a2.members[0]]}],[],[]));
 assert.ok(assemble([a,bind('b',negative),removed]).anchors.has(s1.id));
});
test('schema five rejects membership lists that are missing, untyped, duplicate or omit the explicit station',()=>{
 const [entry,bytes]=regional('a',[{stationId:s1.id}]);
 for(const members of [undefined,['101'],[s1.id,s1.id],['way-101']]){
  const p=JSON.parse(bytes);
  const rows=JSON.parse(gunzipSync(Buffer.from(p.relationRevisions,'base64')));
  rows[0][3]=members;
  p.relationRevisions=gzipSync(JSON.stringify(rows)).toString('base64');
  const body=Buffer.from(JSON.stringify(p)+'\n');
  const merged=assemble([[{...entry,anchors:{sha256:createHash('sha256').update(body).digest('hex')}},body]]);
  assert.equal(merged.anchors.size,0);assert.equal(merged.rejected.length,1);
 }
});

test('known canonical empty-role sibling clipped from relation region blocks an unproved unique owner',async()=>{
 const build=async (stations,areas,nodes=[n1,n2],ways=[t1,t2])=>buildServedTrack(stations,areas,async function*(refs){yield* nodes.filter(n=>refs.has(n.id))},async function*(refs){yield* ways.filter(w=>w.nodes.some(id=>refs.has(id)))});
 const bind=(region,value)=>{
  const m={region,sourceTimestamp:'2026-11-01T00:00:00Z',pbfSha256:digest,filteredSha256:digest,filter:digest};
  const sealed=sealRegional(m,value);
  return [{...m,anchors:{sha256:sealed.sha256}},sealed.bytes];
 };
 const shared={...a1,members:[{type:'node',ref:101,role:''},{type:'way',ref:102,role:''},a1.members[1]]};
 const first=await build([s1],[shared]),second=await build([s2],[]);
 assert.equal(first.results[0].state,'explicit');
 assert.equal(second.results.length,0);
 assertConflict((await build([s1,s2],[shared])).results);
 const a=bind('a',first),b=bind('b',second);
 for(const parts of [[a,b],[b,a]]){
  const result=assemble(parts);
  assert.equal(result.anchors.size,0);
  assert.equal(result.withheld.get(s1.id),'unreconciled-sibling-station');
 }
 // The unclassified way remains ignored if it is not a canonical station.
 const isolated=assemble([a,b],new Map([[s1.id,canonical.get(s1.id)]]));
 assert.ok(isolated.anchors.has(s1.id));
 // A canonical sibling with a different independent area is not proof
 // of its ownership inside the shared area.
 const unrelated=bind('b',await build([s2],[area(802,s2.id,502)]));
 assert.equal(assemble([a,unrelated]).withheld.get(s1.id),'unreconciled-sibling-station');
 // A stale regional sibling row cannot supply a current ownership proof.
 const staleCanonical=new Map(canonical);
 staleCanonical.set(s2.id,{...staleCanonical.get(s2.id),sourceVersion:2});

 // Distinct mode-specific stops in the same area can be proved independently.
 const subway=station(s2.id,'subway'),modal={...shared,members:[...shared.members,{type:'node',ref:502,role:'stop'}]};
 const ns=stop(502,['subway']),ts=track(702,502,'subway');
 const both=await build([s1,subway],[modal],[n1,ns],[t1,ts]);
 assert.deepEqual(states(both.results),{[s1.id]:'explicit',[s2.id]:'explicit'});
 const ma=bind('a',await build([s1],[modal],[n1,ns],[t1,ts]));
 const mb=bind('b',await build([subway],[modal],[n1,ns],[t1,ts]));
 const separate=assemble([ma,mb]);
 assert.equal(separate.anchors.get(s1.id).stopId,'node-501');
 assert.equal(separate.anchors.get(s2.id).stopId,'node-502');
 assert.equal(assemble([ma,mb],staleCanonical).withheld.get(s1.id),'unreconciled-sibling-station');
});

test('clipped canonical competitor in a separate area cannot certify unique stop ownership',async()=>{
 const build=async (stations,areas)=>buildServedTrack(stations,areas,async function*(refs){yield* [n1,n2].filter(n=>refs.has(n.id))},async function*(refs){yield* [t1,t2].filter(w=>w.nodes.some(id=>refs.has(id)))});
 const bind=(region,value)=>{
  const m={region,sourceTimestamp:'2026-11-01T00:00:00Z',pbfSha256:digest,filteredSha256:digest,filter:digest};
  const sealed=sealRegional(m,value);
  return [{...m,anchors:{sha256:sealed.sha256}},sealed.bytes];
 };
 const a=bind('a',await build([s1],[a1])), b=bind('b',await build([s2],[])), c=bind('c',await build([],[a2]));
 assertConflict((await build([s1,s2],[a1,a2])).results);
 for(const parts of [[a,b,c],[c,b,a]]) {
  const result=assemble(parts);
  assert.equal(result.anchors.size,0);
  assert.equal(result.withheld.get(s1.id),'unreconciled-stop-owner');
 }
});

test('competing stop ownership reconciles newer relation revisions while unresolved or negative adjudications withhold',async()=>{
 const build=async (stations,areas)=>buildServedTrack(stations,areas,async function*(refs){yield* [n1,n2].filter(n=>refs.has(n.id))},async function*(refs){yield* [t1,t2].filter(w=>w.nodes.some(id=>refs.has(id)))});
 const bind=(region,value)=>{
  const m={region,sourceTimestamp:'2026-11-01T00:00:00Z',pbfSha256:digest,filteredSha256:digest,filter:digest};
  const sealed=sealRegional(m,value);
  return [{...m,anchors:{sha256:sealed.sha256}},sealed.bytes];
 };
 const a=bind('a',await build([s1],[a1]));
 const b=bind('b',await build([s2],[]));
 const hidden=bind('c',await build([],[a2]));
 assert.equal(assemble([a,b,hidden]).withheld.get(s1.id),'unreconciled-stop-owner');
 for(const change of [
  {...a2,version:2,tags:{...a2.tags,disused:'yes'}},
  {...area(802,s2.id,502),version:2},
  {...a2,version:2,members:a2.members.filter(m=>m.role!=='station')},
 ]){
  const newest=bind('d',await build([],[change]));
  assert.ok(assemble([a,b,hidden,newest]).anchors.has(s1.id));
 }
 for(const change of [
  {...a2,version:null},
  {...area(802,s2.id,502),version:1},
 ]){
  const uncertain=bind('d',await build([],[change]));
  assert.equal(assemble([a,b,hidden,uncertain]).withheld.get(s1.id),'unreconciled-stop-owner');
 }
 const incompatible=bind('b',await build([station(s2.id,'subway')],[a2]));
 assert.equal(JSON.parse(incompatible[1]).stations[0].state,'unverified');
 // Even a mode-negative row lacks current assembled stop/track proof.
 assert.equal(assemble([a,incompatible,hidden]).withheld.get(s1.id),'unreconciled-stop-owner');
 const missing=await buildServedTrack([s2],[a2],async function*(){},async function*(){});
 assert.equal(missing.results[0].state,'incomplete');
 assert.equal(assemble([a,bind('b',missing),hidden]).withheld.get(s1.id),'unreconciled-stop-owner');
 const stale=bind('b',await build([station(s2.id,'subway')],[a2]));
 const newerCanonical=new Map(canonical);newerCanonical.set(s2.id,{...canonical.get(s2.id),sourceVersion:2});
 assert.equal(assemble([a,stale,hidden],newerCanonical).withheld.get(s1.id),'unreconciled-stop-owner');
 const differentTyped=bind('c',await build([],[area(802,'relation-102',501)]));
 assert.ok(assemble([a,b,differentTyped]).anchors.has(s1.id));
});

test('schema five typed stop membership cannot omit or misrepresent an explicit stop',()=>{
 const [entry,bytes]=regional('a',[{stationId:s1.id}]);
 for(const stops of [undefined,[],['501'],['way-501'],['node-501','node-501'],['node-502']]){
  const p=JSON.parse(bytes),rows=JSON.parse(gunzipSync(Buffer.from(p.relationRevisions,'base64')));
  rows[0][4]=stops;p.relationRevisions=gzipSync(JSON.stringify(rows)).toString('base64');
  const body=Buffer.from(JSON.stringify(p)+'\n');
  const result=assemble([[{...entry,anchors:{sha256:createHash('sha256').update(body).digest('hex')}},body]]);
  assert.equal(result.rejected.length,1);assert.equal(result.anchors.size,0);
 }
});

test('overlapping newer stop revision invalidates an explicit regional exclusion at final verification',async()=>{
 const {requireFinalTrackMembership}=await import('../scripts/station-anchors/assembled-stop-ways.mjs');
 const build=async(stations,areas,nodes,ways)=>buildServedTrack(stations,areas,async function*(refs){yield* nodes.filter(n=>refs.has(n.id))},async function*(refs){yield* ways.filter(w=>w.nodes.some(id=>refs.has(id)))});
 const bind=(region,value)=>{
  const m={region,sourceTimestamp:'2026-11-01T00:00:00Z',pbfSha256:digest,filteredSha256:digest,filter:digest};
  const sealed=sealRegional(m,value);return [{...m,anchors:{sha256:sealed.sha256}},sealed.bytes];
 };
 const multi={...a1,members:[...a1.members,{type:'node',ref:502,role:'stop'}]};
 const old={...n2,tags:{...n2.tags,train:'no'}},current={...n2,version:2};
 const a=bind('a',await build([s1],[multi],[n1,old],[t1,t2]));
 const b=bind('b',await build([],[multi],[n1,current],[t1,t2]));
 assert.equal((await build([s1],[multi],[n1,current],[t1,t2])).results[0].state,'ambiguous');
 for(const parts of [[a,b],[b,a]]){
  const merged=assemble(parts);assert.equal(merged.anchors.size,1);
  const verify=other=>requireFinalTrackMembership(merged,'fixture',{
   stationModes:new Map([[s1.id,'train']]),
   readGraph:async(file,stops,ways)=>({
    stops:new Map([[n1.id,n1],[other.id,other]].filter(([id])=>stops.has('node-'+id)).map(([id,node])=>['node-'+id,node])),
    ways:new Map([['way-701',{kind:'rail',nodes:new Set(['node-501'])}]]),
   })
  });
  assert.equal((await verify(old)).anchors.size,1);
  assert.equal((await verify(current)).withheld.get(s1.id),'excluded-stop-not-proved-in-final-assembly');
 }
});
