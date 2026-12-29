// Recover only the visible canonical tiles whose evidence was missing.
// Track badges and the three detailed rail views have independent sources.
const recordCap=96;
const counts={sourceId:'trackCounts',scheme:'atlastracks'};
const detail=[
  {sourceId:'railway',scheme:'atlasrail'},
  {sourceId:'ownerRail',scheme:'atlasowner'},
  {sourceId:'axleRail',scheme:'atlasaxle'},
];
const keyOf=({z,x,y})=>z+'/'+x+'/'+y;
const activeTile=tile=>tile&&!tile.aborted&&['loading','reloading','expired'].includes(tile.state);

export function createTrackCoverageRecovery(getMap,options={}){
  const [tracks,...rail]=(options.railEvidence?[counts,...detail]:[counts])
    .map(source=>recoverSource(getMap,source,options));
  return {
    observe:tracks.observe,
    forward:register=>rail.reduce((forward,r)=>r.forward(forward),tracks.forward(register)),
    wake(){tracks.wake();for(const r of rail)r.wake();},
    dispose(){tracks.dispose();for(const r of rail)r.dispose();},
  };
}

function recoverSource(getMap,{sourceId,scheme},{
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
  async function recheckSpeed(key,record){
    try{
      if(!await record.speedRecheck.ready())return;
    }catch{return;}
    if(disposed||records.get(key)!==record)return;
    // Recheck visibility, source identity and tile adoption after the read.
    delete record.speedRecheck;
    record.spent=false;
    wake();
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
      record.spent=true;
      if(record.speedRecheck)void recheckSpeed(key,record);
      else coordinates.push(record.canonical);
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
  function observe(owner,url,coverage,speedRecheck){
    if(disposed||!owner||owner!==matchSource(getMap()))return;
    const track=scheme==='atlastracks';
    const m=track?/^atlastracks:\/\/(14)\/(\d+)\/(\d+)$/.exec(url)
      :/\/railway_line_high\/(\d+)\/(\d+)\/(\d+)(?:\.[a-z.]+)?(?:[?#].*)?$/i.exec(url);
    if(!m)return;
    const canonical={z:Number(m[1]),x:Number(m[2]),y:Number(m[3])},key=keyOf(canonical);
    if(canonical.z>22||canonical.x>=2**canonical.z||canonical.y>=2**canonical.z)return;
    if(track?coverage!=='retryable-partial':!speedRecheck)records.delete(key);
    else if(!records.has(key)){
      records.set(key,{canonical,due:now()+(track?5000:speedRecheck.delay),spent:false,speedRecheck});
      if(records.size>recordCap)records.delete(records.keys().next().value);
    }
    // The renderer announces loaded/idle after it adopts these bytes. Do not
    // refresh synchronously from its protocol response or race the decoder.
  }
  // Preserve protocol cancellation and strip application-only callbacks
  // before the renderer transfers a result to its worker.
  const forward=register=>(id,handler)=>register(id,id===scheme?async(params,controller)=>{
    const owner=getMap()?.getSource(sourceId);
    const result=await handler(params,controller);
    controller.signal.throwIfAborted();
    observe(owner,params.url,result.atlasCoverage,result.speedRecheck);
    if(!result.speedRecheck)return result;
    const {speedRecheck,...response}=result;
    return response;
  }:handler);
  return {observe,forward,wake,dispose(){disposed=true;stop();records.clear();}};
}
