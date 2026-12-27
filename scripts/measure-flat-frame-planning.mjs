import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {flatCamera} from '../styles/flat-camera.mjs';
import {createFlatFramePlanner,planFlatSourceTiles as oldPlan} from '../styles/flat-source-plan.mjs';
const scenarios=[
 ['desktop detailed',{center:[139.78,35.67],zoom:14.49,width:1920,height:1080,bearing:0},2,512],
 ['phone detailed',{center:[139.78,35.67],zoom:14.51,width:450,height:800,bearing:0},1,512],
 ['desktop antimeridian rotated',{center:[179.8,0],zoom:6.49,width:1920,height:1080,bearing:38},2,100]
];
const sources=[
 ...Array.from({length:12},(_,i)=>({type:'vector',maxzoom:16,bounds:i%4===1?[100,-50,179.99,60]:i%4===2?[-180,-45,-164,52]:undefined})),
 {type:'vector',minzoom:14,maxzoom:14},
 ...Array.from({length:4},()=>({type:'raster',tileSize:256,maxzoom:17})),
 ...Array.from({length:4},()=>({type:'raster-dem',maxzoom:15})),
];
const results=[];
for(const [name,args,detail,limit] of scenarios){
 const camera=flatCamera(args);
 let projectCalls=0,created=0;
 const c={...camera,visibleTiles(z,limit){projectCalls++;const tiles=camera.visibleTiles(z,limit);created+=tiles.length;return tiles;}};
 let captures=[];
 for(const [variant,plan] of [
  ['old',()=>sources.map(source=>oldPlan(c,source,limit,detail))],
  ['candidate',()=>sources.map(createFlatFramePlanner(c,limit,detail))]
 ]){
  projectCalls=created=0;const result=plan();
  captures.push({variant,projectCalls,created,canonicalCount:result.reduce((a,b)=>a+b.length,0),hash:createHash('sha256').update(JSON.stringify(result)).digest('hex')});
 }
 assert.equal(captures[0].hash,captures[1].hash);
 results.push({name,sources:sources.length,detail,limit,captures});
}
console.log(JSON.stringify({runtime:process.version,scope:'synthetic matched per-frame planner only; both plans byte-identical, no timers, rendering, network or real data',results},null,2));
