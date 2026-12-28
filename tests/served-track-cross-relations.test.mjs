import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {buildServedTrack} from '../scripts/station-anchors/served-track.mjs';

const station=(id,mode='train')=>({id,station:mode,lat:47.908,lon:106.8,osm_version:1});
const stop=(id,modes=['train'])=>({type:'node',id,version:1,lat:47.908,lon:106.8001,tags:{public_transport:'stop_position',...Object.fromEntries(modes.map(mode=>[mode,'yes']))}});
const track=(id,ref,railway='rail')=>({type:'way',id,version:1,tags:{railway},nodes:[901,ref,902]});
const area=(id,stationId,ref,extra={})=>{const [type,num]=stationId.split('-');return {type:'relation',id,tags:{public_transport:'stop_area',...extra},members:[{type,ref:Number(num),role:'station'},{type:'node',ref,role:'stop'}]}};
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
 const results=claims.map(({stationId,stopId='node-501',state='explicit',stopClaims})=>({stationId,sourceCoordinates:canonical.get(stationId).sourceCoordinates,state,
   ...(state==='explicit'?{stopId,coordinates:[106.8001,47.908],railWayIds:['way-701']}:{stopClaims:stopClaims??[]})}));
 const sealed=sealRegional(m,{inventory,results});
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
test('stale regional competing station revision is not a current canonical ownership claim',()=>{
 const a=regional('a',[{stationId:s1.id}]),b=regional('b',[{stationId:s2.id}]);
 const c=new Map(canonical);c.set(s2.id,{...c.get(s2.id),sourceVersion:2});
 const merged=assemble([a,b],c);assert.equal(merged.anchors.size,1);assert.ok(merged.anchors.has(s1.id));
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

test('schema-1 sidecars with lost ownership evidence are not eligible for assembly',()=>{
 const [entry,bytes]=regional('a',[{stationId:s1.id}]);
 const legacy=JSON.parse(bytes);legacy.schema=1;
 const body=Buffer.from(JSON.stringify(legacy)+'\n');
 const descriptor={...entry,anchors:{sha256:createHash('sha256').update(body).digest('hex')}};
 const merged=assemble([[descriptor,body]]);
 assert.equal(merged.anchors.size,0);
 assert.equal(merged.rejected.length,1);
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
