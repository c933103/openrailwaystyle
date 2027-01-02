import {test} from 'node:test';
import assert from 'node:assert/strict';
import {regionCoverage} from '../scripts/station-anchors/coverage.mjs';
import {planWithGaps} from '../scripts/extract-release.mjs';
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

test('full-width Antarctic rectangle covers its latitude band, not Mongolia',()=>{
 const [i,p]=fixture();
 const band=boundary(-180,-90,180,-60);
 i.polygons.b=p.regions[2].polygon=band;
 const check=regionCoverage(i,p);
 assert.deepEqual(check([[106.89,47.92]]),[]);
 for(const point of [[0,-75],[180,-60],[-180,-75],[0,-90],[0,-60]])
   assert.deepEqual(check([point]),['b']);
 assert.deepEqual(check([[106.89,47.92],[0,-60]]),['b']);
 assert.deepEqual(check([[0,-59.99]]),[]);
 i.polygons.b=undefined;
 assert.deepEqual(regionCoverage(i,p)([[106.89,47.92]]),['b']);
});
test('uncut dateline rings and nonrectangular full-width polygons remain uncertain',()=>{
 for(const shape of [boundary(-179,-45,179,-40),
   [[[[-180,-90],[180,-90],[180,-60],[-180,-59],[-180,-90]]]],
   [[ring(-180,-90,180,-60),ring(0,-80,1,-79)]]]){
  const [i,p]=fixture();
  i.polygons.b=p.regions[2].polygon=shape;
  assert.deepEqual(regionCoverage(i,p)([[106.89,47.92]]),['b']);
 }
});

test('an interim regional plan retains missing gap IDs and stored gap boundaries',()=>{
 const polygon=boundary(0,0,4,4);
 const prior={regions:{'gap/retained':{},other:{}},missing:['gap/missing','gap/retained','other2'],polygons:{'gap/retained':polygon}};
 const plan=planWithGaps({regions:[]},null,prior);
 assert.deepEqual(plan.regions,[
   {id:'gap/retained',kind:'gap',polygon},
   {id:'gap/missing',kind:'gap',polygon:null}
 ]);
});
