import test from 'node:test';
import assert from 'node:assert/strict';
import {addResult,buildTiles,commitStage,geometrySummary,toTable,writeTable} from '../scripts/service-routes.mjs';
const member=(type,ref,role='')=>({type,ref,role});
const rel=(id,members)=>({type:'relation',id,tags:{type:'route',route:'tram',ref:String(id),name:'Line '+id,network:'Test'},members});
const way=(id)=>({type:'way',id,nodes:[id*2,id*2+1],tags:{railway:'tram'},geometry:[{lat:35.68,lon:139.70+id/10000},{lat:35.69,lon:139.71+id/10000}]});
const table=elements=>{const t={routes:new Map(),ways:new Map()};addResult(t,toTable({elements}),'A');commitStage(t,'A');return t};
const classify=t=>new Map(geometrySummary(t).noDrawableClassification.records.map(x=>[x.relation,x]));
test('nested-only relation distinguishes represented children from missing direct rail, without creating geometry or service multiplicity',()=>{
 const base=table([rel(2,[member('way',101)]),rel(3,[member('way',102)]),way(101),way(102)]);
 const t=table([rel(1,[member('relation',2,'forward'),member('relation',3,'backward')]),rel(2,[member('way',101)]),rel(3,[member('way',102)]),way(101),way(102)]);
 const before=writeTable(t);const c=classify(t).get(1);assert.equal(c.status,'represented_by_children');assert.deepEqual(c.drawableChildren,[2,3]);assert.deepEqual(c.provenanceUnknown,[1,2,3]);assert.equal(writeTable(t),before);
 assert.deepEqual(buildTiles(t),buildTiles(base),'parent does not add duplicate route geometry or frequency');
 assert.deepEqual(geometrySummary(t).routeRelationsWithoutGeometry,[1],'old no-direct-geometry counter is preserved');
});
test('nested-only controls missing, inactive/conflicted, stop roles, incomplete and direct way declaration',()=>{
 const t=table([rel(1,[member('relation',2),member('relation',99)]),rel(2,[member('way',101)]),rel(3,[member('node',500,'stop'),member('way',700,'platform')]),rel(4,[member('way',900)]),rel(5,[member('relation',3)]),rel(6,[member('relation',2,'platform')]),rel(7,[member('relation',8)]),rel(8,[member('relation',7)]),rel(9,[member('relation',1)]),rel(10,undefined),way(101)]);
 const c=classify(t);assert.equal(c.get(1).status,'nested_unresolved');assert.deepEqual(c.get(1).missingChildren,[99]);assert.deepEqual(c.get(1).drawableChildren,[2]);assert.equal(c.get(3).status,'no_track_members');assert.equal(c.get(4).status,'direct_track_undrawn');assert.equal(c.get(5).status,'nested_unresolved');assert.deepEqual(c.get(5).undrawableChildren,[3]);assert.equal(c.get(6).status,'no_track_members');assert.equal(c.get(7).status,'nested_unresolved');assert.ok(c.get(7).cycle);assert.equal(c.get(8).status,'nested_unresolved');assert.ok(c.get(8).cycle);assert.equal(c.get(9).status,'nested_unresolved');assert.deepEqual(c.get(9).missingChildren,[99]);assert.equal(c.get(10).status,'declaration_unavailable');
});
test('transitive shared child is counted once; deep cyclic chain terminates without treating partial geometry as complete',()=>{
 const els=[rel(1,[member('relation',2),member('relation',3)]),rel(2,[member('relation',4)]),rel(3,[member('relation',4)]),rel(4,[member('way',101)]),way(101)];
 const t=table(els),c=classify(t);assert.equal(c.get(1).status,'represented_by_children');assert.deepEqual(c.get(1).drawableChildren,[4]);assert.deepEqual(c.get(1).nestedChildren,[2,3,4]);
 const partial=table([rel(5,[member('relation',6)]),rel(6,[member('way',101),member('way',901)]),way(101)]);assert.equal(classify(partial).get(5).status,'nested_unresolved');assert.deepEqual(classify(partial).get(5).coverageGapChildren,[6]);
});
test('bounded pathological graph cannot claim full representation and ordinary child still works',()=>{
 // One root with >4096 edges and a real drawable child. No false success
 // when the diagnostic traversal has not inspected every declared member.
 const members=[member('relation',2),...Array.from({length:4100},(_,i)=>member('relation',10000+i))];
 const t=table([rel(1,members),rel(2,[member('way',101)]),way(101)]);
 const row=classify(t).get(1);assert.equal(row.status,'nested_unresolved');assert.equal(row.truncated,true);assert.ok(row.missingChildren.length<4100);assert.deepEqual(row.drawableChildren,[2]);
});
test('inactive child and contradictory same-snapshot declarations cannot qualify a grouping',()=>{
 const dormant=rel(13,[member('way',101)]);dormant.tags.name='';dormant.tags.ref='';
 const t=table([rel(12,[member('relation',13)]),dormant,way(101)]);
 assert.equal(classify(t).get(12).status,'nested_unresolved');assert.deepEqual(classify(t).get(12).coverageGapChildren,[13]);
 const p=rel(20,[member('relation',21)]),a=rel(21,[member('way',101)]),b=rel(21,[member('way',102)]);
 const versioned=e=>({...e,version:1,timestamp:'2026-12-15T00:00:00Z'});
 const c={routes:new Map(),ways:new Map()};
 for(const elements of [[p,a,way(101),way(102)],[p,b,way(101),way(102)]])addResult(c,toTable({osm3s:{timestamp_osm_base:'2026-12-16T00:00:00Z'},elements:elements.map(versioned)}),'A');
 commitStage(c,'A');
 assert.deepEqual(geometrySummary(c).relations.relationsWithConflicts,[21]);assert.equal(classify(c).get(20).status,'nested_unresolved');assert.deepEqual(classify(c).get(20).coverageGapChildren,[21]);
});
