// Offline call-site replay for Railway Atlas #588. No HTTP or browser claims.
// Exact main app.mjs helper/update slice at 0689d079c27b7d13c1b61e8f09c55327e0f439f9;
// the only harness transformation in stock is replacing import.meta.url for a Function body.
const SRC="const MAJOR_NAME_ZOOMS=[8],MAJOR_NAME_TILES=256;\nlet majorStationData,majorStationSearchData,majorStationsPromise,stationTileFor=null,stationTileURL=null,majorStationGeneration=0;\nconst majorStationTiles=new Map();\nconst tileIdentity=id=>/^(node|way|relation)-[1-9]\\d*/.exec(String(id??''))?.[0];\nfunction majorNameTile(language,z,x,y){\n const key=`${language}/${z}/${x}/${y}`;\n if(majorStationTiles.has(key)){const value=majorStationTiles.get(key);majorStationTiles.delete(key);majorStationTiles.set(key,value);return value;}\n const url=stationTileURL.replace('{z}',z).replace('{x}',x).replace('{y}',y);\n const promise=Promise.all([stationTileFor(url,language),labels]).then(([data,code])=>{\n  const byIdentity=new Map();\n  for(const layer of Object.values(code.readTile(data).layers))for(let i=0;i<layer.length;i++){\n   const p=layer.feature(i).properties,identity=tileIdentity(p.id);\n   if(identity&&p.atlas_name&&!byIdentity.has(identity))byIdentity.set(identity,p);\n  }\n  return byIdentity;\n });\n promise.catch(()=>majorStationTiles.delete(key));\n majorStationTiles.set(key,promise);\n while(majorStationTiles.size>MAJOR_NAME_TILES)majorStationTiles.delete(majorStationTiles.keys().next().value);\n return promise;\n}\n// The tile holding a point, and its four neighbours: the provider places a\n// grouped station at the group's centre, which can lie across an edge.\nfunction majorNameTiles([lon,lat],z){\n const n=2**z,s=Math.sin(Math.max(-85.05,Math.min(85.05,lat))*Math.PI/180);\n const x=((Math.floor((lon+180)/360*n))%n+n)%n,y=Math.max(0,Math.min(n-1,Math.floor((.5-Math.log((1+s)/(1-s))/(4*Math.PI))*n)));\n return [[x,y],[(x+1)%n,y],[(x+n-1)%n,y],[x,Math.min(n-1,y+1)],[x,Math.max(0,y-1)]];\n}\nasync function majorStationName(feature,language){\n const identities=new Set(String(feature.properties.osm_ids||feature.properties.id||'').split(';').filter(Boolean));\n for(const z of MAJOR_NAME_ZOOMS)for(const [x,y] of majorNameTiles(feature.geometry.coordinates,z)){\n  // A tile that fails is skipped; the remaining candidates may still name it.\n  const found=await majorNameTile(language,z,x,y).catch(()=>null);\n  for(const id of identities){const p=found?.get(id);if(p)return p;}\n }\n return null;\n}\nfunction updateMajorStations(){\n if(!shouldRefreshCuratedStationSource({ready,stationsEnabled:settings.stations,background:settings.background,zoom:map.getZoom()}))return;\n const source=map.getSource('stationMajor'),language=settings.language;\n stationTileURL ||= map.getSource('stations')?.tiles?.[0]?.replace(/^atlasstation:\\/\\/[^/]+\\//,'');\n if(!source)return;\n const generation=++majorStationGeneration,zoom=map.getZoom(),bounds=map.getBounds();\n majorStationsPromise ||= majorStationData?Promise.resolve(majorStationData):fetch(new URL(`major-stations.geojson?v=${assetVersion}`,import.meta.url)).then(r=>{if(!r.ok)throw new Error(`HTTP ${r.status}`);return r.json();}).catch(error=>{majorStationsPromise=undefined;throw error;});\n majorStationsPromise.then(async data=>{\n  // Keep every curated location, but fetch names only at their label tier.\n  // A dot must not disappear just because a hub's name is deferred.\n  const west=bounds.getWest()-10,east=bounds.getEast()+10,south=bounds.getSouth()-10,north=bounds.getNorth()+10;\n  // Into the world copy the view shows, however far it was panned.\n  const centre=(west+east)/2;\n  const visible=data.features.filter(f=>{const [lon,lat]=f.geometry.coordinates,l=lon+360*Math.round((centre-lon)/360);return l>=west&&l<=east&&lat>=south&&lat<=north;});\n  const visibleIDs=new Set(visible.map(f=>f.id));\n  const wanted=zoom<7?visible.filter(f=>(f.properties.tier??7)<=Math.floor(zoom)):[];\n  if(generation!==majorStationGeneration||!ready||language!==settings.language||source!==map.getSource('stationMajor'))return;\n  // Publish locations immediately, before provider requests or rare-Han fonts\n  // settle. Only already-renderable names from this language may be reused.\n  const existing=new Map((majorStationSearchData?.language===language?majorStationSearchData.features:[]).map(f=>[f.id,f]));\n  const points=data.features.map(f=>existing.get(f.id)||(visibleIDs.has(f.id)?{...f,properties:{...f.properties,name:'',atlas_name:''}}:null)).filter(Boolean);\n  majorStationSearchData={type:'FeatureCollection',language,features:points};\n  source.setData({type:'FeatureCollection',features:points});\n  // Provider metadata and the name adapter are optional for local geometry.\n  if(zoom>=7||!stationTileFor||!stationTileURL)return;\n  const named=await Promise.all(wanted.map(f=>majorStationName(f,language).catch(()=>null)));\n  if(generation!==majorStationGeneration||!ready||language!==settings.language||source!==map.getSource('stationMajor'))return;\n  const names=new Map(wanted.map((f,i)=>[f.id,named[i]]));\n  // Hubs named earlier for this language keep their names off-view, so\n  // panning back does not blank them while their tiles are read again.\n  const previous=new Map((majorStationSearchData?.language===language?majorStationSearchData.features:[]).map(f=>[f.id,f]));\n  const features=data.features.map(f=>{\n   const p=names.get(f.id);\n   if(p)return {...f,properties:{...f.properties,name:p.name,localized_name:p.localized_name,atlas_name:p.atlas_name,atlas_language:language,atlas_name_source:'provider'}};\n   // A location is always present when in view, independently of whether\n   // its translated name has been fetched or has label priority yet.\n   return previous.get(f.id)||(visibleIDs.has(f.id)?{...f,properties:{...f.properties,name:'',atlas_name:''}}:null);\n  }).filter(Boolean);\n  // These names reach the map as GeoJSON, not through a tile protocol, so\n  // their rare Han slices load here (the layers draw atlas_name, else name).\n  const glyphs=new Set();for(const f of features)rareHanBlocks(f.properties.atlas_name||f.properties.name,glyphs);\n  if(glyphs.size){await rareHanFonts.ensure(glyphs);if(generation!==majorStationGeneration||!ready||language!==settings.language||source!==map.getSource('stationMajor'))return;}\n  majorStationSearchData={type:'FeatureCollection',language,features};\n  source.setData({type:'FeatureCollection',features});\n }).catch(error=>console.warn('Major station names unavailable:',error.message));\n}\n";
const RULE="function shouldRefreshCuratedStationSource({ready,stationsEnabled,background,zoom}) {\n  // The camera's raw maximum zoom depends on the More detail setting.\n  // Curated geometry remains reusable at every zoom once activated at z3.\n  return Boolean(ready && stationsEnabled && background!=='satellite' &&\n    Number.isFinite(zoom) && zoom>=3);\n}";
const checked=(ok,v)=>{if(!ok)throw Error(JSON.stringify(v));};
const A={id:1,properties:{id:'node-1',tier:3,name:'A'},geometry:{coordinates:[0,0]}};
const B={id:2,properties:{id:'node-2',tier:3,name:'B'},geometry:{coordinates:[120,0]}};
const props=(f,lang)=>({id:f.properties.id,atlas_name:f.properties.name+'/'+lang,name:f.properties.name+'/'+lang});
const flush=async()=>{for(let i=0;i<100;i++)await Promise.resolve();};

function sourceFor(variant) {
 let s=SRC.replace('import.meta.url',"'https://fixture.invalid/app.mjs'");
 if (variant==='stock')return s;
 s=s.replace('majorStationName(feature,language)', 'majorStationName(feature,language,isCurrent=()=>true)')
    .replace('  const found=await majorNameTile', '  if(!isCurrent())return null;\n  const found=await majorNameTile')
    .replace('  for(const id of identities)', '  if(!isCurrent())return null;\n  for(const id of identities)');
 const gen='generation===majorStationGeneration&&ready&&settings.language===language&&source===map.getSource(\'stationMajor\')';
 const live=`(${gen})&&inLiveNameView(f)`;
 if(variant==='live')s=s.replace(' const named=await',` const inLiveNameView=f=>{
  const zoomNow=map.getZoom(),b=map.getBounds(),w=b.getWest()-10,e=b.getEast()+10;
  if(!(zoomNow<7)||!shouldRefreshCuratedStationSource({ready,stationsEnabled:settings.stations,background:settings.background,zoom:zoomNow})||(f.properties.tier??7)>Math.floor(zoomNow))return false;
  const [lon,lat]=f.geometry.coordinates,l=lon+360*Math.round(((w+e)/2-lon)/360);
  return l>=w&&l<=e&&lat>=b.getSouth()-10&&lat<=b.getNorth()+10;
 };
 const named=await`);
 return s.replace('majorStationName(f,language).catch', `majorStationName(f,language,()=>${variant==='live'?live:gen}).catch`);
}

function make(variant) {
 let centre=0,zoom=6,workingSource={setData:d=>writes.push(d.features.map(f=>[f.id,f.properties.atlas_name]))};
 const reads=[],writes=[],settings={stations:true,background:'hybrid',language:'en'};
 const lon=()=>centre;
 const map={getZoom:()=>zoom,getBounds:()=>({getWest:()=>lon()-1,getEast:()=>lon()+1,getSouth:()=>-4,getNorth:()=>4}),
   getSource:id=>id==='stationMajor'?workingSource:{tiles:['fixture/{z}/{x}/{y}']}};
 const fetch=()=>{throw Error('unexpected network');};
 const log={warn:(...x)=>{throw Error(x.join(' '));}};
 const labels=Promise.resolve({readTile:items=>({layers:[{length:items.length,feature:i=>({properties:items[i]})}]})});
 const hooks=new Function('map','settings','labels','fetch','console','stationData','reader',
   RULE+'\n'+sourceFor(variant)+
   '\nconst ready=true,rareHanBlocks=()=>{},rareHanFonts={ensure:async()=>{}};'+
   '\nmajorStationData=stationData; stationTileFor=reader; return {updateMajorStations,majorNameTiles};')(
   map,settings,labels,fetch,log,{features:[A,B]},(url,lang)=>new Promise(resolve=>reads.push({url,lang,resolve,done:false})));
 const url=(f,i)=>'fixture/8/'+hooks.majorNameTiles(f.geometry.coordinates,8)[i].join('/');
 const drain=async()=>{
  let count=0;while(reads.some(x=>!x.done)){checked(++count<50,'read loop');
    for(const r of reads)if(!r.done){r.done=true;r.resolve([A,B].filter(f=>r.url===url(f,4)).map(f=>props(f,r.lang)));}
    await flush();
  }
 };
 return {reads,writes,settings,drain,update:hooks.updateMajorStations,
  pan:c=>{centre=c;},zoom:z=>{zoom=z;},returnToLiveSource:()=>{workingSource={setData:d=>writes.push(d.features.map(f=>[f.id,f.properties.atlas_name]))};}};
}
async function scenario(variant,mode) {
 const s=make(variant);s.update();await flush();checked(s.reads.length===1,{variant,mode});
 if(mode==='pan-before-moveend'||mode==='reverse-after-cancellation')s.pan(120);
 if(mode==='zoom-before-moveend')s.zoom(7);
 if(mode==='hide-before-boundary')s.settings.stations=false;
 if(mode==='overlap-during-move')s.pan(2);
 if(mode==='explicit-language-change'){s.settings.language='fr';s.update();await flush();}
 if(mode==='return-before-moveend'){s.pan(120);s.pan(0);}
 if(mode==='move-west-world-copy')s.pan(-360);
 await s.drain();
 const before=s.reads.length;
 const pending=s.writes.at(-1);
 if(mode==='reverse-after-cancellation'){s.pan(0);await flush();s.update();await flush();await s.drain();}
 if(mode==='pan-before-moveend'){s.update();await flush();await s.drain();}
 return {before,after:s.reads.length,pending,last:s.writes.at(-1)};
}
const result={};
for(const mode of ['steady','pan-before-moveend','zoom-before-moveend','hide-before-boundary','overlap-during-move','explicit-language-change','return-before-moveend','reverse-after-cancellation','move-west-world-copy']){
 result[mode]={};
 for(const v of ['stock','generation','live'])result[mode][v]=await scenario(v,mode);
}
for(const [mode,wanted] of Object.entries({
 steady:[5,5,5], 'pan-before-moveend':[5,5,1], 'zoom-before-moveend':[5,5,1],
 'hide-before-boundary':[5,5,1], 'overlap-during-move':[5,5,5], 'explicit-language-change':[10,6,6], 'return-before-moveend':[5,5,5], 'reverse-after-cancellation':[5,5,1], 'move-west-world-copy':[5,5,5],
})){
 const s=result[mode];checked(Object.values(s).every((x,i)=>x.before===wanted[i]),{mode,s,wanted});
 const terminal=mode==='pan-before-moveend'?[2,'B/en']:mode==='explicit-language-change'?[1,'A/fr']:['steady','overlap-during-move','return-before-moveend','reverse-after-cancellation','move-west-world-copy'].includes(mode)?[1,'A/en']:null;
 if(terminal)checked(Object.values(s).every(x=>x.last.some(row=>JSON.stringify(row)===JSON.stringify(terminal))),{mode,s,terminal});
}
checked(result['pan-before-moveend'].live.after===6, result['pan-before-moveend']);
checked(result['reverse-after-cancellation'].live.pending[0][1]===''&&result['reverse-after-cancellation'].live.after===5,result['reverse-after-cancellation']);
console.log(JSON.stringify(Object.fromEntries(Object.entries(result).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).map(([f,d])=>[f,[d.before,d.after,d.last]]))])),null,2));
