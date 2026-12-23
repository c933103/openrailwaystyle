import {mountFlatMap} from './styles/flat-mount.mjs';
import {localizeTile} from './styles/tile-labels.mjs';
import encode from 'vt-pbf';
import world from './styles/world.style.json';
const layer=(id,color)=>{const l=world.layers.find(x=>x.id===id);return {...l,paint:{...l.paint,'text-color':color}}};
const sourceName={stationLow:'standard_railway_text_stations_low',stationMed:'standard_railway_text_stations_med'};
const rows={stationLow:[['node-7-train-train-station','Original',88,123]],stationMed:[['node-7-train-station','Updated',146,123],['way-7-train-station','Updated',186,170]]};
const center=[2.8125,Math.atan(Math.sinh(Math.PI*(1-2*32.5/64)))*180/Math.PI];
const make=(source,coord,features)=>{const inp=encode.fromGeojsonVt({[sourceName[source]]:{features:features.map(([id,name,x,y],i)=>({type:1,id:i+1,tags:{id,name,station_size:'small',feature:'station',station:'train',state:'present'},geometry:[[x,y]]}))}},{version:2,extent:256});return localizeTile(inp.buffer.slice(inp.byteOffset,inp.byteOffset+inp.byteLength),'local',coord)};
let hold=false,release,trace=[],failMed=false,status,renderCount=0,inspect=[];
const style={version:8,sources:Object.fromEntries(Object.keys(rows).map(id=>[id,{type:'vector',tiles:['fixture://'+id+'/{z}/{x}/{y}'],minzoom:6,maxzoom:6}])),layers:[{id:'background',type:'background',paint:{'background-color':'#fff'}},layer('station-stationLow-small-names','#ff0000'),layer('station-stationMed-small-names','#0000ff')]};
const protocol={async read({url},controller){const u=new URL(url),[z,x,y]=u.pathname.slice(1).split('/').map(Number),source=Object.keys(rows).find(s=>s.toLowerCase()===u.hostname.toLowerCase());trace.push({source,z,x,y});if(source==='stationMed'&&hold)await new Promise((resolve,reject)=>{release.push(resolve);controller.signal.addEventListener('abort',()=>reject(controller.signal.reason),{once:true})});if(source==='stationMed'&&failMed)throw Error('controlled provider failure');return {data:make(source,{z,x,y},z===6&&x===32&&y===32?rows[source]:[])};}};
const mount=document.querySelector('#map');
window.mountFixture=({pending=false,failure=false,zoom=6.5,curated=false}={})=>{
 function ll(x,y){return [(32+x/256)/64*360-180,Math.atan(Math.sinh(Math.PI*(1-2*(32+y/256)/64)))*180/Math.PI]}
 const styleArm=structuredClone(style);const curatedStationData={type:'FeatureCollection',features:[]};
 if(curated){styleArm.sources.stationMajor={type:'geojson',data:curatedStationData};styleArm.layers.push(layer('station-major-6-names','#009900'));curatedStationData.features.push({type:'Feature',geometry:{type:'Point',coordinates:ll(75,174)},properties:{id:'node-7',osm_ids:'node-7',tier:6,rank:1,name:'Curated',atlas_name:'Curated',atlas_language:curated==='stale'?'en':'local',station_size:'small'}})}
 hold=pending;release=[];failMed=failure;
 const flat=mountFlatMap({mount,style:styleArm,styleURL:location.href,protocols:protocol,requestedView:{center,zoom,bearing:0},onNavigate(){},onStatus(v){status=v;renderCount++},interactiveLayer:()=>true,onInspect(h){inspect.push(...h)},curatedStationData,getOverviewLanguage:()=> 'local'});
 const canvas=mount.querySelector('canvas');
 function pixels(){const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let red=0,blue=0,green=0;for(let i=0;i<data.length;i+=4){if(data[i+3]&&data[i]>150&&data[i+2]<75)red++;else if(data[i+3]&&data[i+2]>150&&data[i]<75)blue++;else if(data[i+3]&&data[i+1]>80&&data[i]<70&&data[i+2]<70)green++}return{red,blue,green}}

 window.fixture={read(){const low=flat.readSourcePoints('stationLow',[sourceName.stationLow]),med=flat.readSourcePoints('stationMed',[sourceName.stationMed]);let hits={};for(const [key,[x,y]] of Object.entries({low:[88,123],med:[146,123],way:[186,170],curated:[75,174]})){const p=flat.platformProjection.project(ll(x,y));const found=new Set();for(let dx=-40;dx<=40;dx+=5)for(let dy=-40;dy<=40;dy+=5){const q=flat.platformProjection.unproject([p.x+dx,p.y+dy]);for(const f of flat.inspectionAt([q.lng,q.lat]))found.add(f.properties.id)}hits[key]=[...found]}return{low:low.state,med:med.state,lowIds:low.features.map(f=>f.properties.id),medIds:med.features.map(f=>f.properties.id),status,renderCount,trace:trace.slice(),hits,...pixels()}},release(){hold=false;for(const r of release)r();release=[]},move(zoom,offset=0){flat.moveTo({center:[center[0]+offset,center[1]],zoom,bearing:0})},close(){flat.close()}};
};
