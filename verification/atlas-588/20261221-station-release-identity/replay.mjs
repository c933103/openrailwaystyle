import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {prepareWorldStationOverlay} from './styles/station-world.mjs';
import {mercatorLocation, stationOverviewData} from './scripts/station-overview.mjs';

const sha=x=>createHash('sha256').update(x).digest('hex');
const point=(id,lon,lat)=>({id:'node-'+id,osm_id:id,osm_type:'node',lon,lat,feature:'station',station:'train',name:'Station '+id});
const data=(station)=>stationOverviewData([station]);
const a=data(point(91001,30,28)),b=data(point(92002,30.003,28.003));
const key=mercatorLocation(30,28,6).map(Math.floor);
const archivePath='3/'+key.map(x=>x>>3).join('/')+'.bundle.gz';
assert.deepEqual(a.index,b.index);
assert.deepEqual(a.manifest,b.manifest);
assert.notEqual(sha(a.archives.get(archivePath)),sha(b.archives.get(archivePath)));
const root=new URL('https://atlas-fixture.invalid/data/station-points/');
const attest=snapshot=>Object.fromEntries([...snapshot.archives].map(([p,x])=>[p,sha(x)]));
const manifest=snap=>({...snap.manifest,pendingRegions:0,completedRegions:56,
 tilesDigest:sha(JSON.stringify(attest(snap)))});
async function arm(header,bundles,{pinned=false,offline=false,indexOverride}={}){
 const trace=[];
 const fetcher=async input=>{
   const path=new URL(input).pathname.slice(root.pathname.length);
   trace.push(path);
   if(path==='manifest.json')return Response.json(manifest(header));
   if(path==='index.json')return Response.json(indexOverride??header.index);
   if(offline) return new Response(null,{status:503});
   const bytes=bundles.archives.get(path);
   assert.ok(bytes,'unplanned archive '+path);
   if(pinned&&sha(bytes)!==attest(header)[path])throw new Error('Bundle does not belong to the chosen snapshot');
   return new Response(bytes);
 };
 const overlay=await prepareWorldStationOverlay({root,fetcher,logger:{warn(){}}});
 if(!overlay)return {prepared:false,trace};
 let get;
 overlay.register({addProtocol(name,handler){ assert.equal(name,'stationworldtiles');get=handler; }});
 try {
   const {data}=await get({url:'stationworldtiles://6/'+key.join('/')},new AbortController());
   const v=new VectorTile(new Pbf(new Uint8Array(data)));
   const l=v.layers.atlas_station_points;
   const features=Array.from({length:l?.length??0},(_,i)=>l.feature(i).toGeoJSON(...key,6));
   return {prepared:true,features:features.map(f=>({id:f.properties.id,name:f.properties.name,coordinates:f.geometry.coordinates})),trace};
 } catch(e){return {prepared:true,error:e.message,trace};}
}
const all={
 exactA:await arm(a,a),exactB:await arm(b,b),
 mixedAB:await arm(a,b),mixedBA:await arm(b,a),
 guardedAA:await arm(a,a,{pinned:true}),guardedBB:await arm(b,b,{pinned:true}),
 guardedAB:await arm(a,b,{pinned:true}),guardedBA:await arm(b,a,{pinned:true}),
 unavailable:await arm(a,b,{pinned:true,offline:true}),
 wrongIndex:await arm(a,b,{indexOverride:{zoom:3,bundles:[]}})
};
for(const name of Object.keys(all))assert.deepEqual(all[name].trace,name==='wrongIndex'?['manifest.json','index.json']:['manifest.json','index.json',archivePath]);
for(const name of ['exactA','guardedAA','mixedBA'])assert.equal(all[name].features[0].id,'node-91001');
for(const name of ['exactB','guardedBB','mixedAB'])assert.equal(all[name].features[0].id,'node-92002');
for(const name of ['guardedAB','guardedBA'])assert.match(all[name].error,/chosen snapshot/);
assert.match(all.unavailable.error,/503/);
assert.equal(all.wrongIndex.prepared,false);
assert.notDeepEqual(all.exactA.features[0].coordinates,all.exactB.features[0].coordinates);
const records={key:'6/'+key.join('/'),archivePath,archiveBytesA:a.archives.get(archivePath).length,archiveBytesB:b.archives.get(archivePath).length,shaA:attest(a)[archivePath],shaB:attest(b)[archivePath],index:a.index,manifestA:manifest(a),manifestB:manifest(b),arms:all};
console.log(JSON.stringify(records,null,2));
