// Experimental renderer-neutral provider tile join. Only the localized station
// layer is re-encoded; cached original objects and unrelated features survive.
// Candidate reader supplies both mapped and visual lookup occupancies verified
// against one immutable projection receipt; the occupancies are never painted.
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import encode from 'vt-pbf';
import './projection/styles/pbf-utf8.mjs';
import {exactStationAnchor} from './projection/styles/station-visual-anchor.mjs';
const ST='standard_railway_text_stations', AN='atlas_station_points';
const idOf=p=>/^(node|way|relation)-[1-9][0-9]*(?=$|-[a-zA-Z0-9_]+(?:-[a-zA-Z0-9_]+)*$)/.exec(p?.id??'')?.[0];
const valid=p=>['station','halt','tram_stop'].includes(p?.feature)&&[undefined,'present'].includes(p.state);
const world=([lng,lat],z)=>[(lng+180)/360*2**z,(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*2**z];
const mod=(a,n)=>((a%n)+n)%n;
const key=({z,x,y})=>z+'/'+x+'/'+y;
const tileAt=(p,z)=>{let [x,y]=world(p,z);return {z,x:mod(Math.floor(x),2**z),y:Math.floor(y)}};
const px=(p,t,e)=>{let [x,y]=world(p,t.z),n=2**t.z;return {x:(x+Math.round((t.x+.5-x)/n)*n-t.x)*e,y:(y-t.y)*e}};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function parse(bytes){return new VectorTile(new Pbf(new Uint8Array(bytes??new Uint8Array())))}
function rows(tile,l){const layer=tile.layers[l];return layer?Array.from({length:layer.length},(_,i)=>layer.feature(i)):[]}
function one(f){if(f.type!==1)return null;let g=f.loadGeometry();return g.length===1&&g[0].length===1?g[0][0]:null}
function anchorRows(bytes,descriptor){
 const by=new Map();
 for(const f of rows(parse(bytes),AN)){
  let p=f.properties,exact=exactStationAnchor(p,descriptor);
  if(!exact||!valid(p)||!['canonical','visual'].includes(p.atlas_copy))continue;
  let a={id:p.id,source:exact.source,visual:exact.visual,stop:exact.stop,version:p.atlas_source_version,feature:p.feature,generation:descriptor.sha256};
  let old=by.get(a.id);
  if(old===null)continue;
  if(old&&!same(old,a)){by.set(a.id,null);continue}
  by.set(a.id,a);
 }
 return by;
}
const reserved=['atlas_join_source_lon','atlas_join_source_lat','atlas_join_stop','atlas_join_generation','atlas_join_version_verified'];
function witness(f,t,a){
 let p=f.properties,g=one(f);
 if(!g||idOf(p)!==a.id||!valid(p)||p.feature!==a.feature||reserved.some(k=>Object.hasOwn(p,k)))return false;
 if(p.osm_version!==undefined&&p.osm_version!==a.version)return false;
 let q=px(a.source,t,f.extent);
 return Math.abs(q.x-g.x)<=1.00001&&Math.abs(q.y-g.y)<=1.00001;
}
function bufferContains(g,e,b=e/64){return g.x>=-b&&g.y>=-b&&g.x<=e+b&&g.y<=e+b}
function canonical(f){let g=one(f);return g&&g.x>=0&&g.y>=0&&g.x<f.extent&&g.y<f.extent}
function outputFeature(f,point,a,extent){
 return {id:f.id,type:f.type,extent,properties:{...f.properties,atlas_join_source_lon:a.source[0],atlas_join_source_lat:a.source[1],
 atlas_join_stop:a.stop,atlas_join_generation:a.generation,atlas_join_version_verified:f.properties.osm_version!==undefined},
 loadGeometry:()=>[[{x:Math.round(point.x),y:Math.round(point.y)}]]}
}
export function createProviderAnchorTiles({descriptor,readJoin,readRaw,track=()=>{},keep=64}){
 const rawCache=new Map(),joinCache=new Map(),pairs=new Map();
 function memo(map,k,fn){
  if(map.has(k)){let v=map.get(k);map.delete(k);map.set(k,v);return v}
  let p=Promise.resolve().then(fn);map.set(k,p);p.catch(()=>{if(map.get(k)===p)map.delete(k)});
  while(map.size>keep)map.delete(map.keys().next().value);
  return p;
 }
 const raw=t=>memo(rawCache,key(t),async()=>{track('raw',t);return readRaw(t)});
 const lookup=t=>memo(joinCache,key(t),async()=>{track('join',t);return anchorRows(await readJoin(t.z,t.x,t.y),descriptor)});
 function pair(a,z){
  const src=tileAt(a.source,z),dst=tileAt(a.visual,z),pk=z+'/'+a.id;
  return memo(pairs,pk,async()=>{
   // Both immutable lookup occupancies must agree before either tile removes
   // raw geometry. Both raw provider tiles must resolve under one view revision.
   const [sj,dj,s,d]=await Promise.all([lookup(src),lookup(dst),raw(src),raw(dst)]);
   if(!same(sj.get(a.id),a)||!same(dj.get(a.id),a))return null;
   const source=parse(s),destination=parse(d), found=rows(source,ST).filter(f=>idOf(f.properties)===a.id&&canonical(f));
   if(!found.length||found.some(f=>!witness(f,src,a)))return null;
   const unique=new Map();
   for(const f of found){const id=f.properties.id,prev=unique.get(id);
     if(prev&&(!same(prev.properties,f.properties)||prev.id!==f.id))return null;
     unique.set(id,f);
   }
   // The destination may already contain a buffered provider copy, but not
   // another canonical, displaced or stale same-typed record.
   for(const f of rows(destination,ST).filter(f=>idOf(f.properties)===a.id)){
    if(!witness(f,dst,a)||!unique.has(f.properties.id))return null;
   }
   return {source:src,destination:dst,rows:[...unique.values()]};
  }).catch(()=>null);
 }
 async function tile(t){
  const bytes=await raw(t);if(t.z<12||!descriptor)return bytes;
  let anchors;try{anchors=await lookup(t)}catch{return bytes}
  if(!anchors.size)return bytes;
  const decoded=parse(bytes),originalLayer=decoded.layers[ST],originalRows=rows(decoded,ST),changes=new Map();
  for(const a of anchors.values()){
   if(!a)continue;
   const validated=await pair(a,t.z);
   if(validated)changes.set(a.id,{a,validated});
  }
  if(!changes.size)return bytes;
  const extent=originalLayer?.extent??[...changes.values()][0].validated.rows[0].extent;
  const output=[];
  for(const f of originalRows){
   const move=changes.get(idOf(f.properties));
   if(move&&witness(f,t,move.a)&&move.validated.rows.some(x=>x.properties.id===f.properties.id))continue;
   output.push(f);
  }
  for(const {a,validated} of changes.values()){
   const g=px(a.visual,t,extent);
   if(!bufferContains(g,extent))continue;
   for(const f of validated.rows)output.push(outputFeature(f,g,a,extent));
  }
  // Keep point and symbols in one transformed layer consumed by native worker
  // placement. Do not suppress raw features elsewhere or claim source freshness.
  decoded.layers[ST]={name:ST,version:originalLayer?.version??2,extent,length:output.length,feature:i=>output[i]};
  const p=encode(decoded);return p.buffer.slice(p.byteOffset,p.byteOffset+p.byteLength);
 }
 return {tile,raw};
}
