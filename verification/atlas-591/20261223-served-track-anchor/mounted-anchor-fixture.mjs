import {mountFlatMap} from './styles/flat-mount.mjs';
import {createStationViewPaint} from './styles/station-world.mjs';
import {localizeTile} from './styles/tile-labels.mjs';
import geojsonvt from 'geojson-vt';
import encode from 'vt-pbf';
import world from './styles/world.style.json';
import {stationPoint} from '__EVIDENCE_DIR__/station-point.mjs';
import {stationAnchorIndex,resolveStationAnchor} from '__EVIDENCE_DIR__/station-served-anchor.mjs';
import tavan from '__EVIDENCE_DIR__/tavan.json';
import tolgoit from '__EVIDENCE_DIR__/tolgoit.json';
const raw={tavan,tolgoit};
const srcLayer={stations:'standard_railway_text_stations',railway:'railway_line_high'};
let current;
window.mountFixture=({name,arm,zoom,label='both'})=>{
 const f=raw[name],station=f.elements.find(e=>e.type==='node'&&e.id===f.station);
 const s=stationPoint(station),a=resolveStationAnchor(s,stationAnchorIndex(f.elements),{snapshotId:'bounded-api-same-fixture'});
 const chosen=arm==='candidate'?a.anchor:s, center=[a.anchor.lon,a.anchor.lat];
 const text=label==='vertical'?station.tags['name:mn-Mong']:label==='reverse'?station.tags['name:mn-Mong']+' '+station.tags['name:mn']:label==='long'?station.tags['name:mn']+' Улаанбаатар '+station.tags['name:mn-Mong']:station.tags.name;
 const features={stations:[{type:'Feature',id:f.station,properties:{id:s.id,feature:s.feature,station:s.station,state:'present',station_size:'normal',name:text,source_lon:s.lon,source_lat:s.lat,source_version:s.osm_version},geometry:{type:'Point',coordinates:[chosen.lon,chosen.lat]}}],railway:f.elements.filter(e=>e.type==='way'&&e.tags.railway==='rail').map(w=>({type:'Feature',id:w.id,properties:{id:w.id+'-0',feature:'rail',state:'present',service:w.tags.service??''},geometry:{type:'LineString',coordinates:w.geometry.map(p=>[p.lon,p.lat])}}))};
 const tiles=Object.fromEntries(Object.entries(features).map(([k,v])=>[k,geojsonvt({type:'FeatureCollection',features:v},{maxZoom:16,indexMaxZoom:8,indexMaxPoints:0,tolerance:0,extent:4096,buffer:64})]));
 const ids=['infrastructure-tracks','station-stations-dots',s.feature==='halt'?'station-detail-halt-names':'station-detail-normal-names'];
 const style={version:8,sources:Object.fromEntries(Object.keys(srcLayer).map(id=>[id,{type:'vector',tiles:['fixture://'+id+'/{z}/{x}/{y}'],minzoom:12,maxzoom:16}])),layers:[{id:'background',type:'background',paint:{'background-color':'#ffffff'}},...ids.map(id=>{const l=world.layers.find(l=>l.id===id);return l.type==='circle'?{...l,paint:{...l.paint,...createStationViewPaint()(l,'infrastructure',zoom,1)}}:l})]};
 const trace=[];let frames=[];
 const protocol={async read({url}){const u=new URL(url),[z,x,y]=u.pathname.slice(1).split('/').map(Number),k=u.hostname;trace.push({k,z,x,y});const tile=tiles[k].getTile(z,x,y);if(!tile)return {data:new ArrayBuffer(0)};const inp=encode.fromGeojsonVt({[srcLayer[k]]:tile},{version:2,extent:4096});return {data:localizeTile(inp.buffer.slice(inp.byteOffset,inp.byteOffset+inp.byteLength),'local',{z,x,y})}}};
 const mount=document.querySelector('#map');const flat=mountFlatMap({mount,style,styleURL:location.href,protocols:protocol,requestedView:{center,zoom,bearing:0},onNavigate(){},onStatus(){},interactiveLayer:()=>true,stationPaint:(l,z,g)=>createStationViewPaint()(l,'infrastructure',z,g),getMongolianFont:(_,size)=>size+'px "Fixture Mongolian"'});
 const canvas=mount.querySelector('canvas'),ctx=canvas.getContext('2d');
 const clear=ctx.clearRect.bind(ctx),arc=ctx.arc.bind(ctx),stroke=ctx.stroke.bind(ctx),fillText=ctx.fillText.bind(ctx);
 let lastArc;
 ctx.clearRect=(...args)=>{frames.push({arcs:[],text:[]});if(frames.length>40)frames.shift();return clear(...args)};
 ctx.arc=(x,y,r,...args)=>{lastArc=[x,y,r];return arc(x,y,r,...args)};
 ctx.stroke=(...args)=>{if(lastArc&&ctx.strokeStyle==='#657571')frames.at(-1)?.arcs.push([...lastArc,ctx.strokeStyle]);lastArc=null;return stroke(...args)};
 ctx.fillText=(t,x,y,...args)=>{const p=ctx.getTransform().transformPoint({x,y});frames.at(-1)?.text.push({t,x:p.x,y:p.y,mongolian:/[\u1820-\u18aa]/u.test(t)});return fillText(t,x,y,...args)};
 function project(p){const v=flat.platformProjection.project([p.lon,p.lat]);return [v.x,v.y]}
 function pointDistance(p,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],den=dx*dx+dy*dy;const t=den?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/den)):0;return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy)}
 function distanceToServingRail(p){const rails=f.elements.filter(e=>a.anchor.tracks.some(t=>t.id==='way-'+e.id));return Math.min(...rails.flatMap(w=>w.geometry.slice(1).map((v,i)=>pointDistance(p,project(w.geometry[i]),project(v)))))}
 window.fixture={read(){const frame=frames.at(-1)??{arcs:[],text:[]};const expected=project(chosen);const rings=frame.arcs.filter(v=>Math.hypot(v[0]-expected[0],v[1]-expected[1])<2);const marker=rings[0]??null;const source=flat.readSourcePoints('stations',[srcLayer.stations]);return {frame,marker,expected,realAnchor:project(a.anchor),sourcePoint:project(s),distanceToServingRail:marker?distanceToServingRail(marker):null,sourceState:source.state,stationIds:source.features.map(g=>g.properties.id),hits:flat.inspectionAt([chosen.lon,chosen.lat]).map(h=>({id:h.properties.id,source_lon:h.properties.source_lon,source_lat:h.properties.source_lat})),trace:trace.slice()};},move(dx=0,dy=0){flat.moveTo({center:[center[0]+dx,center[1]+dy],zoom,bearing:0})},close(){flat.close()}};
};
