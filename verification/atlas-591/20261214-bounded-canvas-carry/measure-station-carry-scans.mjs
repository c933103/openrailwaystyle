import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {osmObject} from '../styles/map-model.mjs';
const factory=async path=>vm.runInNewContext(await readFile(path,'utf8')+'\ncreateStationInFlightCarry',{osmObject});
const [earlier,bounded]=await Promise.all(process.argv.slice(2).map(factory));
const densePoints=3072,repeat=120,replicates=11;
const rev={},low={z:2,x:0,y:0,worldX:0},left={z:3,x:0,y:0,worldX:0},right={z:3,x:1,y:0,worldX:1};
const plan=t=>({revision:rev,tiles:[{canonical:t,copies:[t]}]});
function run(create){
 const counts={reads:0,pathLookups:0},stats={};
 const points=Array.from({length:densePoints},(_,i)=>{
   const paths=[[{x:i===0?.25:.75,y:.2}]];
   return {type:1,extent:1,properties:{id:'node-'+(i+100),name:'Synthetic'},get paths(){counts.pathLookups++;return paths;}};
 });
 const vector={layer(){counts.reads++;return points;}};
 const step=create({counters:stats});
 const ready={plan:plan(low),tiles:[{tile:low,vector}],coverage:'ready'};
 const choose=t=>({plan:plan(t),tiles:[],coverage:'loading',errors:[]});
 const start=performance.now();
 for(let i=0;i<repeat;i++)step(ready);
 const resident=step(choose(left));
 assert.equal(resident[0].vector.layer('standard_railway_text_stations').length,1);
 for(let i=0;i<repeat;i++)step(choose(left));
 assert.equal(step(choose(right))[0].vector.layer('standard_railway_text_stations').length,densePoints-1);
 assert.equal(step(choose(left))[0].vector.layer('standard_railway_text_stations').length,1);
 return {ms:performance.now()-start,...counts,stats};
}
run(earlier);run(bounded);const a=[],b=[];
for(let i=0;i<replicates;i++){
 if(i%2){b.push(run(bounded));a.push(run(earlier));}
 else {a.push(run(earlier));b.push(run(bounded));}
}
const med=xs=>xs.toSorted((a,b)=>a-b)[Math.floor(xs.length/2)];
const summary=arr=>({medianMs:med(arr.map(x=>x.ms)),reads:med(arr.map(x=>x.reads)),
 pathLookups:med(arr.map(x=>x.pathLookups)),stats:arr[0].stats,rangeMs:[Math.min(...arr.map(x=>x.ms)),Math.max(...arr.map(x=>x.ms))]});
assert.ok(b[0].reads<a[0].reads);assert.ok(b[0].pathLookups<a[0].pathLookups);
console.log(JSON.stringify({scope:'Isolated synthetic index work. Not browser paint latency.',densePoints,repeat,replicates,earlier:summary(a),bounded:summary(b)},null,2));
