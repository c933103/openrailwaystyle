import assert from 'node:assert/strict';
import {test} from 'node:test';
import {requireFinalTrackMembership} from '../scripts/station-anchors/assembled-stop-ways.mjs';

const station='node-44', stop='node-55', served='way-66', parallel='way-67';
function fixture({stopVersion=2, wayVersion=12, members=[stop], way=served, omit=false}={}) {
 const proof={stationId:station,sourceVersion:3,stopId:stop,stopVersion:2,
  coordinates:[5,5.0001],railWayIds:[served],wayVersions:{[served]:12}};
 const result={anchors:new Map([[station,proof]]),withheld:new Map()};
 const readGraph=async()=>({
   stops:new Map([[stop,{version:stopVersion,lon:5,lat:5.0001}]]),
   ways:new Map([[way,new Set(members)]]),
   wayVersions:new Map(omit?[]:[[way,wayVersion]]),
 });
 return requireFinalTrackMembership(result,'synthetic.osm.pbf',{readGraph});
}
test('keeps a stop when the exact version of the proved serving rail contains it',async()=>{
 assert.deepEqual((await fixture()).anchors.get(station)?.railWayIds,[served]);
});
for(const [name,options] of Object.entries({
 'new revision of same rail with the same stop and coordinate':{wayVersion:13},
 'old revision of same rail with the same stop and coordinate':{wayVersion:11},
 'unknown rail revision':{omit:true},
 'stop revision changes but coordinate does not':{stopVersion:3},
 'served rail absent even when a parallel line contains the stop':{way:parallel},
 'same rail revision without the shared vertex':{members:['node-56']},
})){
 test('withholds a visual anchor: '+name,async()=>{
  const r=await fixture(options);
  assert.equal(r.anchors.has(station),false);
  assert.equal(r.withheld.get(station),'relationship-track-not-in-final-assembly');
 });
}
