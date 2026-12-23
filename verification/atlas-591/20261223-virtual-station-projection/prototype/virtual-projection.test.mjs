import assert from 'node:assert/strict';
import test from 'node:test';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {stationOverviewData,mercatorLocation,stationPoint} from '../scripts/station-overview.mjs';
import {buildServedTrack} from '../scripts/station-anchors/served-track.mjs';
import {validateStationProjection} from '../scripts/station-anchors/station-projection.mjs';
import {decodeBundle} from '../styles/tile-bundles.mjs';
import {createVirtualStationReader,decodeParentTile} from '../styles/station-virtual-tiles.mjs';
const L='atlas_station_points',assembly='fixture-immutable';
const hash=b=>createHash('sha256').update(b).digest('hex');
const row=(n,lon,lat)=>({id:'node-'+n,osm_id:n,osm_type:'node',osm_version:7,lat,lon,feature:'station',station:'train',name:'same name'});
function snap(rows,anchors){
 const stationSnapshot=gzipSync(JSON.stringify(rows));
 const anchorBytes=gzipSync(JSON.stringify({schema:1,assembly,stationSha256:hash(stationSnapshot),stations:anchors}));
 const p=validateStationProjection(rows,stationSnapshot,anchorBytes,assembly);
 const out=stationOverviewData(rows,{visualAnchors:p.anchors,anchorDescriptor:p.descriptor,projectionCopies:true});
 const data=new Map([...out.archives.values()].flatMap(b=>[...decodeBundle(gunzipSync(b))]));
 return {out,p,data};
}
function features(bytes,z,x,y){
 const l=new VectorTile(new Pbf(new Uint8Array(bytes))).layers[L];if(!l)return [];
 return Array.from({length:l.length},(_,i)=>{const f=l.feature(i),g=f.loadGeometry()[0][0];return {id:f.id,p:f.properties,world:[x+g.x/f.extent,y+g.y/f.extent],coordinates:f.toGeoJSON(x,y,z).geometry.coordinates}});
}
const anchor=(r,coord,stop)=>({id:r.id,coordinates:coord,stop:'node-'+stop,ways:['way-445']});
const tileAt=(p,z)=>mercatorLocation(...p,z).map(Math.floor);
const error=(f,target,z)=>Math.hypot(...f.world.map((v,i)=>(v-mercatorLocation(...target,z)[i])*512));
const find=async(reader,target,z,id)=>{
 const [x,y]=tileAt(target,z),bytes=await reader(z,x,y);
 return features(bytes,z,x,y).filter(f=>f.p.id===id);
};
function virtual(s,descriptor=s.p.descriptor){
 const calls=[];const reader=createVirtualStationReader({manifest:s.out.manifest,descriptor,
  reader:{async tile(z,x,y){calls.push([z,x,y]);return s.data.get([z,x,y].join('/'))}}});
 return {reader,calls};
}
for(const name of ['tavan','tolgoit'])test(name+' serving stop exact binding, high zoom precision and identity',async()=>{
 const raw=JSON.parse(readFileSync(new URL('./fixtures/station-anchors/'+name+'.json',import.meta.url)));
 const r=stationPoint(raw.elements.find(e=>e.type==='node'&&e.id===raw.station));
 const result=(await buildServedTrack([r],raw.elements.filter(e=>e.type==='relation'),async function*(refs){yield* raw.elements.filter(e=>e.type==='node'&&refs.has(e.id))},async function*(refs){yield* raw.elements.filter(e=>e.type==='way'&&e.nodes.some(n=>refs.has(n)))})).results[0];
 assert.equal(result.state,'explicit');
 const s=snap([r],[{id:r.id,coordinates:result.coordinates,stop:result.stopId,ways:result.railWayIds}]),{reader,calls}=virtual(s);
 const old=stationOverviewData([r]);const parentTile=tileAt([r.lon,r.lat],7);
 const oldBytes=[...old.archives.values()].flatMap(b=>[...decodeBundle(gunzipSync(b))]).find(([k])=>k==='7/'+parentTile.join('/'))[1];
 const oldFeature=features(oldBytes,7,...parentTile).find(f=>f.p.id===r.id);
 for(const z of [3,7,8,9,10,11]){
  const f=await find(reader,result.coordinates,z,r.id);assert.equal(f.length,1);
  assert(f[0].p.atlas_source_lon===r.lon&&f[0].p.atlas_source_lat===r.lat&&f[0].p.id===r.id);
  assert(error(f[0],result.coordinates,z)<.05);
 }
 const errors={name,oldPxAt11_9:error(oldFeature,result.coordinates,7)*2**4.9,
 newPxAt11_9:error((await find(reader,result.coordinates,11,r.id))[0],result.coordinates,11)*2**.9,reads:calls.length};assert(errors.newPxAt11_9<.1);
 console.log(JSON.stringify(errors));
});
test('stale generation restores canonical occupancy across parent and bundle edge without duplication, ordinary identity distinct',async()=>{
 const a=row(100,-.9,5),b=row(101,.91,5),s=snap([a,b],[anchor(a,[.9,5],700)]);
 const {reader:fresh}=virtual(s),{reader:stale}=virtual(s,{...s.p.descriptor,sha256:'a'.repeat(64)});
 for(const z of [3,7,11]){
  assert.equal((await find(fresh,[.9,5],z,a.id)).length,1);
  assert.equal((await find(stale,[-.9,5],z,a.id)).length,1);
  assert.equal((await find(fresh,[.91,5],z,b.id)).length,1);
  assert.equal((await find(stale,[.91,5],z,b.id)).length,1);
  const f=(await find(stale,[-.9,5],z,a.id))[0];assert(error(f,[-.9,5],z)<.05);
  const v=(await find(fresh,[.9,5],z,a.id))[0];assert(error(v,[.9,5],z)<.05);
 }
 // At z11 target is far from old parent; no stale duplicate in visual child.
 assert.equal((await find(stale,[.9,5],11,a.id)).length,0);
 assert.equal((await find(fresh,[-.9,5],11,a.id)).length,0);
});
test('native world wrap, canonical and visual antimeridian copy',async()=>{
 const a=row(100,179.999,0),s=snap([a],[anchor(a,[-179.999,0],700)]);
 for(const [d,target] of [[s.p.descriptor,[-179.999,0]],[null,[179.999,0]]]){
  const {reader}=virtual(s,d);const z=11;
  const values=await find(reader,target,z,a.id);assert.equal(values.length,1);assert(error(values[0],target,z)<.05);
  const [x,y]=tileAt(target,z),otherX=x===0?2**z-1:0;
  const copies=features(await reader(z,otherX,y),z,otherX,y);assert.equal(copies.length,1);
 }
});
test('coalesces simultaneous child requests, abort affects only caller; stale generation is never reused',async()=>{
 const a=row(100,1,5),s=snap([a],[anchor(a,[1.0001,5],700)]);
 const parent=tileAt([1,5],7),children=[0,1,2].map(i=>[11,parent[0]*16+i,parent[1]*16]);
 let release,reads=0;
 const gate=new Promise(r=>release=r),reader=createVirtualStationReader({manifest:s.out.manifest,descriptor:s.p.descriptor,reader:{async tile(z,x,y){reads++;await gate;return s.data.get([z,x,y].join('/'))}}});
 const abort=new AbortController();const [a1,a2,a3]=children.map((c,i)=>reader(...c,i===0?abort.signal:undefined));
 abort.abort();release();await assert.rejects(a1,e=>e.name==='AbortError');await Promise.all([a2,a3]);assert.equal(reads,1);
 await reader(...children[0]);assert.equal(reads,1);
 await assert.rejects(reader(12,0,0),/Invalid/);
 assert.throws(()=>createVirtualStationReader({manifest:{},reader:{}}),/Separate/);
});
test('all obsolete children skip decode and later demand can retry',async()=>{
 const a=row(100,1,5),s=snap([a],[anchor(a,[1.0001,5],700)]);
 const [x,y]=tileAt([1,5],11);let release,reads=0;
 const gate=new Promise(r=>release=r),reader=createVirtualStationReader({manifest:s.out.manifest,descriptor:s.p.descriptor,reader:{async tile(z,a,b){reads++;await gate;return s.data.get([z,a,b].join('/'))}}});
 const abort=new AbortController();const one=reader(11,x,y,abort.signal);abort.abort(); release();
 await assert.rejects(one,e=>e.name==='AbortError');
 const f=features(await reader(11,x,y),11,x,y);assert.equal(f.length,1);assert.equal(reads,2);
 assert.equal(f[0].p.atlas_visual_anchor_applied,true);
});
test('fixed spatial index produces byte-identical child encodings and preserves ordinary supplementary text',async()=>{
 const {indexParentRows,encodeChildTile}=await import('../styles/station-virtual-tiles.mjs');
 const rows=[];let n=24025;
 // Irregular synthetic distribution; rows from all edge buffer copies.
 const random=()=>((n=(n*1664525+1013904223)>>>0)/2**32);
 for(let i=0;i<20000;i++)rows.push({id:i+1,point:[50+random()*1.025-.0125,40+random()*1.025-.0125],tags:{id:'node-'+(i+1),name:'𨋢 ᠲᠠᠪᠤᠨ',feature:'station',state:'present'}});
 const index=indexParentRows(rows,7),tested=[];
 for(const z of [7,8,9,10,11]){
  const s=2**(z-7);
  for(const [dx,dy] of [[0,0],[s-1,s-1],[Math.floor(s/2),Math.floor(s/2)]]){
   const x=50*s+dx,y=40*s+dy,subset=index.forTile(z,x,y);
   const a=encodeChildTile(rows,z,x,y,7),b=encodeChildTile(subset,z,x,y,7);
   assert.deepEqual(Buffer.from(a),Buffer.from(b));
   assert(features(b,z,x,y).every(f=>f.p.name==='𨋢 ᠲᠠᠪᠤᠨ'));
   tested.push({z,sourceRows:rows.length,candidateRows:subset.length});
  }
 }
 console.log(JSON.stringify({syntheticIndex:tested}));
});
test('inspection preserves exact mapped coordinate while successful render selection stays at the visual point',async()=>{
 const {stationInspectionPoint,stationInspectionInfo}=await import('../styles/station-visual-anchor.mjs');
 const a=row(100,-.9,5),s=snap([a],[anchor(a,[.9,5],700)]);
 for(const descriptor of [s.p.descriptor,null]){
  const target=descriptor?[.9,5]:[-.9,5],{reader}=virtual(s,descriptor);
  const f=(await find(reader,target,11,a.id))[0],hit={source:'stationWorld',layer:{'source-layer':L},properties:f.p,geometry:{type:'Point',coordinates:f.coordinates}};
  const before=JSON.stringify(hit);assert.deepEqual(stationInspectionPoint(hit),[-.9,5]);
  const info=stationInspectionInfo(hit);assert.equal(info.applied,Boolean(descriptor));assert.deepEqual(info.marker,target);
  assert.equal(JSON.stringify(hit),before);
  assert.deepEqual(stationInspectionPoint({...hit,source:'provider'}),hit.geometry.coordinates);
 }
});
test('projection loader binds complete metadata to an independently supplied immutable root receipt',async()=>{
 const {prepareStationProjectionReader}=await import('../styles/station-projection-loader.mjs');
 const a=row(100,1,5),s=snap([a],[anchor(a,[1.0001,5],700)]);
 const receipt=s.p.descriptor,root=new URL('https://atlas.example/projection/'+receipt.sha256+'/'),canonicalRoot=new URL('https://atlas.example/station-points/');
 const manifest={...s.out.manifest,completedRegions:32,pendingRegions:0,extract:{index:assembly},stationAnchorProjection:receipt};
 const hits=[];let invalid=false;
 const fetcher=async(url)=>{const name=new URL(url).pathname.slice(root.pathname.length);hits.push(name);
  let b=name==='manifest.json'?JSON.stringify(invalid?{...manifest,projectionCopies:0}:manifest):name==='index.json'?JSON.stringify(s.out.index):s.out.archives.get(name);
  return new Response(b??null,{status:b===undefined?404:200});};
 const opts={root,canonicalRoot,receipt,fetcher};
 const result=await prepareStationProjectionReader(opts);assert(result);assert(result.source.tiles[0].includes(receipt.sha256));assert.equal(result.source.maxzoom,11);
 const [x,y]=tileAt([1.0001,5],11);assert(features(await result.read(11,x,y),11,x,y).some(f=>f.p.id===a.id));
 assert(hits.some(k=>k.endsWith('.bundle.gz')));const before=hits.length;
 assert.equal(await prepareStationProjectionReader({...opts,root:new URL('https://other.example/projection/'+receipt.sha256+'/')}),null);
 assert.equal(await prepareStationProjectionReader({...opts,root:new URL('https://atlas.example/projection/latest/')}),null);
 assert.equal(hits.length,before);
 assert.equal(await prepareStationProjectionReader({...opts,receipt:{...receipt,stationSha256:'a'.repeat(64)}}),null);
 invalid=true;assert.equal(await prepareStationProjectionReader(opts),null);
});
