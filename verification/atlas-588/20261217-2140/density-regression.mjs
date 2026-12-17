import assert from 'node:assert/strict';
import {createFlatVectorLayerCache} from './flat-vector.mjs';
globalThis.admissionPlan=true;
globalThis.wholeThreshold=8192;
globalThis.coldSlack=true;
globalThis.keepMeta=0;
globalThis.residentFirst='bounded';
globalThis.fastAdmission=process.argv[2]==='cached';
globalThis.directDensity=process.argv[2]==='direct';
const kind=i=>({dense:i===0?'railway':'stations',sparse:i===0?'stations':'railway'});
for(let i=0;i<2;i++)for(const reverse of [false,true]){
  const types=kind(i);
  const points = (n,k)=>Array.from({length:n},(_,id)=>({id,properties:{},paths:[Array.from({length:k},(_,x)=>({x,y:id}))]}));
  const rows = [
    {id:'dense',key:types.dense,data:points(12,1),slot:new Map()},   // 37 units, 12/37
    {id:'sparse',key:types.sparse,data:points(9,4),slot:new Map()}, // 55 units, 9/55
  ];
  if(reverse)rows.reverse();
  const cache=createFlatVectorLayerCache(75), frames=[];
  for(let clock=0;clock<5;clock++){
    const token=Symbol(), decoded=[];
    cache.prepare(rows.map(row=>row.slot));
    for(const row of rows){
      const got=cache.read(row.slot,row.key,()=>{decoded.push(row.id);return row.data},token,row.key,row.id);
      assert.deepEqual(got,row.data);
    }
    frames.push(decoded);
  }
  assert.deepEqual(frames.slice(-2),[['sparse'],['sparse']],JSON.stringify({reverse,types,frames}));
}
console.log(JSON.stringify({policy:process.argv[2],pressureCases:4,verifiedFrames:20}));
