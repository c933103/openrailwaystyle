import {mountFlatMap} from './current/styles/flat-mount.mjs';
import {createBundleReader} from './candidate/styles/tile-bundles.mjs';
import {stationVisualDescriptor,stationInspectionPoint} from './candidate/styles/station-visual-anchor.mjs';
import {createVirtualStationReader} from './candidate/styles/station-virtual-tiles.mjs';
import {prepareStationProjectionReader} from './candidate/styles/station-projection-loader.mjs';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
const L='atlas_station_points';
const data=await fetch('/case.json').then(r=>r.json());
const receipt=await fetch('/receipts.json').then(r=>r.json());
window.mountFixture=async({name,arm,renderer,zoom,bearing=19,generation="A",detailPrecision=false,diagnosticHighZoom=false})=>{
 let s=data.stations[name],target=arm==='candidate'?s.anchor:s.source;
 // Fix camera for matched baseline/candidate; stale and fresh edge use home
 // of their intended point, allowing position preservation tests.
 let center=name==='edge'?target:s.anchor;
 const root=new URL('/data/station-projections/',location.href);
 const physical=[];const fetcher=async(url,init)=>{const response=await fetch(url,init);physical.push({path:new URL(url).pathname,bytes:Number(response.headers.get('content-length')||0),status:response.status});return response;};
 const reads=[],requests=[];
 const validated=await prepareStationProjectionReader({root,canonicalRoot:new URL('/data/station-points/',location.href),receipt:receipt[generation],canonicalBinding:(await fetch('/canonical-bindings.json').then(r=>r.json()))[generation],fetcher,detailPrecision});
 if(arm==='candidate'&&!validated)throw Error('Generation-pinned projection refused');
 let counted,virtual;
 if(validated)virtual=validated.read;
 else {
   const [manifest,index]=await Promise.all(['manifest.json','index.json'].map(k=>fetcher(new URL(k,root)).then(r=>r.json())));
   const bundle=createBundleReader({root,validatedBundleIndex:index,fetcher});
   counted={tile(...a){reads.push(a.slice(0,3));return bundle.tile(...a)}};
   if(arm==='stale')virtual=createVirtualStationReader({reader:counted,manifest,descriptor:null});
 }
 const railIndex=geojsonvt({type:'FeatureCollection',features:data.rails},{maxZoom:18,indexMaxZoom:8,indexMaxPoints:0,tolerance:0,extent:4096,buffer:64});
 const stationSource=validated?.source??{type:'vector',tiles:['stationfixture://{z}/{x}/{y}'],minzoom:3,maxzoom:arm==='legacy'?7:11,promoteId:'id'};
 const style={version:8,sources:{stationWorld:stationSource,rails:{type:'vector',tiles:['railfixture://{z}/{x}/{y}'],minzoom:3,maxzoom:18}},
 layers:[{id:'background',type:'background',paint:{'background-color':'#ffffff'}},
 {id:'rails',type:'line',source:'rails','source-layer':'rail',paint:{'line-color':'#196e29','line-width':1}},
 {id:'station-world-dots',type:'circle',source:'stationWorld','source-layer':L,paint:{'circle-color':'#fc00ff','circle-radius':5,'circle-stroke-width':0,'circle-opacity':1},minzoom:3,maxzoom:diagnosticHighZoom?19:12}]};
 async function request({url},controller=new AbortController()){
  const parts=url.split('://')[1].split('/');const [z,x,y]=parts.slice(-3).map(Number);requests.push([url.split('://')[0],z,x,y]);
  if(url.startsWith('stationprojectiontiles://')&&validated)return validated.request({url},controller);
  if(url.startsWith('stationfixture://')){
   const b=virtual?await virtual(z,x,y,controller?.signal):await counted.tile(z,x,y,controller?.signal);
   return {data:b??new ArrayBuffer(0)};
  }
  const t=railIndex.getTile(z,x,y);if(!t)return {data:new ArrayBuffer(0)};
  const bytes=vtpbf.fromGeojsonVt({rail:t},{version:2,extent:4096});return {data:bytes.slice().buffer};
 }
 const mount=document.getElementById('map');
 function identity(f){return {id:f.properties.id,name:f.properties.name,geometry:f.geometry.coordinates,
  inspection:stationInspectionPoint(f),visualApplied:f.properties.atlas_visual_anchor_applied,source:f.source,layer:f.sourceLayer??f.layer?.['source-layer']}}
 if(renderer==='webgl'){
  for(const scheme of ['stationfixture','stationprojectiontiles','railfixture'])maplibregl.addProtocol(scheme,request);
  const map=new maplibregl.Map({container:mount,style,center,zoom,bearing,attributionControl:false,fadeDuration:0,renderWorldCopies:true});
  let loaded=false,render=0,errors=[];map.on('error',e=>errors.push(String(e.error?.message??e)));map.on('idle',()=>loaded=true); map.on('render',()=>render++);
  window.fixture={read(){const expected=map.project(target),real=map.project(s.anchor),src=map.project(s.source);
   const all=loaded?map.queryRenderedFeatures([[0,0],[640,480]],{layers:['station-world-dots']}):[];const f=all.filter(f=>f.properties.id===s.id);
   return {loaded,render,expected:[expected.x,expected.y],real:[real.x,real.y],source:[src.x,src.y],
    allIDs:[...new Set(all.map(v=>v.properties.id))],allHits:all.map(identity),hits:f.map(identity),projected:f.map(v=>{const a=map.project(v.geometry.coordinates);return [a.x,a.y]}),reads:reads.slice(),physical:physical.slice(),requests:requests.slice(),errors:errors.slice()};},
   move(dx,dy,z=zoom){loaded=false;map.jumpTo({center:[center[0]+dx,center[1]+dy],zoom:z,bearing});},
   go(name,z=zoom){s=data.stations[name];target=s.anchor;center=target;loaded=false;map.jumpTo({center,zoom:z,bearing});},close(){map.remove();}};
 }else{
  const events=[];const flat=mountFlatMap({mount,style,styleURL:location.href,protocols:{read:request},requestedView:{center,zoom,bearing},onNavigate(){},onStatus(s){events.push(s)},interactiveLayer:()=>true});
  const canvas=mount.querySelector('canvas'),ctx=canvas.getContext('2d');let frames=[],latestArc;
  const clear=ctx.clearRect.bind(ctx),arc=ctx.arc.bind(ctx),fill=ctx.fill.bind(ctx);
  ctx.clearRect=(...a)=>{frames.push([]);if(frames.length>20)frames.shift();return clear(...a)};
  ctx.arc=(x,y,r,...a)=>{latestArc=[x,y,r];return arc(x,y,r,...a)};
  ctx.fill=(...a)=>{if(latestArc&&ctx.fillStyle==='#fc00ff')frames.at(-1)?.push(latestArc);latestArc=null;return fill(...a)};
  function project(p){const v=flat.platformProjection.project(p);return [v.x,v.y]}
  window.fixture={read(){const expected=project(target),q=flat.readSourcePoints('stationWorld',[L]);
   const hits=flat.inspectionAt(target).filter(f=>f.properties.id===s.id);
   return {loaded:q.state==='ready',render:frames.length,expected,real:project(s.anchor),source:project(s.source),
    allIDs:[...new Set(q.features.map(v=>v.properties.id))],allHits:q.features.map(identity),hits:hits.map(identity),projected:q.features.filter(f=>f.properties.id===s.id).map(f=>project(f.geometry.coordinates)),
    arcs:frames.at(-1),reads:reads.slice(),physical:physical.slice(),requests:requests.slice(),events:events.slice(-3)};},
   move(dx,dy,z=zoom){flat.moveTo({center:[center[0]+dx,center[1]+dy],zoom:z,bearing});},
   go(name,z=zoom){s=data.stations[name];target=s.anchor;center=target;flat.moveTo({center,zoom:z,bearing});},close(){flat.close();}};
 }
}
