import test from 'node:test';import assert from 'node:assert/strict';
import geojsonvt from 'geojson-vt';import vtpbf from 'vt-pbf';import {VectorTile} from '@mapbox/vector-tile';import Pbf from 'pbf';
import {createVirtualStationReader} from './projection/styles/station-virtual-tiles.mjs';
import {createProviderAnchorTiles} from './provider-anchor-tiles.mjs';
const L='standard_railway_text_stations', A='atlas_station_points', descriptor={sha256:'a'.repeat(64),stationSha256:'b'.repeat(64)};
const src=[179.9998,2.2],dst=[-179.9998,2.2],id='node-321';
const world=([x,y],z)=>[(x+180)/360*2**z,(1-Math.asinh(Math.tan(y*Math.PI/180))/Math.PI)/2*2**z];
const location=(p,z)=>{let [x,y]=world(p,z);return {z,x:Math.floor(x),y:Math.floor(y)}};
function pt(p,props,id){return {type:'Feature',id,properties:props,geometry:{type:'Point',coordinates:p}}}
const bprops={id,feature:'station',state:'present',atlas_source_version:5,atlas_served_stop:'node-543',atlas_source_lon:src[0],atlas_source_lat:src[1],atlas_anchor_lon:dst[0],atlas_anchor_lat:dst[1],atlas_anchor_snapshot:descriptor.stationSha256,atlas_anchor_generation:descriptor.sha256};
const pprops={id:id+'-train-station',feature:'station',state:'present',name:'same',atlas_name:'same',atlas_language:'en',osm_version:5};
const index=f=>geojsonvt({type:'FeatureCollection',features:f},{maxZoom:18,indexMaxZoom:7,indexMaxPoints:0,tolerance:0,extent:4096,buffer:64});
function bytes(idx,l,z,x,y){let t=idx.getTile(z,x,y);return t?vtpbf.fromGeojsonVt({[l]:t},{version:2,extent:4096}).slice().buffer:new ArrayBuffer(0)}
function rows(b,l){let layer=new VectorTile(new Pbf(new Uint8Array(b))).layers[l];return layer?Array.from({length:layer.length},(_,i)=>layer.feature(i)):[]}
function worldPoint(f,t){let p=f.loadGeometry()[0][0];return [((t.x+p.x/f.extent)/2**t.z*360+360)%360-180,Math.atan(Math.sinh(Math.PI*(1-2*(t.y+p.y/f.extent)/2**t.z)))*180/Math.PI]}
const near=(a,b)=>Math.abs(((a[0]-b[0]+540)%360)-180)<.000003&&Math.abs(a[1]-b[1])<.000003;
function setup({version=5,missingRole=false,failZ=0,failNative=false,duplicate=false,keep=64}={}){
 const fixture=[pt(src,{...bprops,atlas_copy:'canonical'},321),...(missingRole?[]:[pt(dst,{...bprops,atlas_copy:'visual'},321)])];
 const pi=index(fixture),native=index([pt(src,{...pprops,osm_version:version},321),pt([179.9991,2.2],{...pprops,id:'way-321-train-station'},322),...(duplicate?[pt([179.9990,2.2],{...pprops},323)]:[])]);
 const reads=[],lookupReader={tile(z,x,y){reads.push(['anchor-parent',z,x,y]);return bytes(pi,A,z,x,y)}};
 const vr=createVirtualStationReader({reader:lookupReader,manifest:{projectionCopies:1},descriptor,maxZoom:18,verifiedOnly:true,joinLookup:true});
 const renderReader=createVirtualStationReader({reader:lookupReader,manifest:{projectionCopies:1},descriptor,maxZoom:18,verifiedOnly:true});
 const calls=[];
 const a=createProviderAnchorTiles({descriptor,readJoin:(z,x,y)=>vr(z,x,y),readRaw:async t=>{
  calls.push([t.z,t.x,t.y]);if(t.z===failZ||failNative&&t.x===0)throw Error('fixture failure');
  return bytes(native,L,t.z,t.x,t.y)
 },keep,cohortZooms:[16,15]});
 return {a,vr,renderReader,reads,calls,native};
}
function own(fs,t){return fs.filter(f=>{const p=f.loadGeometry()[0][0];return p.x>=0&&p.y>=0&&p.x<f.extent&&p.y<f.extent})}
test('dual occupancy lookup reaches canonical and visual parent across date line, render path unchanged',async()=>{
 const {vr,renderReader,reads}=setup(),s=location(src,16),d=location(dst,16);
 const [a,b]=await Promise.all([vr(s.z,s.x,s.y),vr(d.z,d.x,d.y)]);
 const ar=rows(a,A),br=rows(b,A);
 assert(ar.some(x=>x.properties.atlas_copy==='canonical'));assert(br.some(x=>x.properties.atlas_copy==='visual'));
 assert(reads.some(x=>x[2]===127)&&reads.some(x=>x[2]===0));
 assert(!rows(await renderReader(s.z,s.x,s.y),A).some(x=>x.properties.atlas_copy==='canonical'));
});
test('two canonical tiles and fallback level transfer one visual station, exact typed identity retained',async()=>{
 const {a,calls}=setup(),st=location(src,16),dt=location(dst,16);
 const [sb,db]=await Promise.all([a.tile(st),a.tile(dt)]);
 const s=own(rows(sb,L),st),d=own(rows(db,L),dt);
 assert(!s.some(f=>f.properties.id===pprops.id));const feature=d.find(f=>f.properties.id===pprops.id);assert(feature);
 assert(near(worldPoint(feature,dt),dst));assert.equal(feature.properties.atlas_join_source_lon,src[0]);assert.equal(feature.properties.atlas_join_version_verified,true);
 assert(s.some(f=>f.properties.id==='way-321-train-station'));
 assert(calls.length<=4);assert.equal(calls.length,new Set(calls.map(String)).size);
});
test('missing counterpart role and stale provider version retain original canonical',async()=>{
 for(const opts of [{missingRole:true},{version:6},{duplicate:true}]){
  const {a}=setup(opts),st=location(src,16),dt=location(dst,16);
  const s=own(rows(await a.tile(st),L),st),d=own(rows(await a.tile(dt),L),dt);
  assert(s.some(f=>f.properties.id===pprops.id&&!f.properties.atlas_join_generation));
  assert(!d.some(f=>f.properties.atlas_join_generation));
 }
});
test('failed child raw destination also preserves parent source at mapped point',async()=>{
 const {a}=setup({failNative:true}),s=location(src,16),sp=location(src,15);
 for(const t of [s,sp]){const r=own(rows(await a.tile(t),L),t).find(f=>f.properties.id===pprops.id);assert(r);assert(!r.properties.atlas_join_generation);assert(near(worldPoint(r,t),src))}
});
test('failed parent keeps otherwise healthy child mapped',async()=>{
 const {a}=setup({failZ:15}),s=location(src,16),d=location(dst,16);
 const r=own(rows(await a.tile(s),L),s).find(f=>f.properties.id===pprops.id);assert(r);assert(!r.properties.atlas_join_generation);
 assert(!own(rows(await a.tile(d),L),d).some(f=>f.properties.atlas_join_generation));
});
test('in-flight shared exact raw provider read is not evicted by resident cache bound',async()=>{
 const {a,calls}=setup({keep:1}),s=location(src,16);await Promise.all(Array.from({length:20},()=>a.raw(s)));
 assert.equal(calls.length,1);
});
