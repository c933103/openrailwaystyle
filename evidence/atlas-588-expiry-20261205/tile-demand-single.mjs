// Experiment: bridge only a serializable lease ID through the renderer actor.
// Keep the actual cancellation source in the same thread as the request pool.
export function createTileDemand(){
  const active=new Map();
  const owners=new WeakMap();
  const evictedTiles=new WeakSet();
  const expired=AbortSignal.abort(new DOMException('Tile demand ended','AbortError'));
  let sequence=0;
  function begin(tile){
    if(owners.has(tile))throw new Error('Tile demand is already registered');
    const id=++sequence;
    const controller=new AbortController();
    const request={atlasTileDemand:id};
    owners.set(tile,id);
    active.set(id,controller);
    return request;
  }
  function finish(tile,{atlasTileDemand:id}){
    if(owners.get(tile)!==id)return false;
    owners.delete(tile);
    active.delete(id);
    return true;
  }
  function retire(tile){
    const id=owners.get(tile);
    const view=active.get(id);
    if(!view)return false;
    finish(tile,{atlasTileDemand:id});
    view.abort(expired.reason);
    return true;
  }
  function evict(tile){
    evictedTiles.add(tile);
    return retire(tile);
  }
  function evicted(tile){return evictedTiles.has(tile);}
  function signalFor(params,workerSignal){
    if(!Object.hasOwn(params,'atlasTileDemand'))return workerSignal;
    const local=active.get(params.atlasTileDemand)?.signal;
    if(!local)return expired;
    return workerSignal?AbortSignal.any([local,workerSignal]):local;
  }
  return {begin,finish,retire,evict,evicted,signalFor,activeCount:()=>active.size};
}
