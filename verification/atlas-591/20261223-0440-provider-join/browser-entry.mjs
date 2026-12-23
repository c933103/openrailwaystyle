import {mountFlatMap} from './ARM/styles/flat-mount.mjs';
import {localizeTile} from './main/styles/tile-labels.mjs';
import {prepareStationProjectionReader} from './projection/styles/station-projection-loader.mjs';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
const P='standard_railway_text_stations',A='atlas_station_points';
const fixtureData=await fetch('/fixture-data.json').then(r=>r.json());
const mainStyle=await fetch('/style-subset.json').then(r=>r.json());
const fixtureReceipt=await fetch('/fixture-receipt.json').then(r=>r.json());
const font=new FontFace('Fixture Mongolian','url(/mongolian.woff2)');
await font.load();document.fonts.add(font);
const payload=(index,l,z,x,y)=>{
 const t=index.getTile(z,x,y);if(!t)return new ArrayBuffer(0);
 const bytes=vtpbf.fromGeojsonVt({[l]:t},{version:2,extent:4096});return bytes.slice().buffer;
};
const createIndex=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:18,indexMaxZoom:10,indexMaxPoints:0,tolerance:0,extent:4096,buffer:64});
window.mountFixture=async ({name,lang='local',arm='candidate',scenario='normal',width=640,zoom=17.3})=>{
 const data=name==='sukh'?await fetch('/fixture-cross-data.json').then(r=>r.json()):fixtureData;
 const receiptFor=name==='sukh'?await fetch('/fixture-cross-receipt.json').then(r=>r.json()):fixtureReceipt;
 const {stations,rails}=data,s=stations[name];
 let props={...s.provider};if(scenario==='stale')props.osm_version=s.version+1;
 if(scenario==='versioned')props.osm_version=s.version;
 if(scenario==='different')props.id='way-'+s.id.slice(5)+'-train-'+props.feature;
 let coord=scenario==='displaced'?[s.source[0]+.00001,s.source[1]]:s.source;
 const feature={type:'Feature',properties:props,geometry:{type:'Point',coordinates:coord}};
 const distinct={...feature,properties:{...props,id:'way-9999-train-station',feature:'station',name:'Distinct station', 'name:en':'Distinct station'},geometry:{type:'Point',coordinates:[s.source[0]+.00020,s.source[1]+.00023]}};
 const provider=createIndex([feature,distinct]),rail=createIndex(rails);
 const validated=arm==='candidate'?await prepareStationProjectionReader({root:new URL('/data/station-projections/',location.href),canonicalRoot:new URL('/data/station-points/',location.href),receipt:receiptFor.receipt,canonicalBinding:receiptFor.binding,detailPrecision:true}):null;
 if(arm==='candidate'&&!validated)throw Error('validated projection unavailable');
 const center=scenario==='cold-edge'?[s.anchor[0]-.0011962134916672085,s.anchor[1]]:s.anchor,bearing=scenario==='cold-edge'?0:19,trace=[],events=[];
 let releaseAnchor,unblockAnchor=new Promise(r=>releaseAnchor=r);
 let releaseProvider,unblockProvider=new Promise(r=>releaseProvider=r);
 let anchorHeld=scenario==='delay-anchor',providerHeld=scenario==='delay-provider',failed=scenario==='fail-anchor';
 const style=structuredClone(mainStyle);
 style.sources.stations={type:'vector',tiles:['providerfixture://{z}/{x}/{y}'],minzoom:8,maxzoom:16,promoteId:'id'};
 style.sources.rails={type:'vector',tiles:['railfixture://{z}/{x}/{y}'],minzoom:3,maxzoom:18};
 if(arm==='candidate')style.sources.stationAnchor=validated.source;
 const request=async({url},controller=new AbortController())=>{
  const [scheme,path]=url.split('://'),[z,x,y]=path.split('/').slice(-3).map(Number);trace.push({scheme,z,x,y,phase:'start'});
  if(scheme==='stationprojectiontiles'){
   if(anchorHeld)await unblockAnchor;
   if(failed)throw Error('synthetic unavailable anchor');
   const value=await validated.request({url},controller);
   trace.push({scheme,z,x,y,phase:'ready',bytes:value.data.byteLength});return value;
  }
  if(scheme==='providerfixture'){
   if(providerHeld)await unblockProvider;
   const raw=payload(provider,P,z,x,y),data=localizeTile(raw,lang,{z,x,y});
   trace.push({scheme,z,x,y,phase:'ready',bytes:data.byteLength});return {data};
  }
  const data=payload(rail,'rail',z,x,y);trace.push({scheme,z,x,y,phase:'ready',bytes:data.byteLength});return {data};
 };
 const mount=document.getElementById('map');
 const flat=mountFlatMap({mount,style,styleURL:location.href,protocols:{read:request},requestedView:{center,zoom,bearing},onNavigate(){},onStatus(s){events.push(s)},
  interactiveLayer:id=>id.startsWith('station-'),getOverviewLanguage:()=>lang,getMongolianFont:(_,size)=>size+'px "Fixture Mongolian"',
  stationAnchorDescriptor:validated?.descriptor});
 const canvas=mount.querySelector('canvas'),ctx=canvas.getContext('2d'),frames=[];
 const clear=ctx.clearRect.bind(ctx),arc=ctx.arc.bind(ctx),fill=ctx.fill.bind(ctx),stroke=ctx.stroke.bind(ctx),fillText=ctx.fillText.bind(ctx);
 let lastArc=null;
 ctx.clearRect=(...a)=>{frames.push({arcs:[],text:[]});if(frames.length>60)frames.shift();return clear(...a)};
 ctx.arc=(x,y,r,...a)=>{lastArc=[x,y,r];return arc(x,y,r,...a)};
 ctx.fill=(...a)=>{if(lastArc&&ctx.fillStyle==='#fc00ff')frames.at(-1)?.arcs.push(lastArc);lastArc=null;return fill(...a)};
 ctx.stroke=(...a)=>{lastArc=null;return stroke(...a)};
 ctx.fillText=(t,x,y,...a)=>{const o=ctx.getTransform().transformPoint({x,y});frames.at(-1)?.text.push({t,x:o.x,y:o.y,vertical:/[\u1820-\u18aa]/u.test(t)});return fillText(t,x,y,...a)};
 function project(p){let a=flat.platformProjection.project(p);return [a.x,a.y]}
 const filtered=f=>f.properties.id===props.id;
 const hitAt=(at)=>flat.inspectionAt(at).filter(filtered).map(f=>({id:f.properties.id,layer:f.layer.id,geometry:f.geometry.coordinates,projection:f.atlasStationProjection??null,props:f.properties}));
 window.fixture={read(){
  const raw=flat.readSourcePoints('stations',[P]);const aux=flat.readSourcePoints('stationAnchor',[A]);
  const current=frames.at(-1)??{arcs:[],text:[]};
  const textHits=[];
  for(const t of current.text)for(const [dx,dy] of [[1,0],[3,3],[3,-3],[8,0],[-2,0],[-2,8],[0,8],[0,-8]]){
    const {lng,lat}=flat.platformProjection.unproject([t.x+dx,t.y+dy]);
    for(const h of hitAt([lng,lat]))if(h.layer.startsWith('station-detail-')&&!textHits.some(x=>x.layer===h.layer))textHits.push(h);
  }
  return {frame:current,textHits,frames:frames.slice(-25),rawState:raw.state,
    raw:raw.features.filter(filtered).map(f=>({geometry:f.geometry.coordinates,props:f.properties})),auxState:aux.state,
    source:project(s.source),anchor:project(s.anchor),providerPoint:project(coord),
    hitsAtSource:hitAt(s.source),hitsAtAnchor:hitAt(s.anchor),trace:trace.slice(),status:events.at(-1)??null};
 },releaseAnchor(){anchorHeld=false;releaseAnchor()},releaseProvider(){providerHeld=false;releaseProvider()},
 language(next){lang=next;const revised=structuredClone(style);revised.sources.stations.tiles=['providerfixture://'+next+'/{z}/{x}/{y}'];flat.setStyle(revised)},
 move(z,dx=0,dy=0){flat.moveTo({center:[center[0]+dx,center[1]+dy],zoom:z,bearing})},close(){flat.close()}};
};
