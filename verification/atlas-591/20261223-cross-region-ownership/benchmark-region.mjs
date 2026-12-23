import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
const impl=resolve(process.argv[2]);
const N=193416, A=16000;
const {buildServedTrack}=await import(pathToFileURL(impl+'/scripts/station-anchors/served-track.mjs'));
const stations=Array.from({length:N},(_,i)=>({id:'node-'+(i+1),station:'train',lat:47.9,lon:106.8,osm_version:1}));
const stops=Array.from({length:A},(_,i)=>({type:'node',id:N+i+1,version:1,lat:47.9,lon:106.8001,tags:{public_transport:'stop_position',train:'yes'}}));
const tracks=stops.map((s,i)=>({type:'way',id:i+1,version:1,tags:{railway:'rail'},nodes:[N*2+i+1,s.id,N*3+i+1]}));
const areas=stops.map((s,i)=>({type:'relation',id:i+1,tags:{public_transport:'stop_area'},members:[{type:'node',ref:i+1,role:'station'},{type:'node',ref:s.id,role:'stop'}]}));
// 10% repeat same typed claim; 10% model cross-relation conflict.
for(let i=0;i<A/10;i++){
 areas.push({...areas[i],id:A+i+1});
 areas.push({...areas[A/10+i],id:A*2+i+1,members:[{type:'node',ref:A+i+1,role:'station'},areas[A/10+i].members[1]]});
}
const results=[];
for(let i=0;i<4;i++){
 global.gc?.();
 const start=performance.now(),before=process.memoryUsage().heapUsed;
 const r=await buildServedTrack(stations,areas,async function*(refs){yield* stops.filter(s=>refs.has(s.id))},async function*(refs){yield* tracks.filter(w=>w.nodes.some(n=>refs.has(n)))});
 const elapsed=performance.now()-start,after=process.memoryUsage().heapUsed;
 const states=r.results.reduce((o,x)=>(o[x.state]=(o[x.state]??0)+1,o),{});
 assert.equal(r.inventoryCount,N);assert.equal(r.retainedStopRefs,A);assert.equal(r.results.length,A+A/10);
 results.push({elapsedMs:+elapsed.toFixed(2),heapDeltaMiB:+((after-before)/1048576).toFixed(2),states});
}
console.log(JSON.stringify({node:process.version,synthetic:true,stationCount:N,areas:areas.length,stopCount:A,results},null,2));
