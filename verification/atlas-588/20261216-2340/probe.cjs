const fs=require('fs'); const {chromium}=require('playwright');
const app=fs.readFileSync('app.mjs','utf8');
let excerpt=app.slice(app.indexOf('const MAJOR_NAME_ZOOMS'),app.indexOf('let previousTileMode;')).replace('import.meta.url','location.href');
if(process.env.CANDIDATE){
 excerpt=excerpt.replace('async function majorStationName(feature,language){', `let latestOverviewDemand=new Set();
function permitOverviewRead(feature,language,source){
 const selected=currentFeature?.source==='stationMajor'&&!$('details').hidden&&currentFeature.properties?.id===feature.properties.id;
 return ready&&language===settings.language&&source===map.getSource('stationMajor')&&
 (selected||(settings.stations&&settings.background!=='satellite'&&map.getZoom()>=3&&map.getZoom()<7&&latestOverviewDemand.has(feature.id)));
}
async function majorStationName(feature,language,isNeeded=()=>true){`)
 .replace('  const found=await majorNameTile', '  if(!isNeeded())return null;\n  const found=await majorNameTile')
 .replace('  for(const id of identities)', '  if(!isNeeded())return null;\n  for(const id of identities)')
 .replace('  // Publish locations immediately', '  latestOverviewDemand=new Set(wanted.map(f=>f.id));\n  // Publish locations immediately')
 .replace('wanted.map(f=>majorStationName(f,language).catch', 'wanted.map(f=>majorStationName(f,language,()=>permitOverviewRead(f,language,source)).catch');
}
const fallback=fs.readFileSync(process.env.ATLAS_FALLBACK || 'station-fallback.mjs','utf8').match(/export function shouldRefreshCuratedStationSource\([\s\S]*?\n\}/)[0].slice(7);
(async()=>{
const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--disable-dev-shm-usage','--disable-background-networking']});
try{
const p=await b.newPage({viewport:{width:660,height:470}});
let extra=[],errors=[];
p.on('pageerror',e=>errors.push(String(e)));
await p.route('**/*',r=>{
 const path=new URL(r.request().url()).pathname;
 if(path==='/')return r.fulfill({contentType:'text/html',body:'<!doctype html><div id="map" style="width:640px;height:450px"></div>'});
 if(path.endsWith('/0-255.pbf'))return r.fulfill({contentType:'application/x-protobuf',body:fs.readFileSync('glyph.pbf')});
 extra.push(r.request().url()); return r.abort();
});
await p.goto('http://127.0.0.1:38879/');
await p.addScriptTag({path:'maplibre-gl-5.24.0-atlas.12.js'});
const results=await p.evaluate(async ({excerpt,fallback,candidate})=>{
const check=(pass,ctx)=>{if(!pass)throw Error(JSON.stringify(ctx));};
const pause=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
const until=async (test,msg)=>{for(let i=0;i<90;i++){const r=test();if(r)return r; await pause();}throw Error(JSON.stringify(msg()));};
const g=(features)=>({type:'FeatureCollection',features});

const features=[['node-1',0.1],['way-1',0.5],['relation-1',1.0]].map(([id,x],i)=>({type:'Feature',id:i+1,geometry:{type:'Point',coordinates:[x,0]},properties:{tier:3,id,name:id}}));
const cases=[];
for(const kind of ['partial-overlap','source-replaced','partial-with-inspector']){
 const reads=[],attempts=[],details=[];
 const map=new maplibregl.Map({container:'map',attributionControl:false,center:[0,0],zoom:5.5,style:{version:8,glyphs:location.origin+'/{fontstack}/{range}.pbf',sources:{stationMajor:{type:'geojson',data:g([])}},layers:[]}});
 await new Promise((resolve,reject)=>{map.once('load',resolve);map.once('error',e=>reject(e.error));});
 const addLayers=()=>{
 map.addLayer({id:'dots',type:'circle',source:'stationMajor',paint:{'circle-radius':4}});
 map.addLayer({id:'names',type:'symbol',source:'stationMajor',layout:{'text-field':['get','atlas_name'],'text-size':15,'text-offset':[0,1.2],'text-allow-overlap':true}});
 };
 addLayers();
 const half=map.getBounds().getEast();
 const left=.75-half-10,right=.3+half+10;
 const settings={stations:true,background:'map',language:'en'};
 const lookup=Promise.resolve({readTile:items=>({layers:[{length:items.length,feature:i=>({properties:items[i]})}]})});
 const xs=excerpt.replace('const found=await majorNameTile','attempts.push([feature.properties.id,x,y,sourceId()]); const found=await majorNameTile');
 const f=new Function('map','settings','labels','read','features','details','attempts','sourceId',fallback+'\n'+xs+
 "\nlet ready=true, currentFeature;const $=()=>({hidden:false}), rareHanBlocks=()=>{};const showDetails=o=>details.push(o.properties.atlas_name);"+
 "\nstationTileFor=read;stationTileURL='fixture/{z}/{x}/{y}';majorStationData={type:'FeatureCollection',features};"+
 "\nreturn {updateMajorStations,inspect:()=>{currentFeature={source:'stationMajor',properties:{...features[0].properties}};renameOpenMajorStation()}};")(
 map,settings,lookup,(url,language)=>new Promise(resolve=>reads.push({url,language,resolve,done:false})),features,details,attempts,()=>phase);
 let phase='old';
 for(const x of [left]){map.jumpTo({center:[x,0]});f.updateMajorStations();}
 await until(()=>attempts.length===2,()=>({kind,attempts,left,right,half}));
 check(attempts.map(x=>x[0]).join()==='node-1,way-1',{kind,attempts});
 check(reads.length===1,{kind,reads});
 if(kind==='partial-with-inspector'){f.inspect();await until(()=>attempts.length===3,()=>({kind,attempts}));}
 if(kind==='source-replaced'){
   map.removeLayer('names');map.removeLayer('dots');map.removeSource('stationMajor');
   map.addSource('stationMajor',{type:'geojson',data:g([])});addLayers();
 }
 phase='new';
 map.jumpTo({center:[right,0]});f.updateMajorStations();
 await until(()=>attempts.some(x=>x[0]==='relation-1'),()=>({kind,attempts}));
 check(reads.length===1,{kind,reads});
 reads[0].done=true;reads[0].resolve([]);
 await until(()=>reads.length===2,()=>({kind,attempts}));
 await pause();
 const second=attempts.filter(x=>x[1]===129);
 check(second.some(x=>x[0]==='way-1')&&second.some(x=>x[0]==='relation-1'),{kind,second});
 check(second.filter(x=>x[0]==='node-1').length===(kind==='partial-with-inspector'?2:(candidate?0:1)),{kind,second});
 check(second.filter(x=>x[0]==='way-1').length===(candidate&&kind==='source-replaced'?1:2),{kind,second});
 reads[1].done=true;reads[1].resolve(features.map(f=>({id:f.properties.id,atlas_name:f.properties.id,name:f.properties.id})));
 map.jumpTo({center:[.5,0]});
 // Move only the camera to observe the already-published source; no new request.
 const names=()=>[...new Set(map.queryRenderedFeatures({layers:['names']}).map(f=>f.properties.atlas_name))].sort();
 await until(()=>names().includes('way-1')&&names().includes('relation-1'),()=>({kind,attempts,names:names()}));
 check(!names().includes('node-1'),{kind,names:names()});
 if(kind==='partial-with-inspector')await until(()=>details.includes('node-1'),()=>({kind,details}));
 cases.push({kind,attempts,physical:reads.map(r=>r.url),rendered:names(),details});map.remove();
}
return cases;
},{excerpt,fallback,candidate:!!process.env.CANDIDATE});
if(extra.length||errors.length) throw Error(JSON.stringify({extra,errors}));
console.log(JSON.stringify({renderer:'MapLibre atlas.12; SwiftShader real WebGL',chromium:b.version(),unexpectedRequests:extra,results},null,2));
}finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
