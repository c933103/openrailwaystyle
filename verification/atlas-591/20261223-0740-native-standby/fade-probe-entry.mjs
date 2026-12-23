import {createNativeStationCohort} from './styles/native-station-cohort.mjs';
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
window.mountFixture=async({name,arm,scenario='normal',lang='local',zoom=17.3,fadeDuration=0})=>{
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
 const trace=[],errors=[],adapters=new Map(),actualCohorts=[],admissionEvents=[],retirement=[];let releaseStage,lifecycle,retiringManager=null;const stageBarrier=new Promise(r=>releaseStage=r);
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
 style.transition={duration:0,delay:0};
 // Diagnostic color selects only the target station; no text geometry,
 // priority, field, size, anchor, or collision property is changed.
 for(const l of style.layers.filter(l=>l.type==='symbol'))l.paint['text-color']=['case',['==',['get','id'],props.id],'#ff4000',l.paint['text-color']];style.glyphs=location.origin+'/glyphs/{fontstack}/{range}.pbf';
 const prefix=(lang,which='raw',epoch=0)=>`providerfixture://${lang}/${which}/${which==='joined'?epoch:0}/{z}/{x}/{y}`;
 style.sources.stations={type:'vector',tiles:[prefix(lang)],minzoom:8,maxzoom:16,promoteId:'id'};
 const originals=style.layers.filter(l=>l.id.startsWith('station-')).map(l=>structuredClone(l));
 const warm=(id,source)=>({id,type:'circle',source,'source-layer':P,paint:{'circle-radius':1,'circle-opacity':0,'circle-stroke-opacity':0}});
 style.layers.push(warm('warm-raw','stations'));
 const canonicalKey=t=>[t.z,t.x,t.y].join('/');
 style.sources.rails={type:'vector',tiles:['railfixture://{z}/{x}/{y}'],minzoom:3,maxzoom:18};
 async function request({url},controller){
  const [scheme,path]=url.split('://'),[z,x,y]=path.split('/').slice(-3).map(Number);
  if(scheme==='railfixture')return {data:payload(rail,'rail',z,x,y)};
  const [currentLang,which,generation]=path.split('/'),t={z,x,y};trace.push({type:'requested',lang:currentLang,phase:which,epoch:lifecycle.viewEpoch,...t});
  controller?.signal.throwIfAborted();
  const admission={which,generation,language:currentLang,tile:t};
  if(!lifecycle.admit(admission))return {data:new ArrayBuffer(0)};
  const data=await (arm==='candidate'&&which==='joined'?lifecycle.adapter.tile(t):readers(currentLang).raw(t));
  controller?.signal.throwIfAborted();
  if(!lifecycle.verifyResponse(admission))return {data:new ArrayBuffer(0)};
  return {data:data.slice(0)};
 }
 maplibregl.addProtocol('railfixture',request);maplibregl.addProtocol('providerfixture',request);
 const center=scenario==='cold-edge'?[s.anchor[0]-.0011962134916672085,s.anchor[1]]:s.anchor;
 const map=new maplibregl.Map({container:'map',style,center,zoom,bearing:scenario==='cold-edge'?0:19,attributionControl:false,fadeDuration,renderWorldCopies:true});
 const placementGate=!(new URLSearchParams(location.search).has('no-gate'));
 function residency(manager){
  if(!manager)return {inView:0,outOfView:0,rawBytes:0,bucketObjects:0};
  const incoming=manager.getIds().map(id=>manager.getTileByID(id)).filter(Boolean);
  const cache=Object.values(manager._outOfViewCache?.data??{}).flatMap(a=>a.map(x=>x.value));
  const tiles=[...new Set([...incoming,...cache])];const buffers=new Set(),buckets=new Set();
  for(const t of tiles){if(t.latestRawTileData)buffers.add(t.latestRawTileData);for(const b of Object.values(t.buckets??{}))buckets.add(b)}
  return {inView:incoming.length,outOfView:cache.length,rawBytes:[...buffers].reduce((n,x)=>n+x.byteLength,0),bucketObjects:buckets.size};
 }
 lifecycle=createNativeStationCohort({map,originalLayers:originals,language:lang,makeURL:prefix,sourceOptions:{sourceLayer:P,vector:{type:'vector',minzoom:8,maxzoom:16,promoteId:'id'}},gate:placementGate,
  prepareAdapter:({lang:language,levels})=>{
   const old=readers(language);
   return createProviderAnchorTiles({descriptor:validated.descriptor,readJoin:async(z,x,y)=>{if(scenario==='pan-during-promotion')await stageBarrier;return validated.readJoin(z,x,y)},readRaw:t=>old.raw(t),cohortZooms:levels,track:(type,t)=>trace.push({type:'prequal-'+type,lang:language,...t})});
  },
  record(e){if(e.cohort)actualCohorts.push(e.cohort);if(e.reason==='retiring joined source')retiringManager=map.style.tileManagers.stations_join;admissionEvents.push(e);},
  onRetired(){retirement.push(residency(retiringManager));retiringManager=null;}
 });
 if(!lifecycle)throw Error('native lifecycle API unavailable');
 let placementStart=0,placementDurations=[];map.on('atlasbeforeplacement',()=>{placementStart=performance.now()});map.on('render',()=>{if(placementStart)placementDurations.push(performance.now()-placementStart)});
 let idle=0,frames=0,transition=[],viewEpoch=0;map.on('movestart',()=>viewEpoch++);map.on('error',e=>errors.push(String(e.error?.message??e)));map.on('idle',()=>idle++);map.on('render',()=>{frames++;if(['delay-anchor','post-promotion-fallback','post-promotion-healthy','pan-during-promotion'].includes(scenario)){try{let f=map.queryRenderedFeatures([[0,0],[640,480]],{layers:lifecycle.phase==='joined'?['station-stations-dots-joined']:['station-stations-dots']}).filter(x=>x.properties.id===props.id);const labels=map.queryRenderedFeatures([[0,0],[640,480]],{layers:activeLayers().filter(id=>id.includes('detail'))}).filter(x=>x.properties.id===props.id);transition.push({phase:lifecycle.phase,frames,labels:labels.map(x=>({point:project(x.geometry.coordinates),mapped:!!x.properties.atlas_join_generation})),source:f.filter(x=>!x.properties.atlas_join_generation).length,visual:f.filter(x=>x.properties.atlas_join_generation).length,zoom:map.getZoom(),points:f.map(x=>project(x.geometry.coordinates)),levels:nativeTiles().map(x=>x.z),pixels:paintedMarkerCounts(),targetTextPixels:paintedTargetTextPixels(),probePixels:paintedProbePixels(),inspector:map.queryRenderedFeatures([[0,0],[640,480]]).filter(x=>x.properties.id===props.id&&x.layer.id.startsWith('station-')).map(x=>({layer:x.layer.id,joined:!!x.properties.atlas_join_generation}))});}catch{}}});
 const project=point=>{let p=map.project(point);return [p.x,p.y]};
 function paintedProbePixels(){
  const canvas=map.getCanvas(),gl=map.painter.context.gl,w=canvas.width,h=canvas.height,a=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);
  let any=0,solid=0;for(let i=0;i<a.length;i+=4){if(a[i+1]>a[i]+35&&a[i+1]>a[i+2]+35&&a[i+1]>190)any++;if(a[i]<90&&a[i+1]>185&&a[i+2]<90)solid++}return {any,solid};
 }
 function paintedTargetTextPixels(){
  const canvas=map.getCanvas(),gl=map.painter.context.gl,w=canvas.width,h=canvas.height;
  const a=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);
  let any=0,solid=0;for(let i=0;i<a.length;i+=4){if(a[i]>220&&a[i+1]<215&&a[i+2]<180)any++;if(a[i]>240&&a[i+1]<112&&a[i+2]<75)solid++}
  return {any,solid};
 }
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
 const activeLayers=()=>lifecycle.activeLayers;
 const nativeTiles=(source='stations')=>lifecycle.nativeTiles(source);
 const nativeCohort=(source='stations')=>lifecycle.nativeCohort(source);
 const get=f=>({layer:f.layer.id.replace(/-joined$/,''),nativeLayer:f.layer.id,geometry:f.geometry.coordinates,point:project(f.geometry.coordinates),props:f.properties,id:f.id});
 window.fixture={
  read(){let features=[];try{features=map.queryRenderedFeatures([[0,0],[640,480]],{layers:activeLayers()})}catch{}
   const inspector=map.queryRenderedFeatures([[0,0],[640,480]]).filter(f=>f.properties.id===props.id&&f.layer.id.startsWith('station-')).map(get);
   const warmHits=map.queryRenderedFeatures([[0,0],[640,480]]).filter(f=>f.properties.id===props.id&&f.layer.id.startsWith('warm-')).length;
   const inactive=(lifecycle.exists?(lifecycle.phase==='joined'?rawLayerIds:joinedLayerIds):[]);const inactiveHits=inactive.length?map.queryRenderedFeatures([[0,0],[640,480]],{layers:inactive}).filter(f=>f.properties.id===props.id).length:0;
   const rawSourceHits=map.querySourceFeatures('stations',{sourceLayer:P}).filter(f=>f.properties.id===props.id).length;
   const target=features.filter(f=>f.properties.id===props.id).map(get),distinct=features.filter(f=>f.properties.id==='way-9999-train-station').map(get);
   return {idle,frames,loaded:map.loaded(),moving:map.isMoving(),tilesLoaded:map.areTilesLoaded(),dirty:[map._styleDirty,map._sourcesDirty,map._placementDirty],zoom:map.getZoom(),source:project(s.source),visual:project(s.anchor),providerPoint:project(coord),target,distinct,inspector,warmHits,inactiveHits,rawSourceHits,nativeCohort:nativeCohort(),trace:[...trace],errors:[...errors],lang,transition:[...transition],nativeTiles:nativeTiles(),cohorts:[...actualCohorts],phase:lifecycle.phase,joinEpoch:lifecycle.epoch,admissionEvents:[...admissionEvents],joinedNativeTiles:lifecycle.exists?nativeTiles('stations_join'):[],paintedMarkers:paintedMarkerCounts(),targetTextPixels:paintedTargetTextPixels(),probePixels:paintedProbePixels(),placementGate,residency:{raw:residency(map.style.tileManagers.stations),joined:residency(map.style.tileManagers.stations_join)},retirement:[...retirement],placementDurations:[...placementDurations],pending:lifecycle.pending,demandCount:lifecycle.demandCount,qualifiedCount:lifecycle.qualifiedCount}},
  release(){held=false;release()},
  promote(){held=false;release();return lifecycle.promote()},
  releaseStage(){releaseStage()},startPromotion(){window.stageResult=fixture.promote();},
  move(z,dx=0,dy=0){map.jumpTo({center:[center[0]+dx,center[1]+dy],zoom:z,bearing:scenario==='cold-edge'?0:19})},
  language(next){lang=next;lifecycle.setLanguage(next)},
  installFadeProbe(){
   const coord=map.unproject([90,350]);const feature={type:'Feature',id:1,properties:{},geometry:{type:'Point',coordinates:[coord.lng,coord.lat]}};
   const layout={'text-field':'T','text-font':['Noto Sans Bold'],'text-size':24,'text-variable-anchor':['center'],'text-padding':2,'text-allow-overlap':false};
   map.addSource('unrelated-probe',{type:'geojson',data:{type:'FeatureCollection',features:[feature]}});
   map.addLayer({id:'unrelated-normal',type:'symbol',source:'unrelated-probe',layout,paint:{'text-color':'#00e000'}});
   map.addLayer({id:'unrelated-blocker',type:'symbol',source:'unrelated-probe',layout,paint:{'text-color':'#0000ff'}});
  },
  async promoteAndReleaseProbe(){held=false;release();const ok=await lifecycle.promote();map.removeLayer('unrelated-blocker');return ok;},
  apiControl(){let rejected=[];for(const ids of [['not-present'],['station-stations-dots'],['rail-fixture']])try{map.setAtlasStandbyLayers(ids)}catch(e){rejected.push(String(e))}
   return {rejected,rawVisible:map.getPaintProperty('station-stations-dots','circle-opacity'),missingTiles:map.getAtlasRenderableSourceTiles('missing').length}
  },
  close(){lifecycle.close();map.remove();maplibregl.removeProtocol('providerfixture');maplibregl.removeProtocol('railfixture')}
 };
};
