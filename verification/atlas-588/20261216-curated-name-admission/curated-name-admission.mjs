// Deterministic offline #588 curated-name admission experiment.
// Exact helper slice as of main 0689d079c27b7d13c1b61e8f09c55327e0f439f9.
// #642 27d1b937fbc505dc0466940083f2bd56035b90a3 adds only a publisher
// declaration in this slice; the name-admission functions themselves are unchanged.
// No HTTP, MapLibre/Canvas UI, browser timing or live provider access.
// Node: node curated-name-admission.mjs
const STOCK = "const MAJOR_NAME_ZOOMS=[8],MAJOR_NAME_TILES=256;\nlet majorStationData,majorStationSearchData,majorStationsPromise,stationTileFor=null,stationTileURL=null,majorStationGeneration=0;\nconst majorStationTiles=new Map();\nconst tileIdentity=id=>/^(node|way|relation)-[1-9]\\d*/.exec(String(id??''))?.[0];\nfunction majorNameTile(language,z,x,y){\n const key=`${language}/${z}/${x}/${y}`;\n if(majorStationTiles.has(key)){const value=majorStationTiles.get(key);majorStationTiles.delete(key);majorStationTiles.set(key,value);return value;}\n const url=stationTileURL.replace('{z}',z).replace('{x}',x).replace('{y}',y);\n const promise=Promise.all([stationTileFor(url,language),labels]).then(([data,code])=>{\n  const byIdentity=new Map();\n  for(const layer of Object.values(code.readTile(data).layers))for(let i=0;i<layer.length;i++){\n   const p=layer.feature(i).properties,identity=tileIdentity(p.id);\n   if(identity&&p.atlas_name&&!byIdentity.has(identity))byIdentity.set(identity,p);\n  }\n  return byIdentity;\n });\n promise.catch(()=>majorStationTiles.delete(key));\n majorStationTiles.set(key,promise);\n while(majorStationTiles.size>MAJOR_NAME_TILES)majorStationTiles.delete(majorStationTiles.keys().next().value);\n return promise;\n}\n// The tile holding a point, and its four neighbours: the provider places a\n// grouped station at the group's centre, which can lie across an edge.\nfunction majorNameTiles([lon,lat],z){\n const n=2**z,s=Math.sin(Math.max(-85.05,Math.min(85.05,lat))*Math.PI/180);\n const x=((Math.floor((lon+180)/360*n))%n+n)%n,y=Math.max(0,Math.min(n-1,Math.floor((.5-Math.log((1+s)/(1-s))/(4*Math.PI))*n)));\n return [[x,y],[(x+1)%n,y],[(x+n-1)%n,y],[x,Math.min(n-1,y+1)],[x,Math.max(0,y-1)]];\n}\nasync function majorStationName(feature,language){\n const identities=new Set(String(feature.properties.osm_ids||feature.properties.id||'').split(';').filter(Boolean));\n for(const z of MAJOR_NAME_ZOOMS)for(const [x,y] of majorNameTiles(feature.geometry.coordinates,z)){\n  // A tile that fails is skipped; the remaining candidates may still name it.\n  const found=await majorNameTile(language,z,x,y).catch(()=>null);\n  for(const id of identities){const p=found?.get(id);if(p)return p;}\n }\n return null;\n}\n";
const candidate = STOCK
  .replace('majorStationName(feature,language)', 'majorStationName(feature,language,isCurrent=()=>true)')
  .replace('  const found=await majorNameTile', '  if(!isCurrent())return null;\n  const found=await majorNameTile')
  .replace('  for(const id of identities)', '  if(!isCurrent())return null;\n  for(const id of identities)');
const check = (condition, detail) => { if (!condition) throw new Error(JSON.stringify(detail)); };
const station=(id,lon)=>({properties:{id},geometry:{coordinates:[lon,0]}});
const A=station('node-1',0), B=station('node-2',120);
const props=(id,name)=>({id,atlas_name:name});
const turns=async()=>{for(let i=0;i<60;i++)await Promise.resolve();};
const engine = impl => {
 const reads=[];
 const source = (url,language)=>new Promise((resolve,reject)=>reads.push({url,language,resolve,reject,done:false}));
 const labels=Promise.resolve({readTile: rows=>({layers:[{length:rows.length,feature:i=>({properties:rows[i]})}]})});
 const fn=new Function('read','reader',impl+'\nstationTileURL="fixture/{z}/{x}/{y}"; stationTileFor=read; const labels=reader; return {majorStationName,majorNameTiles};')(source,labels);
 const urlFor=(feature,index)=>'fixture/8/'+fn.majorNameTiles(feature.geometry.coordinates,8)[index].join('/');
 const release=(i,rows=[])=>{const r=reads[i];check(r&&!r.done,{i,reads:reads.length});r.done=true;r.resolve(rows);};
 const drain=async(resolver)=>{let iterations=0;while(reads.some(x=>!x.done)){check(++iterations<80,{iterations});for(let i=0;i<reads.length;i++)if(!reads[i].done)release(i,resolver(reads[i]));await turns();}};
 return {...fn,reads,release,drain,urlFor};
};
async function run(impl) {
 const out={};
 for(const mode of ['steady', 'disjoint', 'overlap', 'return', 'language', 'inspector']) {
  const s=engine(impl);let gen=1;const call=(f,lang,g)=>s.majorStationName(f,lang,()=>g===gen);
  const first=mode==='inspector'?s.majorStationName(A,'en'):call(A,'en',1);
  await turns();check(s.reads.length===1,mode);
  const futures=[first];
  const target=mode==='disjoint'?B:A;
  const lang=mode==='language'?'fr':'en';
  if(!['steady','inspector'].includes(mode)) {
   gen=2; futures.push(call(mode==='return'?B:target,lang,2)); await turns();
   if (mode==='return'){gen=3;futures.push(call(A,'en',3));await turns();}
  }
  if(mode==='inspector')gen=99;
  await s.drain(read=>read.url===s.urlFor(target,4)&&read.language===lang?[props(target.properties.id,'translated-'+lang)]:[]);
  const results=(await Promise.all(futures)).map(v=>v?.atlas_name??null);
  out[mode]=[s.reads.length,results];
  check(results.at(-1)==='translated-'+lang,{mode,results,reads:s.reads.length});
 }
 return out;
}
// Failed tile is allowed to fall through on current work; stale evicted
// work may finish or fail but cannot add new entries after the failure.
async function rejectedFirst(impl,becomesStale) {
 const s=engine(impl);let current=true;
 const first=s.majorStationName(A,'en',()=>current);
 await turns();current=!becomesStale;s.reads[0].done=true;s.reads[0].reject(Error('synthetic first tile failed'));
 await turns();
 await s.drain(r=>r.url===s.urlFor(A,4)?[props('node-1','fallback')]:[]);
 return [s.reads.length,(await first)?.atlas_name??null];
}
const stock=await run(STOCK), guarded=await run(candidate);
stock.firstFailed = await rejectedFirst(STOCK,false);
guarded.firstFailed = await rejectedFirst(candidate,false);
stock.failedAfterSupersession = await rejectedFirst(STOCK,true);
guarded.failedAfterSupersession = await rejectedFirst(candidate,true);
check(JSON.stringify(stock.firstFailed)==='[5,"fallback"]',stock);
check(JSON.stringify(guarded.firstFailed)==='[5,"fallback"]',guarded);
check(JSON.stringify(stock.failedAfterSupersession)==='[5,"fallback"]',stock);
check(JSON.stringify(guarded.failedAfterSupersession)==='[1,null]',guarded);
for(const [k,before,after] of [['steady',5,5],['disjoint',10,6],['overlap',5,5],['return',10,6],['language',10,6],['inspector',5,5]]){
 check(stock[k][0]===before&&guarded[k][0]===after,{k,stock,guarded});
}
console.log(JSON.stringify({stock,guarded},null,2));
