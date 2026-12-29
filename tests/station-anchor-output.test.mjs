import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {parseLine} from '../scripts/extract-elements.mjs';
import {requireFinalTrackMembership} from '../scripts/station-anchors/assembled-stop-ways.mjs';
import {sealRegional} from '../scripts/station-anchors/anchor-binding.mjs';
import {anchorCoverageDigest} from '../scripts/station-anchors/coverage.mjs';
import {buildStationAnchorOutput} from '../scripts/station-anchors/station-anchor-output.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const region='fixture', sourceDate='2026-01-01', generation='20260101T000000Z-1';
const rect=(w,s,e,n)=>[[[[w,s],[e,s],[e,n],[w,n],[w,s]]]];
const polygon=rect(4,4,6,6);
const stationId='node-44', sourceCoordinates=[5,5], coordinates=[5.0001,5], stopId='node-55';
const mk=(gap=rect(20,20,22,22),extraStops=[])=>{
 const manifest={region,sourceDate,sourceTimestamp:'2026-01-01T00:00:00Z',
  pbfSha256:sha('synthetic raw'),filteredSha256:sha('synthetic filtered'),filter:sha('synthetic policy')};
 const data={inventory:[{stationId,sourceVersion:3,sourceCoordinates}],results:[
   {stationId,state:'explicit',sourceCoordinates,coordinates,stopId,railWayIds:['way-66'],areaIds:['relation-70']}],relationRevisions:[[70,1,sha('fixture membership'),[stationId],[stopId,...extraStops].sort()]]};
 const s=sealRegional(manifest,data);
 const plan={valid:true,sourceDate,regions:[{id:region,polygon},{id:'gap/fixture',polygon:gap}]};
 const stationSnapshot=gzipSync(JSON.stringify([{id:stationId,osm_version:3,lon:5,lat:5,station:'train'}]));
 const index={schema:1,planSourceDate:sourceDate,generation,stationAnchorCoverageSha256:anchorCoverageDigest(plan),
  missing:['gap/fixture'],polygons:{[region]:polygon},regions:{[region]:{...manifest,
   anchors:{asset:'station-anchors-fixture-'+s.sha256.slice(0,12)+'.json',bytes:s.bytes.length,sha256:s.sha256}}}};
 return {index,plan,report:{index:generation},directory:'/release',assembledPbf:'/assembled.osm.pbf',stationSnapshot,
  loader:async()=>s.bytes,proveFinalTracks:async a=>a};
};
test('output attaches the unchanged snapshot and a proved exact track, not nearest rail',async()=>{
 const f=mk(),b=await buildStationAnchorOutput(f);
 assert.equal(b.count,1);
 assert.deepEqual(JSON.parse(gunzipSync(b.data)),{schema:1,assembly:generation,stationSha256:sha(f.stationSnapshot),
  stations:[{id:stationId,coordinates,stop:stopId,ways:['way-66']}]});
});
test('a missing gap covering the served track inhibits an otherwise eligible station',async()=>{
 const f=mk(rect(5.00005,4.5,5.01,5.5)); // Station itself is outside the missing tile.
 assert.equal((await buildStationAnchorOutput(f)).data,null);
});
test('wrong generation or changed final graph cannot be published',async()=>{
 const f=mk();
 await assert.rejects(buildStationAnchorOutput({...f,report:{index:'old'}}),/does not belong/);
 const noTrack=await buildStationAnchorOutput({...f,proveFinalTracks:async result=>({...result,anchors:new Map()})});
 assert.equal(noTrack.reason,'no-final-track-proof');
 const bad=structuredClone(f.index);
 bad.regions[region].anchors.asset='../../station-anchors.json';
 assert.equal((await buildStationAnchorOutput({...f,index:bad,loader:()=>{assert.fail('Must not read outside the assets directory');}})).data,null);
});

test('the final assembled stop and track must still qualify for the station mode',async t=>{
 const f=mk();
 // Keep the same coordinate and confirmed track membership in every arm.
 // The newer winning node alone withdraws the regional sidecar's stop proof.
 for(const [name,tags,kind,expected] of [
  ['active control','public_transport=stop_position,train=yes','rail',true],
  ['newer node marks the stop disused','public_transport=stop_position,train=yes,disused=yes','rail',false],
  ['newer node removes the stop position tag','train=yes','rail',false],
  ['newer node changes to bus only','public_transport=stop_position,bus=yes','rail',false],
  ['newer node explicitly denies train','public_transport=stop_position,train=no','rail',false],
  ['missing mode stays eligible','public_transport=stop_position','rail',true],
  ['newer node changes to subway only','public_transport=stop_position,subway=yes','rail',false],
  ['shared train and bus stop remains eligible','public_transport=stop_position,train=yes,bus=yes','rail',true],
  ['newer track changes to tram','public_transport=stop_position,train=yes','tram',false],
 ])await t.test(name,async()=>{
  const node=parseLine('n55 v4 dV T'+tags+' x5.0001 y5',undefined,{geometry:false});
  assert.equal(node.type,'node');
  assert.equal(node.id,55);
  assert.equal(node.version,4);
  assert.deepEqual([node.lon,node.lat],coordinates);
  const proveFinalTracks=(result,pbf,opts)=>requireFinalTrackMembership(result,pbf,{
   ...opts,
   readGraph:async(file,stops,ways)=>{
    assert.equal(file,f.assembledPbf);
    assert.deepEqual([...stops],[stopId]);
    assert.deepEqual([...ways],['way-66']);
    return {stops:new Map([[stopId,node]]),ways:new Map([['way-66',{kind,nodes:new Set([stopId])}]])};
   },
  });
  const output=await buildStationAnchorOutput({...f,proveFinalTracks});
  if(expected)assert.equal(output.count,1);
  else assert.equal(output.reason,'no-final-track-proof');
 });
});

test('excluded stop members must remain demonstrably ineligible in the final graph',async()=>{
 const f=mk(undefined,['node-56']);
 const selected=parseLine('n55 v4 dV Tpublic_transport=stop_position,train=yes x5.0001 y5',undefined,{geometry:false});
 const previous='public_transport=stop_position,train=no';
 for(const [tags,expected] of [
  [previous,true],
  ['public_transport=stop_position,train=yes',false],
  ['public_transport=stop_position,subway=yes',true],
  ['public_transport=stop_position,train=yes,disused=yes',true],
  ['public_transport=stop_position',false],
  [null,false],
 ]){
  const extra=tags?parseLine('n56 v5 dV T'+tags+' x5.0002 y5',undefined,{geometry:false}):null;
  const proveFinalTracks=(result,pbf,opts)=>requireFinalTrackMembership(result,pbf,{
   ...opts,readGraph:async(file,stops,ways)=>{
    const nodes=new Map([[stopId,selected]]);
    if(extra&&stops.has('node-56'))nodes.set('node-56',extra);
    return {stops:nodes,ways:new Map([['way-66',{kind:'rail',nodes:new Set([stopId])}]])};
   },
  });
  const output=await buildStationAnchorOutput({...f,proveFinalTracks});
  assert.equal(output.count,expected?1:0,String(tags));
 }
});
