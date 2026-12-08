import assert from 'node:assert/strict';
import test from 'node:test';
import {selectDecodedAnchor} from './decoded-anchor-proof.mjs';
import {fixture,key} from './fixture.mjs';
const stale='a'.repeat(64);
const matrix=[
 ['protected z12',{},null,true], ['native z16',{z:16,protect:false},null,true],
 ['positive elsewhere',{shiftTiles:-1100},null,true], ['same simplifier failure elsewhere',{shiftTiles:-1100,protect:false}],
 ['simplified z12',{protect:false}], ['adjacent main only',{railMode:'parallel-only'}],
 ['wrong source layer',{layer:'other'}],
 ['stale rail assembly',{railTags:{atlas_assembly:stale}}],
 ['different way revision',{railTags:{atlas_way_version:13}}],
 ['unversioned remote rail',{railTags:{atlas_way_version:0,atlas_stop_id:''}}],
 ['same-position wrong stop',{railTags:{atlas_stop_id:'node-79999991'}}],
 ['different stop revision',{railTags:{atlas_stop_version:5}}],
 ['station revision',{stationTags:{atlas_station_version:4}}],
 ['stale station snapshot',{stationTags:{atlas_snapshot:stale}}],
 ['unverified station assembly',{stationTags:{atlas_assembly:''}}],
 ['incompatible quantization',{railExtent:1024}],
 ['missing visible tile',{},r=>{r.painted=null;}],
 ['wrong selected rail generation',{},r=>{r.painted.assembly=stale;}],
 ['retained parent selected',{},r=>{r.painted.tile.z--;r.painted.tile.x>>=1;r.painted.tile.y>>=1;}],
 ['neighbour only',{},r=>{r.painted.tile.x++;}],
 ['retained anchor index',{},r=>{r.anchor.assembly=stale;}],
 ['no off-track guess',{},r=>{r.anchor.coordinates=[...r.station.coordinates];}],
 ['coordinate from neighbour tile',{},r=>{r.anchor.coordinates[0]+=0.2;r.anchor.coordinates=[...r.anchor.coordinates];}],
 ['malformed visible tile',{},r=>{r.painted.bytes=new Uint8Array([0xff]);}],
];
for (const [name,options,edit,verified=false] of matrix) test(name,()=>{
 const positions=['webgl','canvas'].map(renderer=>{
  const input=fixture(options);
  if(edit)edit(input);
  const r=selectDecodedAnchor({renderer,...input});
  assert.equal(r.source.properties.id,key);
  assert.equal(r.source.properties.name,'Таван шар');
  assert.equal(r.source.properties['name:mn-Mong'],'ᠲᠠᠪᠤᠨ ᠰᠢᠷ᠎ᠠ');
  assert.deepEqual(r.source.paths[0].map(p=>[p.x,p.y]),[r.original]);
  if(verified){
   assert.equal(r.reason,'verified-protected-vertex');
   assert.notDeepEqual(r.display,r.original);
  } else {
   assert.notEqual(r.reason,'verified-protected-vertex');
   assert.deepEqual(r.display,r.original);
  }
  return [r.reason,r.display,r.original];
 });
 assert.deepEqual(positions[0],positions[1]);
});
