import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {stationOverviewData,mercatorLocation,STATION_TILE_LAYER} from '../../../scripts/station-overview.mjs';
import {prepareWorldStationOverlay} from '../../../styles/station-world.mjs';
import {flatVectorTile} from '../../../styles/flat-vector.mjs';
import {bundleKey} from '../../../styles/tile-bundles.mjs';
const {stationAnchorIdentity}=await import(process.env.ATLAS_ANCHOR_MODULE ?? new URL('../../../scripts/extract-pages-handoff.mjs',import.meta.url));
const hash=b=>createHash('sha256').update(b).digest('hex');
const root=new URL('https://atlas-fixture.invalid/station-points/');
const station={id:'node-44',osm_id:44,osm_type:'node',osm_version:3,lon:5,lat:5.0002,feature:'station',station:'train',name:'Fixture station',state:'present'};
const control={...station,id:'way-44',osm_type:'way',lon:5.01};
const releases={};
const rev=[['previous',3,station.lon],['revisionOnly',4,station.lon],['moved',5,5.03]];
const key=[7,...mercatorLocation(station.lon,station.lat,7).map(Math.floor)].join('/');
const [z,x,y]=key.split('/').map(Number);
const bundle='3/'+bundleKey(z,x,y,3)+'.bundle.gz';
for(const [name,version,lon] of rev){
 const rows=[{...station,osm_version:version,lon},control];
 const snapshot=gzipSync(JSON.stringify(rows));
 const build=stationOverviewData(rows);
 const manifest={...build.manifest,pendingRegions:0,completedRegions:32,fixtureVersion:version};
 // Consumer fixture in the exact output envelope of #608. This is not an OSM
 // association proof: its synthetic stop/way are only inputs to this test.
 const artifact=gzipSync(JSON.stringify({schema:1,assembly:'fixture-'+version,stationSha256:hash(snapshot),
  stations:[{id:station.id,coordinates:[5,5.0001],stop:'node-55',ways:['way-66']}]}));
 releases[name]={manifest,index:build.index,body:build.archives.get(bundle),snapshot,artifact};
}
const a=releases.previous,b=releases.revisionOnly,c=releases.moved;
assert.notEqual(hash(a.snapshot),hash(b.snapshot));
assert.notEqual(stationAnchorIdentity(a.artifact),stationAnchorIdentity(b.artifact));
assert.deepEqual(a.index,b.index);
assert.deepEqual(a.body,b.body);
assert.notEqual(hash(b.body),hash(c.body));
assert.deepEqual(b.index,c.index);
async function consumer(metadata, served, {pin=false,missing=false}={}){
 const calls=[];
 const expectedHash=hash(metadata.body),base=pin?new URL(expectedHash+'/',root):root;
 const origin=async (input)=>{
  const path=new URL(input).pathname;
  calls.push(path);
  if(path.endsWith('/manifest.json'))return Response.json(metadata.manifest);
  if(path.endsWith('/index.json'))return Response.json(metadata.index);
  if(path.endsWith('/'+bundle)){
   if(missing)return new Response(null,{status:404});
   return new Response(served.body);
  }
  assert.fail('Unexpected egress: '+path);
 };
 // Test-only transport checks an independently given digest before the
 // unmodified decoder uses the response. A correct path alone is not proof.
 const fetcher=async input=>{
  const response=await origin(input);
  if(!pin||!response.ok||!new URL(input).pathname.endsWith('/'+bundle))return response;
  const bytes=await response.arrayBuffer();
  if(hash(Buffer.from(bytes))!==expectedHash)throw new Error('Station bundle digest mismatch');
  return new Response(bytes);
 };
 const overlay=await prepareWorldStationOverlay({root:base,fetcher});
 assert.equal(overlay?.manifest.fixtureVersion,metadata.manifest.fixtureVersion);
 let stationProtocolFetch;
 overlay.register({addProtocol(_protocol,fn){stationProtocolFetch=fn;}});
 const style={sources:{},layers:[{id:'infrastructure-crossing-overview'},{id:'place_label_city'}]};
 assert.equal(overlay.installStyle(style),true);
 const url=style.sources.stationWorld.tiles[0].replace('{z}/{x}/{y}',key);
 // The same production interface is exposed to both renderers. Observe decoded
 // bytes, not pixels; browser paint is separately tested by the prior fixture.
 let raw;
 try {({data:raw}=await stationProtocolFetch({url}));}
 catch(error){return {calls,error:error.message};}
 const features=flatVectorTile(raw).layer(STATION_TILE_LAYER);
 assert.equal(new Set(features.map(f=>f.properties.id)).size,2);
 assert.ok(features.every(f=>!Object.hasOwn(f.properties,'osm_version')));
 return {calls,bytes:hash(Buffer.from(raw)),features:features.map(f=>f.properties.id).sort()};
}
const old=await consumer(a,a),updated=await consumer(c,c),mixed=await consumer(c,a),sameGeometry=await consumer(b,a);
assert.equal(old.bytes,mixed.bytes);
assert.equal(old.bytes,sameGeometry.bytes);
assert.notEqual(old.bytes,updated.bytes);
assert.deepEqual(old.calls,updated.calls);
assert.deepEqual(old.calls,mixed.calls);
const versioned=await consumer(c,c,{pin:true}),mismatch=await consumer(c,a,{pin:true}),missing=await consumer(c,c,{pin:true,missing:true});
assert.equal(versioned.bytes,updated.bytes);
assert.match(mismatch.error,/digest mismatch/);
assert.match(missing.error,/404/);
const style=JSON.parse(await readFile(new URL('../../../styles/world.style.json',import.meta.url)));
const layers=['station-stations-dots','station-detail-normal-names'].map(id=>style.layers.find(x=>x.id===id));
assert.ok(layers.every(l=>l?.source==='stations'&&l['source-layer']==='standard_railway_text_stations'));
assert.notEqual(layers[0].source,'stationWorld');
console.log(JSON.stringify({key,bundle,releases:Object.fromEntries(Object.entries(releases).map(([k,r])=>[k,{
 canonicalStationSha256:hash(r.snapshot),bundleSha256:hash(r.body),anchorIdentity:stationAnchorIdentity(r.artifact)
}])),old,updated,mixed,sameGeometry,versioned,mismatch,missing,detail:{source:'stations',layer:'standard_railway_text_stations',
 layoutVersionFields:layers.map(l=>JSON.stringify(l).includes('osm_version')),protocol:(style.sources.stations.url??style.sources.stations.tiles?.[0]).split(':')[0]}},null,2));
