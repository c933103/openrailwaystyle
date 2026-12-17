import assert from 'node:assert/strict';
import {createFlatVectorLayerCache} from './live-flat-vector.mjs';
for (const [seq,want] of [['ABBB','ABB'],['ABAB','ABB'],['ABAAA','AB']]) {
  const l=new Map, cache=createFlatVectorLayerCache(20);
  const misses=[];
  for(const [i,id] of [...seq].entries()) cache.read(l,id,()=>{
    misses.push(id); return [{paths:[Array.from({length:9},()=>({x:1,y:1}))],properties:{}}];
  },i);
  assert.equal(misses.join(''),want);
  console.log(seq,misses.join(''),[...l.keys()].join(''));
}
