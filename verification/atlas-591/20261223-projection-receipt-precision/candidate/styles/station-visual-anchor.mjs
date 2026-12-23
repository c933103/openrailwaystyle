// Decode exact visual and inspection points only for the Atlas-owned,
// generation-bound station overlay. No nearest-track or provider-ID guess.
const digest=/^[a-f0-9]{64}$/;
const typed=/^(node|way|relation)-[1-9][0-9]*$/;
const stop=/^node-[1-9][0-9]*$/;
const geo=(lon,lat)=>Number.isFinite(lon)&&Number.isFinite(lat)&&Math.abs(lon)<=180&&Math.abs(lat)<=85.0511287798066;
export function stationVisualDescriptor(manifest){
 const d=manifest?.stationAnchorProjection;
 return d?.schema===1&&Number.isSafeInteger(d.count)&&d.count>0&&d.count<=manifest.stations&&
   typeof d.assembly==='string'&&d.assembly&&d.assembly===manifest.extract?.index&&
   digest.test(d.stationSha256??'')&&digest.test(d.sha256??'')?d:null;
}
export function sourcePoint(properties){
 const p=properties;
 return typed.test(p?.id??'')&&Number.isSafeInteger(p.atlas_source_version)&&p.atlas_source_version>0&&
   stop.test(p.atlas_served_stop??'')&&geo(p.atlas_source_lon,p.atlas_source_lat)?
   [p.atlas_source_lon,p.atlas_source_lat]:null;
}
export function exactStationAnchor(properties,descriptor){
 const p=properties,source=sourcePoint(p);
 if(!source||!descriptor||p.atlas_anchor_snapshot!==descriptor.stationSha256||p.atlas_anchor_generation!==descriptor.sha256||
   !geo(p.atlas_anchor_lon,p.atlas_anchor_lat))return null;
 return {source,visual:[p.atlas_anchor_lon,p.atlas_anchor_lat],stop:p.atlas_served_stop};
}
// Use only on the decoded Atlas stationworld protocol's station-point layer.
// Antimeridian buffer copies must stay in the same local tile copy as the
// native tile geometry. Missing/malformed binding keeps the mapped source
// point when a complete source witness exists, otherwise the native point.
export function exactStationTileGeometry(feature,tile,descriptor){
 if(feature.type!==1||feature.paths.length!==1||feature.paths[0].length!==1)return feature;
 const p=feature.properties;
 const exact=exactStationAnchor(p,descriptor);
 const coordinate=exact?.visual??sourcePoint(p);
 if(!coordinate)return feature;
 const [lon,lat]=coordinate,n=2**tile.z,extent=feature.extent;
 if(!Number.isSafeInteger(tile.z)||tile.z<0||tile.z>26||!Number.isSafeInteger(tile.x)||!Number.isSafeInteger(tile.y)||tile.x<0||tile.x>=n||tile.y<0||tile.y>=n||!Number.isFinite(extent)||extent<=0)return feature;
 const gx=(lon+180)/360*n,gy=(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n;
 const old=feature.paths[0][0],rawX=(gx-tile.x)*extent,rawY=(gy-tile.y)*extent;
 const x=rawX+Math.round((old.x-rawX)/(n*extent))*n*extent;
 // A stale visual tile which moved across a boundary cannot manufacture a
 // missing source tile; reject a coordinate implausibly outside this copy.
 if(x<-extent/16||x>extent*17/16||rawY<-extent/16||rawY>extent*17/16)return exact?feature:{...feature,paths:[]};
 return {...feature,paths:[[{x,y:rawY}]]};
}
export function stationInspectionInfo(hit){
 const p=hit?.properties, layer=hit?.sourceLayer??hit?.layer?.['source-layer'];
 if(hit?.source!=='stationWorld'||layer!=='atlas_station_points'||hit?.geometry?.type!=='Point')return null;
 const mapped=sourcePoint(p);
 if(!mapped)return null;
 // The marker status is created only by the validated projection decoder.
 const applied=p.atlas_visual_anchor_applied===true&&digest.test(p.atlas_anchor_snapshot??'')&&
  digest.test(p.atlas_anchor_generation??'')&&geo(p.atlas_anchor_lon,p.atlas_anchor_lat);
 return {mapped,marker:applied?[p.atlas_anchor_lon,p.atlas_anchor_lat]:mapped,applied,stop:applied?p.atlas_served_stop:null};
}
export function stationInspectionPoint(hit){
 // Never mutate hit geometry: renderer switching, pan restoration and
 // selection stay associated with the actually drawn point.
 return stationInspectionInfo(hit)?.mapped??hit?.geometry?.coordinates;
}
