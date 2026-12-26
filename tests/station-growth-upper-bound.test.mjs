import test from 'node:test';import assert from 'node:assert/strict';
import {nextStationGrowth,viewportStationGrowth,GROWTH_MAX} from '../styles/map-model.mjs';
const frame=(value,target,elapsed=16)=>nextStationGrowth(value,target,elapsed);
test('actual scalar never overshoots current density bound even for sudden source arrival, zoom or coverage loss',()=>{
 for(const elapsed of [0,1,16,50,10000,-1])for(const floor of [1,1.02,1.3,1.79])assert.equal(frame(GROWTH_MAX,floor,elapsed),floor);
});
test('buffered pan and reverse retain a continuous shared upper bound while upward growth eases',()=>{
 let previous=GROWTH_MAX;
 const pts=x=>[{id:'node/1',x:200,y:100},{id:'node/3',x,y:100},{id:'node/4',x:x-6,y:100}];
 const targets=[...Array.from({length:57},(_,i)=>i-50),...Array.from({length:57},(_,i)=>6-i)].map(x=>viewportStationGrowth(pts(x),400,250));
 let maxDrop=0;
 for(const target of targets){const next=frame(previous,target);assert.ok(next>=1&&next<=target+1e-12);maxDrop=Math.max(maxDrop,previous-next);previous=next;}
 assert.ok(maxDrop<.035, maxDrop);
 for(let i=0;i<30;i++)previous=frame(previous,GROWTH_MAX);
 assert.equal(previous,GROWTH_MAX);
});
test('a one-frame missing or over-budget view clamps to line width and never inherits an optimistic prior value',()=>{
 const target=viewportStationGrowth([{id:'node/1',x:200,y:100}],400,250,{complete:false});
 assert.equal(frame(1.8,target),1);
 const resume=frame(1,1.8);assert.ok(resume>1&&resume<1.8);
 assert.equal(frame(resume,1),1);
});
