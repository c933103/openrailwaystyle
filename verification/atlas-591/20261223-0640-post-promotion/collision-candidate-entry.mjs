import {prepareStationProjectionReader} from './projection/styles/station-projection-loader.mjs';
import {createProviderAnchorTiles} from './provider-anchor-tiles.mjs';
import {localizeTile} from './main/styles/tile-labels.mjs';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
const P='standard_railway_text_stations';
const data=await fetch('/fixture-cross-data.json').then(r=>r.json());
const receipt=await fetch('/fixture-cross-receipt.json').then(r=>r.json());
const mainStyle=await fetch('/style-subset.json').then(r=>r.json());
const createIndex=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:18,indexMaxZoom:10,indexMaxPoints:0,tolerance:0,extent:4096,buffer:64});
function payload(index,l,z,x,y){let t=index.getTile(z,x,y);if(!t)return new ArrayBuffer(0);return vtpbf.fromGeojsonVt({[l]:t},{version:2,extent:4096}).slice().buffer}
window.mountFixture=async({name,arm,scenario='normal',lang='local',zoom=17.3})=>{
 const s=data.stations[name];let props={...s.provider};
 if(scenario==='stale')props.osm_version=s.version+1;
 if(scenario==='versioned')props.osm_version=s.version;
 if(scenario==='different')props.id='way-'+s.id.slice(5)+'-train-'+props.feature;
 const coord=scenario==='displaced'?[s.source[0]+.00001,s.source[1]]:s.source;
 const main={type:'Feature',properties:props,geometry:{type:'Point',coordinates:coord}};
 const distinct={...main,properties:{...props,id:'way-9999-train-station',name:scenario==='same-name'?props.name:'Distinct station','name:en':scenario==='same-name'?props['name:en']:'Distinct station',feature:'station'},geometry:{type:'Point',coordinates:[s.source[0]+.00040,s.source[1]+.00040]}};
 const provider=createIndex([main,distinct]),rail=createIndex(data.rails);
 const validated=await prepareStationProjectionReader({root:new URL('/data/station-projections/',location.href),canonicalRoot:new URL('/data/station-points/',location.href),receipt:receipt.receipt,canonicalBinding:receipt.binding,detailPrecision:true});
 if(!validated)throw Error('projection receipt rejected');
 const trace=[],errors=[],adapters=new Map(),actualCohorts=[];let joinedAdapter=null,releaseStage;let qualified=new Set(),joinInvalid=false,joinExists=false,admissionEvents=[];let placementDirty=false,joinEpoch=0,promotionSerial=0,pendingPromotion=null;const placementGate=!(new URLSearchParams(location.search).has('no-gate'));const stageBarrier=new Promise(r=>releaseStage=r);
 let held=['delay-anchor','delay-direct'].includes(scenario),release;const barrier=new Promise(r=>release=r);
 const readers=(lang)=>{if(adapters.has(lang))return adapters.get(lang);
  const a=createProviderAnchorTiles({descriptor:validated.descriptor,readJoin:async(z,x,y)=>{
   if(held)await barrier;
   if(scenario==='fail-anchor')throw Error('controlled anchor failure');
   return validated.readJoin(z,x,y);
  },readRaw:async({z,x,y})=>{
   if(['fail-destination','dynamic-fallback','post-promotion-fallback'].includes(scenario)&&name==='sukh'&&z===16&&x===52100&&y===22159)throw Error('controlled destination failure');
   if(scenario==='fail-parent'&&name==='sukh'&&z===15&&x===26050&&y===11079)throw Error('controlled parent failure');
   const data=localizeTile(payload(provider,P,z,x,y),lang,{z,x,y});return data;
  },track:(type,t)=>trace.push({type,lang,...t}),cohortZooms:scenario==='fail-destination'||scenario==='fail-parent'||scenario==='cohort-normal'?[16,15]:[]});adapters.set(lang,a);return a;};
 const style=structuredClone(mainStyle);
 style.transition={duration:0,delay:0};style.glyphs=location.origin+'/glyphs/{fontstack}/{range}.pbf';
 let phase=['delay-anchor','dynamic-fallback','pan-during-promotion','post-promotion-fallback','post-promotion-healthy'].includes(scenario)?'raw':'joined';
 const prefix=(lang,which=phase)=>`providerfixture://${lang}/${which}/${which==='joined'?joinEpoch:0}/{z}/{x}/{y}`;
 style.sources.stations={type:'vector',tiles:[prefix(lang)],minzoom:8,maxzoom:16,promoteId:'id'};
 const originals=style.layers.filter(l=>l.id.startsWith('station-')).map(l=>structuredClone(l));
 const warm=(id,source)=>({id,type:'circle',source,'source-layer':P,paint:{'circle-radius':1,'circle-opacity':0,'circle-stroke-opacity':0}});
 style.layers.push(warm('warm-raw','stations'));
 const canonicalKey=t=>[t.z,t.x,t.y].join('/');
 style.sources.rails={type:'vector',tiles:['railfixture://{z}/{x}/{y}'],minzoom:3,maxzoom:18};
 async function request({url},controller){
  const [scheme,path]=url.split('://'),[z,x,y]=path.split('/').slice(-3).map(Number);
  if(scheme==='railfixture')return {data:payload(rail,'rail',z,x,y)};
  const [currentLang,which,generation]=path.split('/'),t={z,x,y};trace.push({type:'requested',lang:currentLang,phase:which,epoch:viewEpoch,...t});
  controller?.signal.throwIfAborted();
  if(which==='joined'&&Number(generation)!==joinEpoch)throw new DOMException('obsolete projection source epoch','AbortError');
  // Raw warm source reflects native demand independently of visible projected
  // source. Any demand outside the prequalified canonical cohort ends the
  // projected epoch before a new tile can publish. No guessed time threshold.
  if(which==='joined'&&joinInvalid)return {data:new ArrayBuffer(0)};
  if(joinExists&&!qualified.has(canonicalKey(t))){
   if(which==='joined'||phase==='joined'){
    joinInvalid=true;admissionEvents.push({reason:'new native canonical demand',which,t,phase});
    if(phase==='joined')invalidate('request admission outside qualified set',t);
   }
   if(which==='joined')return {data:new ArrayBuffer(0)};
  }
  const data=await (arm==='candidate'&&which==='joined'?(joinedAdapter??readers(currentLang)).tile(t):readers(currentLang).raw(t));
  controller?.signal.throwIfAborted();
  if(which==='joined'&&Number(generation)!==joinEpoch)throw new DOMException('obsolete projection source epoch','AbortError');
  // Returning a detached buffer would break retained raw response reuse.
  return {data:data.slice(0)};
 }
 maplibregl.addProtocol('railfixture',request);maplibregl.addProtocol('providerfixture',request);
 const center=scenario==='cold-edge'?[s.anchor[0]-.0011962134916672085,s.anchor[1]]:s.anchor;
 const map=new maplibregl.Map({container:'map',style,center,zoom,bearing:scenario==='cold-edge'?0:19,attributionControl:false,fadeDuration:0,renderWorldCopies:true});
 // Additional lower-priority, independently sourced symbols around the
 // mapped and raw station positions; invisible station labels must not
 // reserve collision space against these symbols.
 const points=[];for(let y=-64;y<=64;y+=16)for(let x=-64;x<=128;x+=16){
  const id=x+'/'+y;const lnglat=map.unproject([320+x,240+y]);points.push({type:'Feature',id:points.length+1,properties:{control:id},geometry:{type:'Point',coordinates:[lnglat.lng,lnglat.lat]}})
 }
 map.on('load',()=>{
  map.addSource('collisionProbe',{type:'geojson',data:{type:'FeatureCollection',features:points}});
  map.addLayer({id:'collision-probe',type:'symbol',source:'collisionProbe',layout:{'text-field':'T','text-font':['Noto Sans Bold'],'text-size':11,'text-allow-overlap':false,'text-padding':1},paint:{'text-color':'#008000'}},'station-stations-dots');
 });

 const nativePlacement=map.style._updatePlacement;
 if(placementGate){
  assertNativePlacement();
  map.style._updatePlacement=function(transform,boxes,fade,cross,force=false){
   // Keep every bucket in native index/opacity lifecycle. Inactive symbol
   // layers use the native ignore-placement collision lane solely during
   // placement, so their paint-zero glyphs cannot obstruct active labels.
   if(phase==='joined'){
    const outside=nativeTiles().find(t=>!qualified.has(canonicalKey(t)));
    if(outside)invalidate('retained native cohort outside qualified set',outside);
   }
   const exclude=new Set(phase==='joined'?rawLayerIds:joinedLayerIds),restore=[];
   for(const id of exclude){
    const l=this._layers[id];if(l?.type!=='symbol')continue;
    const layout=l.layout,old=layout.get;
    layout.get=function(k){return ['text-ignore-placement','icon-ignore-placement'].includes(k)?true:old.call(this,k)};
    restore.push(()=>{delete layout.get;if(layout.get!==old)layout.get=old});
   }
   try{const forceNow=force||placementDirty;placementDirty=false;return nativePlacement.call(this,transform,boxes,fade,cross,forceNow);}
   finally{for(const undo of restore)undo()}

  };
 }
 function assertNativePlacement(){if(typeof nativePlacement!=='function'||!Array.isArray(map.style._order))throw Error('pinned native placement boundary unavailable')}
 let idle=0,frames=0,transition=[],viewEpoch=0;map.on('movestart',()=>viewEpoch++);map.on('error',e=>errors.push(String(e.error?.message??e)));map.on('idle',()=>idle++);map.on('render',()=>{frames++;if(['delay-anchor','post-promotion-fallback','post-promotion-healthy','pan-during-promotion'].includes(scenario)){try{let f=map.queryRenderedFeatures([[0,0],[640,480]],{layers:phase==='joined'?['station-stations-dots-joined']:['station-stations-dots']}).filter(x=>x.properties.id===props.id);const labels=map.queryRenderedFeatures([[0,0],[640,480]],{layers:activeLayers().filter(id=>id.includes('detail'))}).filter(x=>x.properties.id===props.id);transition.push({phase,frames,labels:labels.map(x=>({point:project(x.geometry.coordinates),mapped:!!x.properties.atlas_join_generation})),source:f.filter(x=>!x.properties.atlas_join_generation).length,visual:f.filter(x=>x.properties.atlas_join_generation).length,zoom:map.getZoom(),points:f.map(x=>project(x.geometry.coordinates)),levels:nativeTiles().map(x=>x.z),pixels:paintedMarkerCounts()});}catch{}}});
 const project=point=>{let p=map.project(point);return [p.x,p.y]};
 function paintedMarkerCounts(){
  const canvas=map.getCanvas(),gl=map.painter.context.gl,w=canvas.width,h=canvas.height;
  const result={};for(const [label,point] of [['source',s.source],['visual',s.anchor]]){
   const [cx,cy]=project(point);let x=Math.max(0,Math.floor(cx)-8), y=Math.max(0,h-1-Math.floor(cy)-8), W=Math.min(17,w-x),H=Math.min(17,h-y);
   if(W<=0||H<=0){result[label]=0;continue}
   const a=new Uint8Array(W*H*4);gl.readPixels(x,y,W,H,gl.RGBA,gl.UNSIGNED_BYTE,a);
   let count=0;for(let i=0;i<a.length;i+=4)if(a[i]>200&&a[i+1]<80&&a[i+2]>200)count++;result[label]=count;
  }return result;
 }
 const rawLayerIds=originals.map(l=>l.id),joinedLayerIds=rawLayerIds.map(id=>id+'-joined');
 function activeLayers(){return phase==='joined'?joinedLayerIds:rawLayerIds}
 function paintLayer(l,id,on){
  for(const prop of l.type==='symbol'?['text-opacity','icon-opacity']:['circle-opacity','circle-stroke-opacity']){
   map.setPaintProperty(id,prop,on?(l.paint?.[prop]??1):0);map.setPaintProperty(id,prop+'-transition',{duration:0,delay:0});
  }
 }
 
 function nativeTiles(source='stations'){
  const manager=map.style?.tileManagers?.[source];
  if(!manager?.getRenderableIds||!manager?.getTileByID)return [];
  return manager.getRenderableIds().map(id=>manager.getTileByID(id)?.tileID).filter(Boolean).map(t=>({z:t.canonical.z,x:t.canonical.x,y:t.canonical.y,overscaledZ:t.overscaledZ,wrap:t.wrap}));
 }
 const get=f=>({layer:f.layer.id.replace(/-joined$/,''),nativeLayer:f.layer.id,geometry:f.geometry.coordinates,point:project(f.geometry.coordinates),props:f.properties,id:f.id});
 function invalidate(reason,t){
  if(phase!=='joined')return;
  joinInvalid=true;admissionEvents.push({reason,phase,t,epoch:viewEpoch,frames});
  switchRepresentation(false);
  const retired=joinEpoch;queueMicrotask(()=>{if(phase==='raw'&&joinEpoch===retired)retireJoin()});
 }
 function switchRepresentation(joined){
  if(joined&&joinInvalid)throw Error('invalid native demand cohort');
  // Keep raw source resident independently of station-label visibility; no
  // transparent symbol-layer collision and no duplicate provider fetch.
  for(const l of originals)paintLayer(l,l.id,!joined);
  if(joinExists){for(const l of originals)paintLayer(l,l.id+'-joined',joined);}
  placementDirty=true;
  phase=joined?'joined':'raw';admissionEvents.push({reason:'switch representation',phase,frames,epoch:viewEpoch});
 }
 function retireJoin(){
  if(!joinExists)return;
  joinExists=false;joinEpoch++;for(const id of joinedLayerIds)map.removeLayer(id);
  map.removeLayer('warm-joined');map.removeSource('stations_join');placementDirty=true;
  admissionEvents.push({reason:'retired obsolete joined source',phase,epoch:joinEpoch,frames});
 }
 async function prepareJoinSource(language){
  retireJoin();joinEpoch++;joinExists=true;
  map.addSource('stations_join',{type:'vector',tiles:[prefix(language,'joined')],minzoom:8,maxzoom:16,promoteId:'id'});
  for(const l of originals){const copy=structuredClone(l);copy.id+='-joined';copy.source='stations_join';copy.layout={...copy.layout,visibility:'visible'};
   copy.paint={...copy.paint};
   for(const prop of copy.type==='symbol'?['text-opacity','icon-opacity']:['circle-opacity','circle-stroke-opacity']){copy.paint[prop]=0;copy.paint[prop+'-transition']={duration:0,delay:0};}
   map.addLayer(copy);}
  map.addLayer(warm('warm-joined','stations_join'));
  const sourceEpoch=joinEpoch;
  // Source readiness evaluated after actual native frames, with idle as an
  // additional event. The source epoch must remain current. No timer.
  return new Promise(resolve=>{
   const check=()=>{if(sourceEpoch!==joinEpoch||!joinExists||joinInvalid){finish(false);return}
    const observed=nativeTiles('stations_join');
    if(map.isSourceLoaded('stations_join')&&observed.length&&observed.every(t=>qualified.has(canonicalKey(t))))finish(true);
   };
   const finish=ok=>{map.off('render',check);map.off('idle',check);resolve(ok)};
   map.on('render',check);map.on('idle',check);
  });
 }
 window.fixture={
  read(){let features=[];try{features=map.queryRenderedFeatures([[0,0],[640,480]],{layers:activeLayers()})}catch{}
   const target=features.filter(f=>f.properties.id===props.id).map(get),distinct=features.filter(f=>f.properties.id==='way-9999-train-station').map(get);
   const control=map.getLayer('collision-probe')?map.queryRenderedFeatures([[0,0],[640,480]],{layers:['collision-probe']}).map(f=>f.properties.control).sort():[];
   return {control, idle,frames,loaded:map.loaded(),moving:map.isMoving(),tilesLoaded:map.areTilesLoaded(),dirty:[map._styleDirty,map._sourcesDirty,map._placementDirty],zoom:map.getZoom(),source:project(s.source),visual:project(s.anchor),providerPoint:project(coord),target,distinct,trace:[...trace],errors:[...errors],lang,transition:[...transition],nativeTiles:nativeTiles(),cohorts:[...actualCohorts],phase,joinEpoch,admissionEvents:[...admissionEvents],joinedNativeTiles:joinExists?nativeTiles('stations_join'):[],paintedMarkers:paintedMarkerCounts(),placementGate}},
  release(){held=false;release()},
  promote(){
   if(pendingPromotion?.epoch===viewEpoch&&pendingPromotion?.lang===lang)return pendingPromotion.promise;
   const serial=++promotionSerial,epoch=viewEpoch,language=lang;
   const promise=runPromotion(serial,epoch,language);pendingPromotion={epoch,lang:language,promise,serial};
   promise.finally(()=>{if(pendingPromotion?.serial===serial)pendingPromotion=null});
   return promise;
  },
  releaseStage(){releaseStage()},startPromotion(){window.stageResult=fixture.promote();},
  move(z,dx=0,dy=0){map.jumpTo({center:[center[0]+dx,center[1]+dy],zoom:z,bearing:scenario==='cold-edge'?0:19})},
  language(next){viewEpoch++;if(phase==='joined')invalidate('language changed');else retireJoin();lang=next;joinedAdapter=null;map.getSource('stations').setTiles([prefix(next,'raw')])},
  close(){map.remove();maplibregl.removeProtocol('providerfixture');maplibregl.removeProtocol('railfixture')}
 };
 async function runPromotion(serial,epoch,language){held=false;release();
   const actual=nativeTiles(),requested=trace.filter(x=>x.type==='requested'&&x.lang===lang&&x.phase==='raw'&&x.epoch===epoch);
   const needed=[...new Map([...actual,...requested].map(x=>[[x.z,x.x,x.y].join('/'),{z:x.z,x:x.x,y:x.y}])).values()];
   if(!needed.length||!actual.length)throw Error('No observed renderer source demand');
   const levels=[...new Set(needed.map(x=>x.z))].filter(x=>x>=12).sort((a,b)=>b-a);
   const cohortRecord={actual,requested,levels,serial};actualCohorts.push(cohortRecord);
   const old=readers(lang);
   const candidate=createProviderAnchorTiles({descriptor:validated.descriptor,readJoin:async(z,x,y)=>{
    if(scenario==='pan-during-promotion')await stageBarrier;
    return validated.readJoin(z,x,y);
   },readRaw:t=>old.raw(t),cohortZooms:levels,track:(type,t)=>trace.push({type:'prequal-'+type,lang:language,...t})});
   try{await Promise.all(needed.map(t=>candidate.tile(t)))}catch(error){cohortRecord.rejected=String(error);return false}
   // The tested source epoch must still own the actual viewport and language;
   // a prepared older view cannot install its tile source after a pan.
   if(viewEpoch!==epoch||lang!==language||promotionSerial!==serial){cohortRecord.rejected='current camera or language changed';return false;}
   qualified=new Set(needed.map(canonicalKey));joinedAdapter=candidate;joinInvalid=false;
   const qualifiedNative=await prepareJoinSource(language);if(promotionSerial!==serial)return false;
   if(!qualifiedNative||viewEpoch!==epoch||lang!==language){cohortRecord.rejected='native join admission changed';switchRepresentation(false);retireJoin();return false;}
   switchRepresentation(true);return true;
  }
};
