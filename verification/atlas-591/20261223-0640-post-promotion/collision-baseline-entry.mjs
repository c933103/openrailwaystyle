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
 const trace=[],errors=[],adapters=new Map(),actualCohorts=[];let joinedAdapter=null,releaseStage;const stageBarrier=new Promise(r=>releaseStage=r);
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
 style.glyphs=location.origin+'/glyphs/{fontstack}/{range}.pbf';
 let phase=['delay-anchor','dynamic-fallback','pan-during-promotion','post-promotion-fallback'].includes(scenario)?'raw':'joined';
 const prefix=(lang,which=phase)=>`providerfixture://${lang}/${which}/{z}/{x}/{y}`;
 style.sources.stations={type:'vector',tiles:[prefix(lang)],minzoom:8,maxzoom:16,promoteId:'id'};
 style.sources.rails={type:'vector',tiles:['railfixture://{z}/{x}/{y}'],minzoom:3,maxzoom:18};
 async function request({url},controller){
  const [scheme,path]=url.split('://'),[z,x,y]=path.split('/').slice(-3).map(Number);
  if(scheme==='railfixture')return {data:payload(rail,'rail',z,x,y)};
  const [currentLang,which]=path.split('/'),t={z,x,y};trace.push({type:'requested',lang:currentLang,phase:which,...t});
  controller?.signal.throwIfAborted();
  const data=await (arm==='candidate'&&which==='joined'?(joinedAdapter??readers(currentLang)).tile(t):readers(currentLang).raw(t));
  controller?.signal.throwIfAborted();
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

 let idle=0,frames=0,transition=[],viewEpoch=0;map.on('movestart',()=>viewEpoch++);map.on('error',e=>errors.push(String(e.error?.message??e)));map.on('idle',()=>idle++);map.on('render',()=>{frames++;if(['delay-anchor','post-promotion-fallback'].includes(scenario)){try{let f=map.queryRenderedFeatures([[0,0],[640,480]],{layers:['station-stations-dots']}).filter(x=>x.properties.id===props.id);transition.push({phase,frames,source:f.filter(x=>!x.properties.atlas_join_generation).length,visual:f.filter(x=>x.properties.atlas_join_generation).length,zoom:map.getZoom(),points:f.map(x=>project(x.geometry.coordinates)),levels:nativeTiles().map(x=>x.z)});}catch{}}});
 const project=point=>{let p=map.project(point);return [p.x,p.y]};
 const layers=style.layers.filter(l=>l.id.startsWith('station-')).map(l=>l.id);
 function nativeTiles(){
  const manager=map.style?.tileManagers?.stations;
  if(!manager?.getRenderableIds||!manager?.getTileByID)return [];
  return manager.getRenderableIds().map(id=>manager.getTileByID(id)?.tileID).filter(Boolean).map(t=>({z:t.canonical.z,x:t.canonical.x,y:t.canonical.y,overscaledZ:t.overscaledZ,wrap:t.wrap}));
 }
 const get=f=>({layer:f.layer.id,geometry:f.geometry.coordinates,point:project(f.geometry.coordinates),props:f.properties,id:f.id});
 window.fixture={
  read(){let features=[];try{features=map.queryRenderedFeatures([[0,0],[640,480]],{layers})}catch{}
   const target=features.filter(f=>f.properties.id===props.id).map(get),distinct=features.filter(f=>f.properties.id==='way-9999-train-station').map(get);
   const control=map.getLayer('collision-probe')?map.queryRenderedFeatures([[0,0],[640,480]],{layers:['collision-probe']}).map(f=>f.properties.control).sort():[];
   return {control, idle,frames,loaded:map.loaded(),zoom:map.getZoom(),source:project(s.source),visual:project(s.anchor),providerPoint:project(coord),target,distinct,trace:[...trace],errors:[...errors],lang,transition:[...transition],nativeTiles:nativeTiles(),cohorts:[...actualCohorts]}},
  release(){held=false;release()},
  async promote(){held=false;release();
   const epoch=viewEpoch,language=lang;
   const actual=nativeTiles(),requested=trace.filter(x=>x.type==='requested'&&x.lang===lang&&x.phase==='raw');
   const needed=[...new Map([...actual,...requested].map(x=>[[x.z,x.x,x.y].join('/'),{z:x.z,x:x.x,y:x.y}])).values()];
   if(!needed.length||!actual.length)throw Error('No observed renderer source demand');
   const levels=[...new Set(needed.map(x=>x.z))].filter(x=>x>=12).sort((a,b)=>b-a);
   actualCohorts.push({actual,requested,levels});
   const old=readers(lang);
   const candidate=createProviderAnchorTiles({descriptor:validated.descriptor,readJoin:async(z,x,y)=>{
    if(scenario==='pan-during-promotion')await stageBarrier;
    return validated.readJoin(z,x,y);
   },readRaw:t=>old.raw(t),cohortZooms:levels,track:(type,t)=>trace.push({type:'prequal-'+type,lang:language,...t})});
   try{await Promise.all(needed.map(t=>candidate.tile(t)))}catch(error){actualCohorts.at(-1).rejected=String(error);return false}
   // The tested source epoch must still own the actual viewport and language;
   // a prepared older view cannot install its tile source after a pan.
   if(viewEpoch!==epoch||lang!==language){actualCohorts.at(-1).rejected='current camera or language changed';return false;}
   joinedAdapter=candidate;phase='joined';map.getSource('stations').setTiles([prefix(lang)]);return true;
  },
  releaseStage(){releaseStage()},startPromotion(){window.stageResult=fixture.promote();},
  move(z,dx=0,dy=0){map.jumpTo({center:[center[0]+dx,center[1]+dy],zoom:z,bearing:scenario==='cold-edge'?0:19})},
  language(next){viewEpoch++;lang=next;joinedAdapter=null;map.getSource('stations').setTiles([prefix(next)])},
  close(){map.remove();maplibregl.removeProtocol('providerfixture');maplibregl.removeProtocol('railfixture')}
 };
};
