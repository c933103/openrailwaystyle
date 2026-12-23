// Experimental shared loss-bounded station projection. Consumes the explicitly
// version-separated dual-occupancy station archive; not a legacy protocol.
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import vtpbf from 'vt-pbf';
import './pbf-utf8.mjs';
import {exactStationAnchor,sourcePoint} from './station-visual-anchor.mjs';
const LAYER='atlas_station_points', EXTENT=8192, BUFFER=128, PARENT_MAX=7, MAX_Z=18;
const typed=/^(node|way|relation)-[1-9][0-9]*$/;
function coordinate(lon,lat,z){
 const n=2**z;
 return [(lon+180)/360*n,(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n];
}
function geometry(feature,z,x,y,descriptor){
 const p=feature.properties,role=p.atlas_copy;
 if(role===undefined){
   const pt=feature.loadGeometry();
   if(pt.length!==1||pt[0].length!==1)throw Error('Invalid station point');
   return [x+pt[0][0].x/feature.extent,y+pt[0][0].y/feature.extent];
 }
 if(role!=='canonical'&&role!=='visual')throw Error('Unknown station copy role');
 const exact=exactStationAnchor(p,descriptor);
 if(role!==(exact?'visual':'canonical'))return null;
 const target=exact?.visual??sourcePoint(p);
 const raw=feature.loadGeometry();
 if(raw.length!==1||raw[0].length!==1)throw Error('Invalid projected station point');
 if(!target){ // malformed canonical witness, retain its native canonical occupancy
   return [x+raw[0][0].x/feature.extent,y+raw[0][0].y/feature.extent];
 }
 const n=2**z, [gx,gy]=coordinate(...target,z);
 const native=x+raw[0][0].x/feature.extent;
 return [gx+Math.round((native-gx)/n)*n,gy];
}
export function decodeParentTile(bytes,z,x,y,descriptor){
 if(!bytes||!bytes.byteLength)return [];
 const tile=new VectorTile(new Pbf(new Uint8Array(bytes)));
 const layer=tile.layers[LAYER];if(!layer)return [];
 if(layer.length>100000)throw Error('Station parent feature bound');
 const rows=new Map();
 for(let i=0;i<layer.length;i++){
  const f=layer.feature(i),p=f.properties;
  if(f.type!==1||!typed.test(p.id??''))throw Error('Invalid station identity');
  const point=geometry(f,z,x,y,descriptor);
  if(point===null)continue;
  const clean={...p};delete clean.atlas_copy;delete clean.atlas_visual_anchor_applied;
  if(p.atlas_copy==='visual')clean.atlas_visual_anchor_applied=true;
  else if(p.atlas_copy==='canonical')clean.atlas_visual_anchor_applied=false;
  const item={id:f.id,point,tags:clean};
  const before=rows.get(p.id);
  if(before&&JSON.stringify(before)!==JSON.stringify(item))throw Error('Conflicting same-station native copies');
  rows.set(p.id,item);
 }
 return [...rows.values()];
}
// Sorted-x range index has O(N) retained references and does not enumerate
// millions of fine cells for a low-zoom request when detailed precision is enabled.
// Preserve original source order before encoding so reference bytes match scans.
export function indexParentRows(rows,parentZ){
 const ordered=rows.map((row,ordinal)=>({row,ordinal})).sort((a,b)=>a.row.point[0]-b.row.point[0]||a.ordinal-b.ordinal);
 const boundary=(v,inclusive)=>{let lo=0,hi=ordered.length;while(lo<hi){const mid=(lo+hi)>>>1,x=ordered[mid].row.point[0];if(x<v||inclusive&&x===v)lo=mid+1;else hi=mid;}return lo;};
 return {rows,forTile(z,x,y){
  if(z===parentZ)return rows;
  const scale=2**(z-parentZ),pad=BUFFER/EXTENT;
  // Dyadic coordinates and padding are exact in binary; use the same
  // half-open buffered region as encodeChildTile.
  const loX=(x-pad)/scale,hiX=(x+1+pad)/scale,loY=(y-pad)/scale,hiY=(y+1+pad)/scale;
  const first=boundary(loX,false),last=boundary(hiX,true),out=[];
  for(let i=first;i<last;i++){const r=ordered[i];if(r.row.point[1]>=loY&&r.row.point[1]<=hiY)out.push(r);}
  out.sort((a,b)=>a.ordinal-b.ordinal);return out.map(v=>v.row);
 }};
}
export function encodeChildTile(rows,z,x,y,parentZ){
 const scale=2**(z-parentZ),features=[];
 for(const r of rows){
  const gx=(r.point[0]*scale-x)*EXTENT,gy=(r.point[1]*scale-y)*EXTENT;
  // Half-open canonical occupancy plus native buffered copies, with one
  // chosen typed identity. Retain fractional coordinates until quantization
  // in canonical child extent, not at parent zoom.
  if(gx<-BUFFER||gy<-BUFFER||gx>EXTENT+BUFFER||gy>EXTENT+BUFFER)continue;
  features.push({type:1,id:r.id,tags:r.tags,geometry:[[Math.round(gx),Math.round(gy)]]});
 }
 const bytes=vtpbf.fromGeojsonVt({[LAYER]:{features}},{version:2,extent:EXTENT});
 return bytes.slice().buffer;
}
export function createVirtualStationReader({reader,manifest,descriptor,keep=8,maxFeatures=100000,maxZoom=11}){
 if(manifest?.projectionCopies!==1)throw Error('Separate projection-copy manifest required');
 if(!Number.isSafeInteger(maxZoom)||maxZoom<11||maxZoom>MAX_Z)throw Error('Invalid virtual station max zoom');
 if(!Number.isSafeInteger(keep)||keep<1||keep>32||!Number.isSafeInteger(maxFeatures)||maxFeatures<1)throw Error('Invalid virtual station cache bound');
 const cache=new Map(), pending=new Map();let retained=0;
 function prune(){
  while(cache.size>keep||retained>maxFeatures){
   const key=cache.keys().next().value;if(key===undefined)break;
   retained-=cache.get(key).rows.length;cache.delete(key);
  }
 }
 async function parent(z,x,y,signal){
  const key=z+'/'+x+'/'+y;
  const prior=cache.get(key);
  if(prior){cache.delete(key);cache.set(key,prior);return prior;}
  let entry=pending.get(key);
  if(!entry){
   entry={waiters:new Set(),promise:null};
   entry.promise=Promise.resolve(reader.tile(z,x,y)).then(bytes=>{
    // Shared transport may already be in flight. If all requested children
    // are obsolete upon arrival, skip decoder/index work, not just paint.
    if(!entry.waiters.size)throw new DOMException('No remaining child demand','AbortError');
    const rows=decodeParentTile(bytes,z,x,y,descriptor),indexed=indexParentRows(rows,z);
    if(rows.length<=maxFeatures){cache.set(key,indexed);retained+=rows.length;prune();}
    return indexed;
   }).finally(()=>pending.delete(key));
   pending.set(key,entry);
  }
  const token={};entry.waiters.add(token);const drop=()=>entry.waiters.delete(token);
  signal?.addEventListener('abort',drop,{once:true});
  try{signal?.throwIfAborted();return await entry.promise;}
  finally{drop();signal?.removeEventListener('abort',drop);}
 }
 return async(z,x,y,signal)=>{
  const n=2**z;
  if(!Number.isSafeInteger(z)||z<3||z>maxZoom||!Number.isSafeInteger(x)||!Number.isSafeInteger(y)||x<0||x>=n||y<0||y>=n)throw Error('Invalid virtual station tile');
  signal?.throwIfAborted();
  const pz=Math.min(z,PARENT_MAX),scale=2**(z-pz);
  const indexed=await parent(pz,Math.floor(x/scale),Math.floor(y/scale),signal);
  signal?.throwIfAborted();
  return encodeChildTile(indexed.forTile(z,x,y),z,x,y,pz);
 };
}
