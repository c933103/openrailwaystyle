// Candidate integration, disabled unless build supplies qualified publication binding.
// Keeps map source/layer, provider admission, placement, and inspector ownership together.
import {createNativeStationCohort} from './source/native-station-cohort.mjs';
import {prepareStationProjectionReader} from './projection/styles/station-projection-loader.mjs';
import {createProviderAnchorTiles} from './provider-anchor-tiles.mjs';
const RAW='stations',JOIN='stations_join',LAYER='standard_railway_text_stations',WARM='atlas-projection-raw-demand',WARMJOIN='atlas-projection-joined-demand';
const SCHEME='atlasstationjoin',ROOT='https://openrailwaymap.app';
const tilePath=/^\/standard_railway_text_stations\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/;
const joinedPath=/^atlasstationjoin:\/\/([^/]+)\/(\d+)\/(\d+)\/(\d+)\/(\d+)$/;
function parseRaw(params){if(params.type==='json')return null;const m=/^atlasstation:\/\/([^/]+)\/(https:\/\/.+)$/.exec(params.url??'');if(!m)return null;try{const u=new URL(m[2]);const key=tilePath.exec(u.pathname);if(u.origin!==ROOT||u.username||u.password||u.hash||!key)return null;const [z,x,y]=key.slice(1).map(Number);if(z>18||x>=2**z||y>=2**z)return null;return {which:'raw',generation:0,language:m[1],tile:{z,x,y}}}catch{return null}}
const makeURL=(language,which,gen)=>which==='joined'?`${SCHEME}://${language}/${gen}/{z}/{x}/{y}`:null;
const abort=msg=>new DOMException(msg,'AbortError');
export function createAppStationProjection({binding, root, canonicalRoot, fetcher=fetch, enabled=()=>false, language=()=>'', settingsKey=()=>'', record=()=>{}}={}){
 let scheduled=false,map=null,life=null,rawHandler=null,rawTemplate=null,rawIds=new Set(),joinedIds=new Set(),styleSource=null,lastKey=null,attemptKey=null,blockedCameraKey=null,activeAbort=null,closed=false,setupSerial=0;
 function log(reason,data={}){record({reason,...data})}
 function eligible(){return !closed&&binding&&map&&enabled()&&map.getZoom()>=12&&map.getProjection?.()?.type==='mercator'&&['setAtlasStandbyLayers','getAtlasRenderableSourceTiles'].every(k=>typeof map[k]==='function')}
 const failedRaw=new Set();
 const cameraKey=()=>JSON.stringify([map.getZoom(),map.getCenter().lng,map.getCenter().lat,map.getBearing(),map.getPitch(),language(),settingsKey()]);
 const canonicalID=id=>joinedIds.has(id)?id.slice(0,-7):id;
 function activeLayerIDs(ids){const seen=new Set(),out=[];for(const id of ids){const original=canonicalID(id);const actual=rawIds.has(original)&&life?.phase==='joined'?original+'-joined':original;if(seen.has(actual)||!map?.getLayer(actual))continue;seen.add(actual);out.push(actual)}return out;}
 function activeLayers(layers){const list=Array.from(layers??[]);const byId=new Map(list.map(l=>[l.id,l]));return activeLayerIDs(list.map(l=>l.id)).map(id=>byId.get(id)??map.getLayer(id)?.serialize?.()).filter(Boolean)}
 function layerForPaint(layer){return joinedIds.has(layer.id)?{...layer,id:canonicalID(layer.id)}:layer}
 function standbyLayer(id){const original=canonicalID(id);return rawIds.has(original)&&(life?.phase==='joined'?id===original:id!==original)}
 function beforePaint(layer,paint){if(!paint||!standbyLayer(layer.id))return paint;const p={...paint};for(const property of ['text-opacity','icon-opacity','circle-opacity','circle-stroke-opacity'])if(Object.hasOwn(p,property))p[property]=0;return p;}
 function retire(reason){setupSerial++;attemptKey=null;if(activeAbort)activeAbort.abort(abort(reason));activeAbort=null;
  if(life){life.close();life=null}
  if(map?.getLayer(WARM))map.removeLayer(WARM);
  rawIds.clear();joinedIds.clear();styleSource=null;rawTemplate=null;log('app-retire',{cause:reason});
  if(map?.style)map.fire('atlasprojectionchange',{active:false});
 }
 function beforeSettings(){const key=settingsKey();if(key!==lastKey){blockedCameraKey=null;if(life)retire('app settings changed');lastKey=key;}}
 function shouldStart(){return eligible()&&Boolean(rawHandler)&&map.isStyleLoaded?.()&&map.getSource(RAW)&&map.isSourceLoaded(RAW)&&!map.isMoving?.()}
 function createLifecycle(){
  const source=map.getSource(RAW);const tiles=source?.tiles;
  if(!source||!Array.isArray(tiles)||tiles.length!==1)return null;
  const template=tiles[0];const t=paramsFor({z:12,x:0,y:0},template);if(!parseRaw(t))return null;
  const originals=map.getStyle().layers.filter(l=>l.source===RAW&&l['source-layer']===LAYER&&['circle','symbol'].includes(l.type));
  if(!originals.length||originals.some(l=>map.getLayer(l.id+'-joined'))||map.getLayer(WARM))return null;
  const vector=map.getStyle().sources[RAW];if(vector?.type!=='vector')return null;
  rawIds=new Set(originals.map(l=>l.id));joinedIds=new Set(originals.map(l=>l.id+'-joined'));
  rawTemplate=template;styleSource=source;
  map.addLayer({id:WARM,type:'circle',source:RAW,'source-layer':LAYER,paint:{'circle-radius':1,'circle-opacity':0,'circle-stroke-opacity':0},metadata:{'atlas:runtime':true}});
  const opts={...vector};delete opts.url;delete opts.tiles;delete opts.bounds; // source bounds, if present, preserved below
  if(vector.bounds)opts.bounds=vector.bounds;
  const controllerOwn=new AbortController();activeAbort=controllerOwn;
  const read=(tile,signal)=>rawHandler(paramsFor(tile,template),{signal}).then(r=>r.data);
  const cohort=createNativeStationCohort({map,rawSource:RAW,joinedSource:JOIN,originalLayers:originals,warmRaw:WARM,warmJoined:WARMJOIN,language:language(),
   makeURL:(lang,which,gen)=>which==='raw'?template:makeURL(lang,which,gen),
   sourceOptions:{sourceLayer:LAYER,vector:opts},
   prepareAdapter:async({lang,levels,signal})=>{
    const combined=AbortSignal.any([signal,controllerOwn.signal]);
    const validated=await prepareStationProjectionReader({root,canonicalRoot,receipt:binding.receipt,canonicalBinding:binding.canonicalBinding,detailPrecision:true,fetcher,signal:combined});
    if(!validated)throw Error('publication-bound station projection unavailable');
    return createProviderAnchorTiles({descriptor:validated.descriptor,readJoin:(z,x,y)=>validated.readJoin(z,x,y,combined),readRaw:t=>read(t,combined),
      cohortZooms:levels,track:(kind,t)=>log('app-prequal',{kind,...t,lang})});
   },
   record:e=>{log('native-cohort',e);if(e.reason==='switch representation')map.fire('atlasprojectionchange',{active:e.phase==='joined'});}});
  if(!cohort){retire('native lifecycle unavailable');return null}
  return cohort;
 }
 function paramsFor(t,template){return {url:template.replace('{z}',String(t.z)).replace('{x}',String(t.x)).replace('{y}',String(t.y)),type:'arrayBuffer'}}
 function idle(){
  if(!eligible()){if(life)retire('camera/settings ineligible');return}
  if(!shouldStart()||blockedCameraKey===cameraKey())return;
  if(life&&styleSource!==map.getSource(RAW))retire('source identity changed');
  if(!life){try{life=createLifecycle()}catch(e){retire('lifecycle setup failed');log('app-error',{error:String(e)});return}}
  if(!life)return;
  if(life.pending||life.phase==='joined')return;
  const tiles=life.nativeCohort().map(t=>[t.z,t.x,t.y,t.overscaledZ,t.wrap].join('/')).sort().join(',');
  const key=[life.viewEpoch,language(),tiles].join('|');
  if(!tiles||attemptKey===key)return;attemptKey=key;const serial=setupSerial,cohort=life,startedCamera=cameraKey();
  void cohort.promote().then(ok=>{if(serial!==setupSerial)return;log('app-promotion-result',{ok});if(!ok&&!cohort.pending&&cohort.phase==='raw'&&startedCamera===cameraKey()){blockedCameraKey=startedCamera;retire('same-camera qualification failed');}}).catch(e=>{log('app-error',{error:String(e)});if(serial===setupSerial){blockedCameraKey=startedCamera;retire('promotion failed');}});
 }
 function schedule(){if(scheduled||!map||!eligible())return;scheduled=true;map.once('render',onScheduled);map.triggerRepaint();}
 function onScheduled(){scheduled=false;idle();}
 function sourceReady(e){if(e.sourceId===RAW&&e.isSourceLoaded)schedule();}
 function onMove(){if(life&&!eligible())retire('camera left eligible view')}
 function onMoveEnd(){schedule()}
 function onOnline(){blockedCameraKey=null;attemptKey=null;schedule();}
 function beforeStyle(){if(life)retire('style replacement');blockedCameraKey=null;lastKey=null}
 function attach(webgl){
  if(!binding||closed||map)return;map=webgl;
  map.on('idle',idle);map.on('move',onMove);map.on('moveend',onMoveEnd);map.on('sourcedata',sourceReady);map.on('remove',dispose);globalThis.addEventListener?.('online',onOnline);
 }
 function dispose(){closed=true;try{if(life)retire('map removal')}catch{activeAbort?.abort(abort('map removal'));life=null;}if(map){map.off('idle',idle);map.off('move',onMove);map.off('moveend',onMoveEnd);map.off('sourcedata',sourceReady);map.off('render',onScheduled);map.off('remove',dispose)}globalThis.removeEventListener?.('online',onOnline);failedRaw.clear();map=null;}
 function wrapProvider(scheme,handler){
  if(scheme!=='atlasstation'||!binding)return handler;
  rawHandler=handler;
  return async(params,controller)=>{
   const admission=parseRaw(params),cohort=life;
   if(!admission)return handler(params,controller);
   if(cohort&&admission.language===cohort.language)cohort.admit(admission);
   const failedKey=[admission.language,admission.tile.z,admission.tile.x,admission.tile.y].join('/');
   try {
    const r=await handler(params,controller);controller.signal.throwIfAborted();
    if(failedRaw.delete(failedKey)){blockedCameraKey=null;attemptKey=null;schedule();}
    // Raw renderer requests remain valid if joined generation was retired.
    return r;
   }catch(error){if(error?.name!=='AbortError'&&!controller.signal.aborted){failedRaw.add(failedKey);if(failedRaw.size>128)failedRaw.delete(failedRaw.values().next().value);}throw error;}
  };
 }
 async function joinedRequest(params,controller){
  const m=joinedPath.exec(params.url??'');if(!m)return {data:new ArrayBuffer(0)};
  const cohort=life;if(!cohort)return {data:new ArrayBuffer(0)};
  const [language,generation,z,x,y]=m.slice(1);
  const a={which:'joined',language,generation:Number(generation),tile:{z:Number(z),x:Number(x),y:Number(y)}};
  if(!cohort.admit(a))return {data:new ArrayBuffer(0)};
  const data=await cohort.adapter.tile(a.tile);controller.signal.throwIfAborted();
  if(life!==cohort||!cohort.verifyResponse(a))return {data:new ArrayBuffer(0)};
  return {data:data.slice(0)};
 }
 return {wrapProvider,joinedRequest,attach,beforeStyle,beforeSettings,schedule,activeLayerIDs,activeLayers,layerForPaint,beforePaint,dispose,
   get phase(){return life?.phase??'raw';},get native(){return life;},get enabled(){return Boolean(binding)}};
}
