import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {sealRegional} from '../scripts/station-anchors/anchor-binding.mjs';
import {anchorCoverageDigest} from '../scripts/station-anchors/coverage.mjs';
import {buildStationAnchorOutput} from '../scripts/station-anchors/station-anchor-output.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const region='fixture', sourceDate='2026-01-01', generation='20260101T000000Z-1';
const rect=(w,s,e,n)=>[[[[w,s],[e,s],[e,n],[w,n],[w,s]]]];
const polygon=rect(4,4,6,6);
const stationId='node-44', sourceCoordinates=[5,5], coordinates=[5.0001,5], stopId='node-55';
const mk=(gap=rect(20,20,22,22))=>{
 const manifest={region,sourceDate,sourceTimestamp:'2026-01-01T00:00:00Z',
  pbfSha256:sha('synthetic raw'),filteredSha256:sha('synthetic filtered'),filter:sha('synthetic policy')};
 const data={inventory:[{stationId,sourceVersion:3,sourceCoordinates}],results:[
   {stationId,state:'explicit',sourceCoordinates,coordinates,stopId,stopVersion:2,railWayIds:['way-66'],wayVersions:{'way-66':12}}]};
 const s=sealRegional(manifest,data);
 const plan={valid:true,sourceDate,regions:[{id:region,polygon},{id:'gap/fixture',polygon:gap}]};
 const stationSnapshot=gzipSync(JSON.stringify([{id:stationId,osm_version:3,lon:5,lat:5}]));
 const index={schema:1,planSourceDate:sourceDate,generation,stationAnchorCoverageSha256:anchorCoverageDigest(plan),
  missing:['gap/fixture'],polygons:{[region]:polygon},regions:{[region]:{...manifest,
   anchors:{asset:'station-anchors-fixture-'+s.sha256.slice(0,12)+'.json',bytes:s.bytes.length,sha256:s.sha256}}}};
 return {index,plan,report:{index:generation},directory:'/release',assembledPbf:'/assembled.osm.pbf',stationSnapshot,
  loader:async()=>s.bytes,proveFinalTracks:async a=>a};
};
test('output attaches the unchanged snapshot and a proved exact track, not nearest rail',async()=>{
 const f=mk(),b=await buildStationAnchorOutput(f);
 assert.equal(b.count,1);
 assert.deepEqual(JSON.parse(gunzipSync(b.data)),{schema:2,assembly:generation,stationSha256:sha(f.stationSnapshot),
  stations:[{id:stationId,stationVersion:3,coordinates,stop:stopId,stopVersion:2,ways:['way-66'],wayVersions:{'way-66':12}}]});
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

test('discard a cached schema 1 sidecar without version evidence',async()=>{
 const f=mk(), bytes=await f.loader();
 const legacy=JSON.parse(bytes);
 legacy.schema=1;
 for(const row of legacy.stations){delete row.stopVersion;delete row.wayVersions;}
 const raw=Buffer.from(JSON.stringify(legacy));
 const sha256=sha(raw);
 f.index.regions[region].anchors={asset:'station-anchors-fixture-'+sha256.slice(0,12)+'.json',bytes:raw.length,sha256};
 assert.equal((await buildStationAnchorOutput({...f,loader:async()=>raw})).data,null);
});
test('final confirmation cannot exchange a serving revision',async()=>{
 const f=mk();
 await assert.rejects(buildStationAnchorOutput({...f,proveFinalTracks:async result=>{
  const r=result.anchors.get(stationId);
  return {...result,anchors:new Map([[stationId,{...r,wayVersions:{'way-66':13}}]])};
 }}),/Final graph proof changed anchor identity/);
});
test('overlapping extracts need agreement on the exact serving revision',async()=>{
 const f=mk();
 const b=structuredClone(JSON.parse(await f.loader()));
 b.authority.region='second';
 b.stations[0].wayVersions['way-66']=13;
 const second=Buffer.from(JSON.stringify(b)), sha256=sha(second);
 f.plan.regions.push({id:'second',polygon});
 f.index.stationAnchorCoverageSha256=anchorCoverageDigest(f.plan);
 f.index.polygons.second=polygon;
 f.index.regions.second={...b.authority,anchors:{asset:'station-anchors-second-'+sha256.slice(0,12)+'.json',bytes:second.length,sha256}};
 const loader=async(_,name)=>name.startsWith('station-anchors-second')?second:f.loader();
 const result=await buildStationAnchorOutput({...f,loader});
 assert.equal(result.reason,'no-bound-anchors');
});
