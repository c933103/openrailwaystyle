// Opt-in Canvas evidence adapter. Source property values stay provider-owned;
// the only transferable part is a receipt-bound visual stop coordinate.
// This does not modify the provider response, schedule extra provider reads,
// alter cache keys, or claim that an unversioned provider record is fresh.
import {exactStationAnchor} from './station-visual-anchor.mjs';
const STATIONS='stations', PROVIDER_LAYER='standard_railway_text_stations';
const PROJECTIONS='stationAnchor', ANCHOR_LAYER='atlas_station_points';
const objectId=value=>typeof value==='string'?/^(node|way|relation)-[1-9][0-9]*(?=$|-[a-zA-Z0-9_]+(?:-[a-zA-Z0-9_]+)*$)/.exec(value)?.[0]:undefined;
const classes=new Set(['station','halt','tram_stop']);
const world=([lng,lat])=>[(lng+180)/360,(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2];
const mod=(v,n)=>((v%n)+n)%n;
const tileKey=t=>t.z+'/'+(t.worldX??t.x)+'/'+t.y;
const point=f=>f?.type===1&&f.paths.length===1&&f.paths[0].length===1&&Number.isFinite(f.extent)&&f.extent>0?f.paths[0][0]:null;
const owns=(f,p)=>p&&p.x>=0&&p.y>=0&&p.x<f.extent&&p.y<f.extent;
const current=p=>classes.has(p?.feature)&&[undefined,'present'].includes(p.state);
const equivalent=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function anchorIndex(frame,descriptor){
 const index=new Map();
 for(const {vector} of frame.get(PROJECTIONS)??[]){
  if(!vector)continue;
  for(const f of vector.layer(ANCHOR_LAYER)){
   const p=f.properties,exact=exactStationAnchor(p,descriptor);
   if(!point(f)||!exact||!current(p)||p.atlas_visual_anchor_applied!==true)continue;
   const value={...exact,feature:p.feature,version:p.atlas_source_version,generation:descriptor.sha256};
   const prior=index.get(p.id);
   if(prior===undefined)index.set(p.id,value);
   else if(prior&&!equivalent(prior,value))index.set(p.id,null);
  }
 }
 return index;
}
function witness(f,tile,anchor){
 const p=f.properties,pt=point(f),id=objectId(p?.id);
 if(!id||!pt||!anchor||!current(p)||p.feature!==anchor.feature)return null;
 if(p.osm_version!==undefined&&(!Number.isSafeInteger(p.osm_version)||p.osm_version!==anchor.version))return null;
 const n=2**tile.z,extent=f.extent,wx=tile.worldX??tile.x,[sx,sy]=world(anchor.source);
 const placedX=wx+pt.x/extent,placedY=tile.y+pt.y/extent;
 const exactX=sx*n+Math.round((placedX-sx*n)/n)*n,exactY=sy*n;
 // Require the actual provider point to match the mapped source within one
 // native MVT quantization unit per axis. Different name/ID is not a fallback.
 if(Math.abs(placedX-exactX)*extent>1.00001||Math.abs(placedY-exactY)*extent>1.00001)return null;
 const [vx,vy]=world(anchor.visual);
 const visualX=vx*n+Math.round((exactX-vx*n)/n)*n;
 return {id,wrap:Math.floor(wx/n),x:visualX,y:vy*n,
  projection:{mapped:anchor.source.slice(),visual:anchor.visual.slice(),servedStop:anchor.stop,generation:anchor.generation,
   providerVersion:p.osm_version??null,versionVerified:p.osm_version!==undefined}};
}
export function projectProviderStationFrame(frame,camera,descriptor){
 const strip=()=>frame.get(STATIONS)?.some(x=>x.atlasSupplemental)?new Map(frame).set(STATIONS,frame.get(STATIONS).filter(x=>!x.atlasSupplemental)):frame;
 if(!descriptor||camera.zoom<12||!frame.has(STATIONS)||!frame.has(PROJECTIONS))return strip();
 const anchors=anchorIndex(frame,descriptor);
 if(!anchors.size)return strip();
 const original=frame.get(STATIONS),prepared=[],byKey=new Map(),owners=new Map(),conflicts=new Set();
 for(const item of original){
  if(!item.vector)continue;
  const tile=item.tile,n=2**tile.z;
  const rows=item.vector.layer(PROVIDER_LAYER);
  const key=tileKey(tile);
  const entry={item,tile,rows,keep:[],added:[],changed:Boolean(item.atlasSupplemental)};
  prepared.push(entry);byKey.set(key,entry);
  for(const f of rows){
   const p=f.properties,pt=point(f),id=objectId(p?.id);
   if(!pt||!id||!anchors.has(id))continue;
   const pointCopy=Math.floor(((tile.worldX??tile.x)+pt.x/f.extent)/n);
   const identity=tile.z+'/'+pointCopy+'/'+id;
   const m=witness(f,tile,anchors.get(id));
   if(!m){conflicts.add(identity);continue;}
   if(!owns(f,pt))continue;
   let bucket=owners.get(identity);
   if(!bucket){bucket=new Map();owners.set(identity,bucket);}
   // Different provider IDs (e.g. transport modes) retain their original
   // properties. Conflicting canonical duplicates of the exact full ID
   // invalidate the entire typed station rather than selecting arbitrarily.
   const full=p.id;
   if(bucket.has(full)){const old=bucket.get(full);if(old.entry!==entry||!equivalent(old.f.properties,f.properties)||old.f.id!==f.id)conflicts.add(identity);}
   else bucket.set(full,{f,entry,m});
  }
 }
 const replacements=new Map();
 for(const [identity,bucket] of owners){
  if(conflicts.has(identity))continue;
  for(const [full,r] of bucket){
   const {entry,f,m}=r,n=2**entry.tile.z;
   // Preserve the intended copy even when longitude wraps at the date line.
   // Clip geometry in the existing renderer by adding at most one ring of
   // buffered visual copies; only the canonical projected owner can label.
   const wx=Math.floor(m.x),y=Math.floor(m.y);
   if(!Number.isSafeInteger(wx)||y<0||y>=n)continue;
   // Native tile extent/zoom must support one adjacent tile ring for markers.
   const tilePixels=512*2**(camera.zoom-entry.tile.z);
   if(tilePixels<64)continue;
   const sourceWorld=Math.floor((entry.tile.worldX??entry.tile.x)/n);
   replacements.set(entry.tile.z+'/'+sourceWorld+'/'+full,{...r,wx,y});
  }
 }
 if(!replacements.size)return strip();
 // Remove old marker/label geometry and its buffered copies only when the
 // canonical source is loaded, witnessed and actually eligible for transfer.
 // Derive the source world copy from the geographic point, not the adjacent
 // tile's copy, so buffer duplicates straddling +/-180 are also removed.
 for(const e of prepared){
  for(const f of e.rows){
   const pt=point(f),n=2**e.tile.z;
   const worldCopy=pt?Math.floor(((e.tile.worldX??e.tile.x)+pt.x/f.extent)/n):0;
   const r=pt&&replacements.get(e.tile.z+'/'+worldCopy+'/'+f.properties?.id);
   if(r&&witness(f,e.tile,anchors.get(r.m.id))){e.changed=true;continue;}
   if(!e.item?.atlasSupplemental)e.keep.push(f);
  }
 }
 for(const {entry,f,m,wx,y} of replacements.values()){
  const z=entry.tile.z,n=2**z;
  // A CSS boundary buffer of 48 px exceeds the diagnostic marker radius.
  // No neighboring source tile is fetched or marked ready.
  const border=Math.min(1,48/(512*2**(camera.zoom-z)));
  const xmin=Math.floor(m.x-border),xmax=Math.floor(m.x+border),ymin=Math.max(0,Math.floor(m.y-border)),ymax=Math.min(n-1,Math.floor(m.y+border));
  for(let ty=ymin;ty<=ymax;ty++)for(let tx=xmin;tx<=xmax;tx++){
   const tile={z,x:mod(tx,n),y:ty,worldX:tx},key=tileKey(tile);
   let dest=byKey.get(key);
   if(!dest){dest={item:null,tile,keep:[],added:[],changed:true};byKey.set(key,dest);prepared.push(dest);}
   dest.changed=true;
   dest.added.push({...f,paths:[[{x:(m.x-tx)*f.extent,y:(m.y-ty)*f.extent}]],atlasStationProjection:m.projection});
  }
 }
 const projected=prepared.map(e=>!e.changed?e.item:{...(e.item??{}),tile:e.tile,vector:{layer:name=>name===PROVIDER_LAYER?[...e.keep,...e.added]:e.item?.atlasSupplemental?[]:e.item?.vector.layer(name)??[]}});
 // Raw sourceFrame/decoded caches are not changed. Both paint and hit tests
 // must consume this same immutable-per-frame derived map.
 return new Map(frame).set(STATIONS,projected);
}

// Admission boundary: when the verified visual stop is visible but its
// mapped/provider source point is in a different offscreen tile, request only
// that exact native tile in the provider's existing plan. This is needed on
// a genuinely cold view, not a cache-only fix. Retired anchor tiles are
// excluded by the current anchor plan; no global scan or unbounded fanout.
export function supplementProviderStationPlan(provider,projection,previousFrame,camera,descriptor,limit=512){
 const entries=provider?.tiles;
 if(!descriptor||!entries?.length||!projection?.tiles?.length)return entries??[];
 const z=entries[0].canonical.z,n=2**z;
 if(z<12||entries.some(t=>t.canonical.z!==z))return entries;
 const wantedAnchor=new Set(projection.tiles.flatMap(x=>x.copies.map(tileKey)));
 const copies=new Map(entries.map(x=>[x.key,{...x,copies:x.copies.slice()}]));
 const bounded=provider.revision?.bounds;
 const inBounds=([lng,lat])=>!bounded||(lng>=bounded[0]&&lng<=bounded[2]&&lat>=bounded[1]&&lat<=bounded[3]);
 for(const {tile,vector} of previousFrame.get(PROJECTIONS)??[]){
  if(!vector||!wantedAnchor.has(tileKey(tile)))continue;
  for(const f of vector.layer(ANCHOR_LAYER)){
   const pt=point(f),p=f.properties,exact=exactStationAnchor(p,descriptor);
   if(!owns(f,pt)||!exact||!current(p)||p.atlas_visual_anchor_applied!==true||!inBounds(exact.source))continue;
   const a=2**tile.z,[vx,vy]=world(exact.visual);
   const visualX=vx+Math.round(((tile.worldX??tile.x)+pt.x/f.extent)/a-vx);
   const [A,B,C,D,tx,ty]=camera.tileTransform(tile);
   const u=visualX*a-(tile.worldX??tile.x),v=vy*a-tile.y,px=A*u+C*v+tx,py=B*u+D*v+ty;
   if(px< -48||px>camera.width+48||py< -48||py>camera.height+48)continue;
   const [sx,sy]=world(exact.source),wx=Math.floor((sx+Math.round(visualX-sx))*n),y=Math.floor(sy*n),x=mod(wx,n),key=z+'/'+x+'/'+y;
   if(y<0||y>=n)continue;
   const target={z,x,y,worldX:wx},existing=copies.get(key);
   if(existing){if(!existing.copies.some(t=>tileKey(t)===tileKey(target)))existing.copies.push(target);}
   else if(copies.size<limit)copies.set(key,{key,canonical:{z,x,y},copies:[target]});
  }
 }
 return [...copies.values()];
}
