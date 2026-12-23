import assert from 'node:assert/strict';import {stationGrowthMotionSample} from './site/station-world.mjs';
let shift=0,scale=1,bad=false,projection='mercator',width=960;
const map={getCanvas:()=>({clientWidth:width,clientHeight:640}),getProjection:()=>({type:projection}),
 unproject:([x,y])=>({lng:(x-shift)/scale,lat:y/scale}),project:([x,y])=>bad?{x:NaN,y}:({x:x*scale+shift,y:y*scale})};
let a=stationGrowthMotionSample(map,null);assert(a.measure&&a.sample.refs.length===5);
shift=8;assert(!stationGrowthMotionSample(map,a.sample).measure);shift=16;assert(stationGrowthMotionSample(map,a.sample).measure);
shift=0;assert(stationGrowthMotionSample(map,a.sample,true).measure);scale=1.02;assert(stationGrowthMotionSample(map,a.sample).measure);scale=1;
projection='globe';assert(stationGrowthMotionSample(map,a.sample).measure);projection='mercator';width=920;assert(stationGrowthMotionSample(map,a.sample).measure);width=960;
bad=true;let b=stationGrowthMotionSample(map,a.sample);assert(b.measure&&b.sample.refs.length===0);
bad=false;assert(stationGrowthMotionSample(map,b.sample).measure);
console.log('PASS 9 spatial, forced, invalid projection, zoom and resize controls');
