// Opt-in native station circle draw ownership. No station/city coordinates.
// Authoritative higher canonical zoom owns only the same typed provider record
// when both its real draw run and its ancestor are simultaneously renderable.
export function atlasStationCircleLayer(layer){
 return !!layer&&layer.type==="circle"&&
 ((layer.id==="station-stations-dots"&&layer.source==="stations")||
  (layer.id==="station-stations-dots-joined"&&layer.source==="stations_join"))&&
 layer.sourceLayer==="standard_railway_text_stations";
}
export function atlasCircleDescendant(parent,child){
 const p=parent.canonical,c=child.canonical,d=c.z-p.z;
 return d>0&&parent.wrap===child.wrap&&Math.floor(c.x/2**d)===p.x&&Math.floor(c.y/2**d)===p.y;
}
const atlasCircleOwnerCache=new WeakMap();
export function atlasCircleOwnership(tm,layer,coords){
 if(!atlasStationCircleLayer(layer)||!coords?.length)return null;
 const levels=new Set(coords.map(t=>t.canonical.z));
 let cache=atlasCircleOwnerCache.get(tm);
 if(levels.size<2){cache?.delete(layer.id);return null;} // same-level native point ownership unchanged
 if(!cache)atlasCircleOwnerCache.set(tm,cache=new Map());
 const snapshot=coords.map(coord=>({coord,runs:tm.getTile(coord)?.getBucket(layer)?._atlasCircleRuns})).sort((a,b)=>a.coord.key.localeCompare(b.coord.key));
 const prior=cache.get(layer.id);
 if(prior&&prior.snapshot.length===snapshot.length&&snapshot.every((e,i)=>e.coord.key===prior.snapshot[i].coord.key&&e.runs===prior.snapshot[i].runs))return prior.hidden;
 const byRecord=new Map(),hidden=new Map();
 for(const {coord,runs} of snapshot){
  for(const run of runs??[]){
   const [identity,featureIndex,start,length]=run;
   if(typeof identity!=="string"||!Number.isSafeInteger(featureIndex)||!Number.isSafeInteger(start)||!Number.isSafeInteger(length)||length<=0)continue;
   const entries=byRecord.get(identity)??[];
   entries.push({coord,featureIndex,start,length});byRecord.set(identity,entries);
  }
 }
 for(const entries of byRecord.values()){
  if(entries.length<2)continue;
  for(const entry of entries){
   if(!entries.some(other=>atlasCircleDescendant(entry.coord,other.coord)))continue;
   let h=hidden.get(entry.coord.key);if(!h){h={ranges:[],features:new Set()};hidden.set(entry.coord.key,h)}
   h.ranges.push([entry.start,entry.start+entry.length]);h.features.add(entry.featureIndex);
  }
 }
 for(const h of hidden.values())h.ranges.sort((a,b)=>a[0]-b[0]);
 const value=hidden.size?hidden:null;cache.set(layer.id,{snapshot,hidden:value});return value;
}
export function atlasCircleSegments(segments,ranges){
 if(!ranges?.length)return segments;
 const result=[];
 for(const segment of segments){
  const start=segment.primitiveOffset,end=start+segment.primitiveLength;
  let cursor=start,changed=false;
  for(const [a,b] of ranges){
   if(b<=cursor)continue;
   if(a>=end)break;
   // Every run is emitted atomically in a native segment. Refuse an invalid
   // cross-segment range rather than draw partial circle triangles.
   if(a<start||b>end)throw Error("Atlas circle run crosses native segment");
   changed=true;
   if(a>cursor){segment.vaos??={};result.push({...segment,primitiveOffset:cursor,primitiveLength:a-cursor,vaos:segment.vaos})}
   cursor=Math.max(cursor,b);
  }
  if(!changed){result.push(segment);continue}
  if(cursor<end){segment.vaos??={};result.push({...segment,primitiveOffset:cursor,primitiveLength:end-cursor,vaos:segment.vaos})}
 }
 return result;
}
