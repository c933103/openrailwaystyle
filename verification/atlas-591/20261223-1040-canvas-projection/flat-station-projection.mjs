// Evidence candidate: the Canvas viewport, not a provider request or timer,
// owns projection admission. The raw queue remains authoritative for fallback.
import {prepareStationProjectionReader} from './projection/styles/station-projection-loader.mjs';
import {createProviderAnchorTiles} from './provider-anchor-tiles.mjs';
import {flatVectorTile,createFlatVectorLayerCache} from './site/flat-vector.mjs';
import {flatTileURL} from './site/flat-source-loader.mjs';
const key=t=>[t.z,t.x,t.y].join('/');
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
export function createCanvasStationProjection({binding,root,canonicalRoot,protocols,eligible=()=>false,settingsKey=()=>'',record=()=>{},fetcher=fetch,maxTiles=64}={}){
 let current=null,closed=false;
 const cache=createFlatVectorLayerCache();
 const report=(reason,extra={})=>record({reason,...extra});
 function retire(reason){
  const old=current;current=null;if(!old)return;
  old.controller.abort();for(const v of old.owned??[])v.release();
  report('canvas-retire',{cause:reason});
 }
 function frame({camera,plan,entries,failed,changed}){
  if(closed||!binding||!eligible(camera)||!plan||!plan.tiles.length||plan.tiles.length>maxTiles||failed||plan.revision.type!=='vector'||plan.revision.tiles.length!==1||
   !/^atlasstation:\/\/[^/]+\/https:\/\/openrailwaymap\.app\/standard_railway_text_stations\//.test(plan.revision.tiles[0])){
   retire('ineligible or incomplete raw source');return entries;
  }
  const raw=new Map(entries.map(e=>[key(e.tile),e]));
  const ids=plan.tiles.map(p=>p.key).sort();
  if(ids.some(id=>!raw.has(id)||!raw.get(id).rawBytes)||plan.tiles.some(p=>p.canonical.z<12||p.canonical.z>18)){
   retire('raw cohort pending');return entries;
  }
  const signature=[plan.revision,settingsKey(),...ids.flatMap(id=>[id,raw.get(id).vector])];
  if(current&&!same(current.signature,signature))retire('current view or raw revision changed');
  if(current){
   if(!current.vectors)return entries;
   return entries.map(e=>({...e,vector:current.vectors.get(key(e.tile))}));
  }
  const controller=new AbortController(),job={signature,controller,vectors:null};
  current=job;
  // Keep failures fixed within one attempt; a donor/lookup that fails once
  // cannot later succeed on only half of a moved pair.
  const reads=new Map(),lookups=new Map();
  function once(map,k,fn){if(!map.has(k))map.set(k,Promise.resolve().then(fn));return map.get(k)}
  report('canvas-qualifying',{tiles:ids});
  void (async()=>{
   const validated=await prepareStationProjectionReader({root,canonicalRoot,receipt:binding.receipt,canonicalBinding:binding.canonicalBinding,
    fetcher,signal:controller.signal,detailPrecision:true});
   if(!validated)throw Error('publication-bound station projection unavailable');
   const readRaw=t=>once(reads,key(t),async()=>{
    controller.signal.throwIfAborted();
    if(raw.has(key(t)))return raw.get(key(t)).rawBytes;
    report('canvas-off-view-donor',{tile:key(t)});
    const r=await protocols.read({url:flatTileURL(plan.revision,t),type:'arrayBuffer'},controller);
    controller.signal.throwIfAborted();if(r?.data==null)throw Error('missing donor');return r.data;
   });
   const readJoin=(z,x,y)=>once(lookups,key({z,x,y}),()=>validated.readJoin(z,x,y,controller.signal));
   const adapter=createProviderAnchorTiles({descriptor:validated.descriptor,readRaw,readJoin,cohortZooms:[...new Set(plan.tiles.map(p=>p.canonical.z))]});
   // Bounded independent tiles; exact renderer request footprint, including
   // wrapped copies, is known before this projection activates.
   const bytes=await Promise.all(plan.tiles.map(async p=>[p.key,await adapter.tile(p.canonical)]));
   controller.signal.throwIfAborted();if(current!==job)return;
   const vectors=new Map(),owned=[];
   for(const [id,b] of bytes){
    const original=raw.get(id);
    if(b===original.rawBytes)vectors.set(id,original.vector);
    else {const vector=flatVectorTile(b,cache);vectors.set(id,vector);owned.push(vector);}
   }
   job.vectors=vectors;job.owned=owned;report('canvas-promoted',{tiles:ids,changedTiles:owned.length});changed();
  })().catch(e=>{
   if(current!==job||controller.signal.aborted)return;
   report('canvas-hold',{error:String(e.message??e)}); // one attempt per exact cohort
  });
  return entries;
 }
 return {frame,close(){closed=true;retire('closed')},retry(){if(!closed)retire('network retry')}};
}
