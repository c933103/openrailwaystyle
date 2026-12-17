import assert from 'node:assert/strict';
import {createFlatVectorLayerCache} from './flat-vector.mjs';
const line = Array.from({length:4}, (_, id) => ({
  id, type:2, extent:4096, properties:{}, paths:[Array.from({length:11},(_,i)=>[i,id])]
}));
const points = Array.from({length:17}, (_, id) => ({
  id, type:1, extent:4096, properties:{}, paths:[[[id,0]]]
}));
const noise = [{id:99,type:2,extent:4096,properties:{},paths:[Array.from({length:40},(_,i)=>[i,0])]}];
function run(residentFirst, churn=false, reverse=false) {
  Object.assign(globalThis,{admissionPlan:true,coldSlack:true,keepMeta:0,wholeThreshold:8192,residentFirst});
  const cache=createFlatVectorLayerCache(106);
  const a=new Map(),b=new Map(),c=new Map(), observations=[];
  const unrelated = Array.from({length:9},()=>new Map());
  for(let i=0;i<9;i++){
    const frame=Symbol();
    const active=i===0?[[a,line,'a'],[b,line,'b']]:
      i>=7?[[c,points,'c']]:[[a,line,'a'],[b,line,'b'],[c,points,'c']];
    if(churn && i>=1 && i<7) {
      if(i>=2) active.push([unrelated[i-1],noise,'prior-noise']);
      active.push([unrelated[i],noise,'new-noise']);
    }
    if(reverse) active.reverse();
    cache.prepare(active.map(([layer])=>layer));
    let decodedOld=0,decodedNew=0;
    if(i===7){cache.clear(a);cache.clear(b);}
    for(const [layer,features,name] of active){
      const got=cache.read(layer,name,()=>{
        if(name==='c')decodedNew+=features.length;
        else if(name==='a'||name==='b') decodedOld+=features.length;
        return structuredClone(features);
      },frame,name,name);
      assert.deepEqual(got,features);
    }
    observations.push([decodedOld,decodedNew]);
  }
  return observations;
}
const prior=run("");
const resident=run("always");
assert.deepEqual(prior,[[8,0],[0,17],[4,17],[4,0],[4,0],[4,0],[4,0],[0,0],[0,0]]);
assert.deepEqual(resident,[[8,0],[0,17],[0,17],[0,17],[0,17],[0,17],[0,17],[0,17],[0,0]]);
const bounded=run("bounded");
const churnTransition=run("transition",true);
const churnBounded=run("bounded",true);
const churnReverse=run("bounded",true,true);
assert.equal(bounded[4][1],0);
assert.equal(churnBounded[4][1],0);
assert.equal(churnReverse[4][1],0);
assert(churnTransition.slice(1,7).every(frame=>frame[1]===17));
console.log(JSON.stringify({prior,resident,bounded,churnTransition,churnBounded,churnReverse}));
