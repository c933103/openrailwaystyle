import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {indexParentRows,encodeChildTile} from '../styles/station-virtual-tiles.mjs';
let state=24025;const rnd=()=>((state=(state*1664525+1013904223)>>>0)/2**32);
const rows=Array.from({length:20000},(_,i)=>({id:i+1,point:[50+rnd()*1.025-.0125,40+rnd()*1.025-.0125],tags:{id:'node-'+(i+1),name:'Synthetic station '+i,feature:'station',state:'present'}}));
const coords=Array.from({length:120},(_,i)=>[11,50*16+(i%16),40*16+Math.floor(i/16)]);
const a=performance.now(),index=indexParentRows(rows,7),indexMs=performance.now()-a;
const run=(indexed)=>{const times=[];let bytes=0,candidates=0;for(const [z,x,y] of coords){
 const t=performance.now(),subset=indexed?index.forTile(z,x,y):rows;
 const data=encodeChildTile(subset,z,x,y,7);times.push(performance.now()-t);bytes+=data.byteLength;candidates+=subset.length;
 }times.sort((a,b)=>a-b);return {bytes,candidates,totalMs:times.reduce((a,b)=>a+b,0),medianMs:times[59],p95Ms:times[113],maxMs:times.at(-1)}};
const result={rows:rows.length,children:coords.length,indexMs,cycles:[]};
for(const order of [[false,true],[true,false],[false,true]]){
 const values={};for(const indexed of order)values[indexed?'indexed':'scan']=run(indexed);
 assert.equal(values.indexed.bytes,values.scan.bytes);result.cycles.push(values);
}
console.log(JSON.stringify(result,null,2));
