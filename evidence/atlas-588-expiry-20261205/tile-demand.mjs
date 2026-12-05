// Experimental lifetime model: pool consumers are per vector read generation.
// Losing one generation must not cancel a shared read or clear a successor's controller.
export function createTileDemand(){
  const active=new Map();
  const owners=new WeakMap();
  const latest=new WeakMap();
  const evictedTiles=new WeakSet();
  const expired=AbortSignal.abort(new DOMException('Tile demand ended','AbortError'));
  let sequence=0;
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
  function signalFor(params,workerSignal){
    if(!Object.hasOwn(params,'atlasTileDemand'))return workerSignal;
    const local=active.get(params.atlasTileDemand)?.provider.signal;
    if(!local)return expired;
    return workerSignal?AbortSignal.any([local,workerSignal]):local;
  }
  return {begin,attach,current,finish,retire,evict,evicted,signalFor,activeCount:()=>active.size};
}
