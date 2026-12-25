// The pinned immediate predecessor's local tracker body; the shared upgrade edits
// can reconstruct the published predecessor from current bytes for offline tests.
import {MAPLIBRE_ATLAS5_HANDOFF_EDITS} from '../../styles/map-controls.mjs';

const atlas5Tracker=(function createMapLibreTileDemand(){
  const active=new Map();
  const owners=new WeakMap();
  const latest=new WeakMap();
  const entries=new WeakMap();
  const evictedTiles=new WeakSet();
  const expired=AbortSignal.abort(new DOMException('Tile demand ended','AbortError'));
  let sequence=0;
  // Invocations can settle transformRequest out of order. Keep the order
  // before any await, independently of admitted/queued worker reads.
  function enter(tile){const token={};entries.set(tile,token);return token;}
  function entryCurrent(tile,token){return entries.get(tile)===token && !evictedTiles.has(tile);}
  function begin(tile){
    const id=++sequence;
    const controller=new AbortController();
    if(!owners.has(tile))owners.set(tile,new Set());
    owners.get(tile).add(id);
    active.set(id,{provider:controller,native:null});
    latest.set(tile,id);
    return {atlasTileDemand:id};
  }
  function attach({atlasTileDemand:id},native){
    const item=active.get(id);
    if(!item)throw new Error("Missing tile generation");
    item.native=native;
  }
  function current(tile,{atlasTileDemand:id}){return latest.get(tile)===id && !evictedTiles.has(tile);}
  function finish(tile,{atlasTileDemand:id}){
    const ids=owners.get(tile);
    if(!ids?.delete(id))return false;
    if(ids.size===0)owners.delete(tile);
    active.delete(id);
    return true;
  }
  function retire(tile){
    const ids=owners.get(tile);
    latest.delete(tile);
    entries.delete(tile);
    if(!ids?.size)return false;
    for(const id of [...ids]){
      const entry=active.get(id);
      finish(tile,{atlasTileDemand:id});
      entry?.native?.abort(expired.reason);
      entry?.provider.abort(expired.reason);
    }
    return true;
  }
  function evict(tile){evictedTiles.add(tile);return retire(tile);}
  function evicted(tile){return evictedTiles.has(tile);}
  function tracks(url){return url.startsWith('atlasrail://')||url.startsWith('atlastext://');}
  // The provider never sees an already-obsolete renderer lease. A worker
  // cancelling one of its reads does not retire the whole tile generation.
  async function read(params,workerController,delegate){
    if(!Object.hasOwn(params,'atlasTileDemand'))return delegate(params,workerController);
    const local=active.get(params.atlasTileDemand)?.provider.signal??expired;
    local.throwIfAborted();
    const worker=workerController.signal;
    worker.throwIfAborted();
    if(typeof AbortSignal.any==='function')return delegate(params,{signal:AbortSignal.any([local,worker])});
    const controller=new AbortController();
    const abortLocal=()=>controller.abort(local.reason), abortWorker=()=>controller.abort(worker.reason);
    local.addEventListener('abort',abortLocal,{once:true});worker.addEventListener('abort',abortWorker,{once:true});
    try{return await delegate(params,controller);}
    finally{local.removeEventListener('abort',abortLocal);worker.removeEventListener('abort',abortWorker);}
  }
  return {tracks,read,enter,entryCurrent,begin,attach,current,finish,retire,evict,evicted};
});

export function buildAtlas5Text(current){
  const begin='const atlasTileDemand=(',end=')();function B()';
  const startAt=current.indexOf(begin),endAt=current.indexOf(end,startAt+begin.length);
  if(startAt<0||endAt<0||current.split(begin).length!==2||current.split(end).length!==2)
    throw new Error('Unexpected current MapLibre demand tracker');
  let result=current.slice(0,startAt+begin.length)+atlas5Tracker+current.slice(endAt);
  for(const [before,after] of MAPLIBRE_ATLAS5_HANDOFF_EDITS){
    if(result.split(after).length!==2)throw new Error('Unexpected current MapLibre request route');
    result=result.replace(after,()=>before);
  }
  return result;
}
