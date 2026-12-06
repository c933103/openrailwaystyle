import {test} from 'node:test';
import assert from 'node:assert/strict';
import {regionCoverage} from '../scripts/station-anchors/coverage.mjs';
const ring=(w,s,e,n)=>[[w,s],[e,s],[e,n],[w,n],[w,s]];
const boundary=(w,s,e,n)=>[[ring(w,s,e,n)]];
const old=boundary(0,0,4,4), overlap=boundary(3,0,6,4), other=boundary(7,0,10,4);
const fixture=()=>{
 const plan={valid:true,sourceDate:'2026-12-06',regions:[{id:'a',polygon:old},{id:'gap/one',polygon:overlap},{id:'b',polygon:other}]};
 return [{schema:1,planSourceDate:plan.sourceDate,regions:{a:{},b:{}},polygons:{a:old,b:other},missing:['gap/one']},plan];
};
test('a missing gap is relevant only if it could serve the station or stop',()=>{
 const check=regionCoverage(...fixture());
 assert.deepEqual(check([[1,1],[1.5,1]]),['a']);
 assert.deepEqual(check([[2,1],[3,1]]),['a','gap/one']);
 assert.deepEqual(check([[8,2]]),['b']);
});
test('holes exclude interior only; shared boundaries and islands remain relevant',()=>{
 const [i,p]=fixture();
 i.polygons.a=p.regions[0].polygon=[[ring(0,0,4,4),ring(1,1,2,2)],[ring(11,11,12,12)]];
 const check=regionCoverage(i,p);
 assert.deepEqual(check([[1.5,1.5]]),[]);
 assert.deepEqual(check([[1,1], [11.5,11.5]]),['a']);
 assert.deepEqual(check([[11.5,11.5]]),['a']);
});
test('stored geometry and prospective plan are separate; unknown geometry is relevant',()=>{
 const [i,p]=fixture();
 p.regions[0].polygon=boundary(1,1,3,3);
 assert.deepEqual(regionCoverage(i,p)([[.5,.5]]),['a']);
 const [j,q]=fixture();
 j.polygons.b=undefined;
 assert.deepEqual(regionCoverage(j,q)([[2,2]]),['a','b']);
});
test('the ±180 cut is shared; malformed or unmatched plan never certifies exclusion',()=>{
 const [i,p]=fixture();
 i.polygons.a=p.regions[0].polygon=boundary(-180,0,-179,1);
 assert.deepEqual(regionCoverage(i,p)([[180,.5]]),['a']);
 assert.equal(regionCoverage(i,{...p,sourceDate:'2026-12-05'}),null);
 assert.equal(regionCoverage({...i,missing:[]},p),null);
});
