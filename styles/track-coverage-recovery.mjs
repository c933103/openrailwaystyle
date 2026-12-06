// Track counts are still drawable when one input fails. Recover only the
// canonical derived tile with that evidence, not the source or its raw halo.
const sourceId='trackCounts', delay=5000, recordCap=96;
const keyOf=({z,x,y})=>z+'/'+x+'/'+y;
const activeTile=tile=>tile&&!tile.aborted&&['loading','reloading','expired'].includes(tile.state);

export function createTrackCoverageRecovery(getMap,{
  now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout,
  foreground=()=>globalThis.document?.visibilityState!=='hidden'&&globalThis.navigator?.onLine!==false,
}={}){
  let source, timer=null, deadline=Infinity, disposed=false;
  const records=new Map();
  function stop(){
    if(timer!==null)clearTimer(timer);
    timer=null;deadline=Infinity;
  }
  function matchSource(map){
    const current=map?.getSource(sourceId);
    if(current!==source){stop();records.clear();source=current;}
    return current;
  }
  function screenContains(map,c){
    const b=map.getBounds?.();
    if(!b)return false;
    const n=2**c.z, latitude=y=>180/Math.PI*Math.atan(Math.sinh(Math.PI*(1-2*y/n)));
    if(latitude(c.y)<b.getSouth()||latitude(c.y+1)>b.getNorth())return false;
    const west=b.getWest(), east=b.getEast(), delta=east-west;
    if(!Number.isFinite(delta))return false;
    if(delta>=360)return true;
    const width=(delta%360+360)%360, start=(west%360+360)%360, left=c.x/n*360-180;
    return Math.ceil((start-left-360/n)/360)<=Math.floor((start+width-left)/360);
  }
  function wake(){
    if(disposed)return;
    const map=getMap(), current=matchSource(map);
    if(!current||!records.size||!foreground()||map.isMoving?.()||typeof map.refreshTiles!=='function'){stop();return;}
    const manager=map.style?.tileManagers?.[sourceId];
    if(manager?.getSource?.()!==current||!manager.getIds||!manager.getRenderableIds||!manager.getTileByID){stop();return;}
    let visible, busy;
    try{
      busy=new Set(manager.getIds().map(id=>manager.getTileByID(id)).filter(activeTile)
        .map(tile=>tile.tileID?.canonical).filter(Boolean).map(keyOf));
      visible=new Set(manager.getRenderableIds().map(id=>manager.getTileByID(id))
        .filter(tile=>tile?.state==='loaded'&&!tile.aborted)
        .map(tile=>tile.tileID?.canonical).filter(c=>c&&screenContains(map,c)).map(keyOf));
    }catch{stop();return;} // Style changed during adoption; wait for its next event.
    const time=now(), coordinates=[];let due=Infinity;
    for(const [key,record] of records){
      if(record.spent||!visible.has(key)||busy.has(key))continue;
      if(record.due>time){due=Math.min(due,record.due);continue;}
      record.spent=true;coordinates.push(record.canonical);
    }
    if(coordinates.length){
      try{map.refreshTiles(sourceId,coordinates);}catch{/* A replaced source is not retried. */}
    }
    if(due===deadline)return;
    stop();
    if(Number.isFinite(due)){
      deadline=due;
      timer=setTimer(()=>{timer=null;deadline=Infinity;wake();},Math.max(0,due-now()));
    }
  }
  function observe(owner,url,coverage){
    if(disposed||!owner||owner!==matchSource(getMap()))return;
    const m=/^atlastracks:\/\/14\/(\d+)\/(\d+)$/.exec(url);
    if(!m)return;
    const canonical={z:14,x:Number(m[1]),y:Number(m[2])},key=keyOf(canonical);
    if(canonical.x>=16384||canonical.y>=16384)return;
    if(coverage!=='retryable-partial')records.delete(key);
    else if(!records.has(key)){
      records.set(key,{canonical,due:now()+delay,spent:false});
      if(records.size>recordCap)records.delete(records.keys().next().value);
    }
    // The renderer announces loaded/idle after it adopts these bytes. Do not
    // refresh synchronously from its protocol response or race the decoder.
  }
  // The renderer receives the regular registered callback. Only the track
  // result needs observation; never bypass the shared registrar or wrap
  // unrelated protocols/cancellation.
  const forward=register=>(scheme,handler)=>register(scheme,scheme==='atlastracks'?async(params,controller)=>{
    const owner=getMap()?.getSource(sourceId);
    const result=await handler(params,controller);
    controller.signal.throwIfAborted();
    observe(owner,params.url,result.atlasCoverage);
    return result;
  }:handler);
  return {observe,forward,wake,dispose(){disposed=true;stop();records.clear();}};
}
