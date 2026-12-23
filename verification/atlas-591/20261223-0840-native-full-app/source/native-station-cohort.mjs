// Renderer-demand-bound native station representation lifecycle.
// Only activate for a separately qualified opt-in joined data source. Raw
// remains usable if the renderer API or the joined generation is unavailable.
// All network/data acquisition is supplied by the caller; no timer or viewport
// estimation substitutes for native current demand.
export function createNativeStationCohort({
 map, rawSource='stations', joinedSource='stations_join', originalLayers,
 warmRaw='warm-raw', warmJoined='warm-joined', makeURL, sourceOptions,
 prepareAdapter, language:initialLanguage, gate=true, record=()=>{},
 onRetired=()=>{}
}){
 const required=['setAtlasStandbyLayers','getAtlasRenderableSourceTiles','getLayersOrder'];
 if(required.some(k=>typeof map[k]!=='function'))return null;
 const originals=originalLayers.map(x=>structuredClone(x));
 const rawLayerIds=originals.map(x=>x.id),joinedLayerIds=rawLayerIds.map(id=>id+'-joined');
 if(!originals.length||new Set(rawLayerIds).size!==rawLayerIds.length||originals.some(l=>!['symbol','circle'].includes(l.type)))return null;
 if(map.getSource(joinedSource)||joinedLayerIds.some(id=>map.getLayer(id))||map.getLayer(warmJoined))return null;
 const ownedLayers=new Set();let ownedSource=false;

 const key=t=>[t.z,t.x,t.y].join('/');
 let lang=initialLanguage, phase='raw', viewEpoch=0, joinEpoch=0, serial=0, current=null, exists=false, invalid=false, qualified=new Set(), adapter=null, adapterAbort=null, closed=false, readiness=null;
 const demand=new Map();
 const event=(reason,extra={})=>record({reason,phase,viewEpoch,joinEpoch,...extra});
 const nativeTiles=(source=rawSource,symbols=false)=>map.getAtlasRenderableSourceTiles(source,symbols);
 const nativeCohort=(source=rawSource)=>[...new Map([...nativeTiles(source),...nativeTiles(source,true)].map(t=>[key(t)+'/'+t.overscaledZ+'/'+t.wrap,t])).values()];
 const currentKey=()=>viewEpoch+'/'+lang;
 function syncStandby(){
  if(!gate||closed)return;
  const inactive=exists?(phase==='joined'?rawLayerIds:joinedLayerIds.filter(id=>ownedLayers.has(id))):[];
  map.setAtlasStandbyLayers([...inactive,warmRaw,...(ownedLayers.has(warmJoined)?[warmJoined]:[])].filter(id=>map.getLayer(id)));
 }
 function paintLayer(original,id,on){
  if(!map.getLayer(id))return;
  for(const prop of original.type==='symbol'?['text-opacity','icon-opacity']:['circle-opacity','circle-stroke-opacity']){
   map.setPaintProperty(id,prop,on?(original.paint?.[prop]??1):0);
   map.setPaintProperty(id,prop+'-transition',{duration:0,delay:0});
  }
 }
 function switchRepresentation(joined){
  if(joined&&(!exists||invalid))throw Error('invalid native demand cohort');
  for(const l of originals){paintLayer(l,l.id,!joined);if(exists)paintLayer(l,l.id+'-joined',joined);}
  phase=joined?'joined':'raw';syncStandby();event('switch representation');
 }
 function cancelReadiness(){if(readiness)readiness.finish(false)}
 function retire(){
  cancelReadiness();
  if(!exists)return;
  // The prior source stays resident only until the current native call stack
  // finishes. Style removal owns tile and worker cleanup; ensure removed IDs
  // never become stale standby IDs if the next epoch reuses their names.
  event('retiring joined source');exists=false;joinEpoch++;
  for(const id of [...ownedLayers])if(map.getLayer(id))map.removeLayer(id);
  ownedLayers.clear();
  const retired=ownedSource?map.getSource(joinedSource):null;
  if(retired)map.removeSource(joinedSource);ownedSource=false;
  if(adapterAbort&&!adapterAbort.signal.aborted)adapterAbort.abort(new DOMException('obsolete joined source','AbortError'));adapterAbort=null;adapter=null;qualified=new Set();syncStandby();onRetired(retired);event('retired obsolete joined source');
 }
 function cancelCurrent(reason){
  if(!current)return;
  const p=current;current=null;if(p.cohort)p.cohort.rejected=reason;p.abort.abort(new DOMException(reason,'AbortError'));p.cancel(reason);
 }
 function invalidate(reason,t){
  if(!exists&&phase==='raw')return;
  invalid=true;event(reason,{t});cancelCurrent(reason);
  if(phase==='joined')switchRepresentation(false);
  const retired=joinEpoch;queueMicrotask(()=>{if(!closed&&phase==='raw'&&joinEpoch===retired)retire()});
 }
 function onMove(){
  viewEpoch++;
  // Previous viewport demand must not accumulate across rapid drag or return.
  demand.clear();
  if(current)cancelCurrent('current camera changed');
  if(exists&&phase==='raw')invalidate('staging viewport changed');
 }
 function onPlacement(){
  if(closed)return;
  if(exists){const outside=nativeCohort().find(t=>!qualified.has(key(t)));if(outside)invalidate('retained native cohort outside qualified set',outside);}
  syncStandby();
 }
 map.on('movestart',onMove);map.on('atlasbeforeplacement',onPlacement);
 function admit({which,generation,language,tile}){
  if(closed||language!==lang)throw new DOMException('obsolete projection language','AbortError');
  if(which==='joined'&&Number(generation)!==joinEpoch)throw new DOMException('obsolete projection source epoch','AbortError');
  if(which==='raw'){
   if(!demand.has(currentKey()))demand.set(currentKey(),new Map());
   demand.get(currentKey()).set(key(tile),{z:tile.z,x:tile.x,y:tile.y});
  }
  if(which==='joined'&&invalid)return false;
  if(exists&&!qualified.has(key(tile))){
   invalidate('request admission outside qualified set',tile);
   if(which==='joined')return false;
  }
  return true;
 }
 function verifyResponse({which,generation,language}){
  if(closed||language!==lang||which==='joined'&&Number(generation)!==joinEpoch)throw new DOMException('obsolete projection response','AbortError');
  return !(which==='joined'&&invalid);
 }
 function warm(id,source){return {id,type:'circle',source,'source-layer':sourceOptions.sourceLayer,paint:{'circle-radius':1,'circle-opacity':0,'circle-stroke-opacity':0}}}
 async function prepareSource(request){
  // Assign adapter only after removing old state; otherwise retirement can
  // clear a newly prepared adapter. Avoid resurrecting an obsolete source.
  retire();
  if(!isCurrent(request))return false;
  if(map.getSource(joinedSource)||joinedLayerIds.some(id=>map.getLayer(id))||map.getLayer(warmJoined))throw Error('joined IDs already in use');
  invalid=false;qualified=request.qualified;adapter=request.adapter;adapterAbort=request.abort;
  joinEpoch++;exists=true;
  map.addSource(joinedSource,{...sourceOptions.vector,tiles:[makeURL(lang,'joined',joinEpoch)]});ownedSource=Boolean(map.getSource(joinedSource));if(!ownedSource)throw Error('joined source was not installed');
  for(const l of originals){
   const copy=structuredClone(l);copy.id=l.id+'-joined';copy.source=joinedSource;
   copy.paint={...copy.paint};for(const p of copy.type==='symbol'?['text-opacity','icon-opacity']:['circle-opacity','circle-stroke-opacity']){copy.paint[p]=0;copy.paint[p+'-transition']={duration:0,delay:0};}
   // Same relative order as the raw representation, not appended atop
   // unrelated labels. A hidden original stays hidden in the joined copy.
   const order=map.getLayersOrder(),index=order.indexOf(l.id),before=index>=0?order[index+1]:undefined;
   map.addLayer(copy,before);if(!map.getLayer(copy.id))throw Error('joined layer was not installed: '+copy.id);ownedLayers.add(copy.id);
  }
  map.addLayer(warm(warmJoined,joinedSource));if(!map.getLayer(warmJoined))throw Error('joined warm layer was not installed');ownedLayers.add(warmJoined);syncStandby();
  const epoch=joinEpoch;
  return new Promise(resolve=>{
   const finish=ok=>{map.off('render',check);map.off('idle',check);if(readiness?.finish===finish)readiness=null;resolve(ok)};
   const check=()=>{
    if(!isCurrent(request)||epoch!==joinEpoch||!exists||invalid){finish(false);return;}
    const observed=nativeCohort(joinedSource);
    if(map.isSourceLoaded(joinedSource)&&observed.length&&observed.every(t=>qualified.has(key(t))))finish(true);
   };
   readiness={finish};map.on('render',check);map.on('idle',check);
  });
 }
 function isCurrent(request){return !closed&&current===request&&request.viewEpoch===viewEpoch&&request.lang===lang;}
 async function execute(request){
  const actual=nativeCohort(),requested=[...(demand.get(currentKey())?.values()??[])];
  const needed=[...new Map([...actual,...requested].map(t=>[key(t),{z:t.z,x:t.x,y:t.y}])).values()];
  if(!needed.length||!actual.length)return false;
  const levels=[...new Set(needed.map(t=>t.z))].filter(z=>z>=12).sort((a,b)=>b-a);
  const cohortRecord={actual,requested,levels,serial:request.serial};
  request.cohort=cohortRecord;event('cohort request',{cohort:cohortRecord});
  try{
   request.adapter=await prepareAdapter({lang:request.lang,needed,levels,signal:request.abort.signal});
   if(!isCurrent(request))return false;
   await Promise.all(needed.map(t=>request.adapter.tile(t)));
  }catch(error){cohortRecord.rejected=String(error);return false}
  if(!isCurrent(request)){cohortRecord.rejected='current camera or language changed';return false;}
  request.qualified=new Set(needed.map(key));
  let nativeReady=false;
  try{nativeReady=await prepareSource(request)}catch(error){
   cohortRecord.rejected=String(error);if(isCurrent(request)){if(phase!=='raw')switchRepresentation(false);retire();}return false;
  }
  if(!isCurrent(request))return false;
  if(!nativeReady){cohortRecord.rejected='native join admission changed';if(phase!=='raw')switchRepresentation(false);retire();return false;}
  switchRepresentation(true);return true;
 }
 function promote(){
  if(closed)return Promise.resolve(false);
  if(current&&current.viewEpoch===viewEpoch&&current.lang===lang)return current.promise;
  if(phase==='joined'&&exists&&!invalid)return Promise.resolve(true);
  cancelCurrent('superseded');
  let cancel;
  const canceled=new Promise(resolve=>cancel=(reason)=>{event('promotion canceled',{cause:reason});resolve(false);});
  const request={serial:++serial,viewEpoch,lang,cancel,abort:new AbortController()};current=request;
  request.promise=Promise.race([execute(request),canceled]).then(ok=>{if(!ok&&!request.abort.signal.aborted)request.abort.abort(new DOMException('unqualified joined source','AbortError'));return ok;}).finally(()=>{if(current===request)current=null;});
  return request.promise;
 }
 function setLanguage(next){
  if(next===lang)return;
  cancelCurrent('language changed');viewEpoch++;demand.clear();
  if(phase==='joined')switchRepresentation(false);
  retire();lang=next;invalid=false;
  map.getSource(rawSource).setTiles([makeURL(lang,'raw',0)]);
 }
 function close(){
  if(closed)return;
  cancelCurrent('closed');cancelReadiness();
  if(phase==='joined')switchRepresentation(false);
  retire();closed=true;map.off('movestart',onMove);map.off('atlasbeforeplacement',onPlacement);
  if(gate)map.setAtlasStandbyLayers([]);
  demand.clear();
 }
 return {admit,verifyResponse,promote,setLanguage,close,nativeTiles,nativeCohort,
  get phase(){return phase},get language(){return lang},get epoch(){return joinEpoch},get viewEpoch(){return viewEpoch},get exists(){return exists},get adapter(){return adapter},get activeLayers(){return phase==='joined'?joinedLayerIds:rawLayerIds},get pending(){return Boolean(current)},
  get qualifiedCount(){return qualified.size},get demandCount(){return demand.get(currentKey())?.size??0}};
}
