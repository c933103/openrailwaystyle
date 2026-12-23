import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
const [appPath,datasetPath,fallbackPath]=process.argv.slice(2);
const app=fs.readFileSync(appPath,'utf8');
const dataset=JSON.parse(fs.readFileSync(datasetPath,'utf8'));
const fallback=fs.readFileSync(fallbackPath,'utf8');
const core=app.slice(app.indexOf('const MAJOR_NAME_ZOOMS=[8]'),app.indexOf('let previousTileMode;'));
const condition=fallback.slice(fallback.indexOf('export function shouldRefreshCuratedStationSource('),fallback.indexOf('const TRACK_SOURCES',fallback.indexOf('export function shouldRefreshCuratedStationSource('))).replace('export function','function');
assert(core.startsWith('const MAJOR_NAME_ZOOMS=[8]')&&core.includes('function renameOpenMajorStation()')&&condition.includes("background!=='satellite'"));
const fixtureFactory=new Function('s','tile','dataset',`
let ready=true,currentFeature=null;
const assetVersion='fixture',settings=s.settings,map={getZoom:()=>s.zoom,getBounds:()=>({getWest:()=>s.bounds[0],getSouth:()=>s.bounds[1],getEast:()=>s.bounds[2],getNorth:()=>s.bounds[3]}),getSource:id=>id==='stationMajor'?s.source:{tiles:['https://fixture.invalid/{z}/{x}/{y}']}};
const labels=Promise.resolve({readTile:data=>({layers:{fixture:{length:data.length,feature:i=>({properties:data[i]})}}})});
const $=()=>s.panel,rareHanBlocks=()=>{},rareHanFonts={ensure:async()=>{}},showDetails=f=>s.details.push(f.properties.atlas_name);
${condition}
${core.replace('import.meta.url',"'https://fixture.invalid/styles/app.mjs'")}
majorStationData=dataset; stationTileFor=tile; stationTileURL='https://fixture.invalid/{z}/{x}/{y}';
return {majorNameTile,majorStationName,majorNameTiles,majorStationTiles,updateMajorStations,renameOpenMajorStation,select:f=>{currentFeature=f},setReady:v=>{ready=v}};
`);
const wait=()=>new Promise(resolve=>setImmediate(resolve));
function makeProvider(){
 const reads=[],byKey=new Map();
 return {reads,byKey,tile(url,language){const key=language+'/'+new URL(url).pathname.slice(1);let resolve,reject;const value=new Promise((a,b)=>{resolve=a;reject=b});const call={key,resolve,reject};reads.push(call);if(!byKey.has(key))byKey.set(key,[]);byKey.get(key).push(call);return value;},async emptyAll(){for(let i=0;i<20;i++){for(const c of reads)c.resolve([]);await wait();}}};
}
const f=dataset.features.find(x=>x.properties.tier===3);
const other=dataset.features.find(x=>x.properties.tier===3&&Math.abs(x.geometry.coordinates[0]-f.geometry.coordinates[0])>90&&Math.abs(x.geometry.coordinates[1]-f.geometry.coordinates[1])>10);
assert(f&&other);
const id=String(f.properties.osm_ids||f.properties.id).split(';')[0], sample={id,atlas_name:'fixture name',name:'fixture name',localized_name:'fixture name'};
function state(){const s={settings:{stations:true,background:'map',language:'en'},zoom:6.5,bounds:bounds(f),writes:[],details:[],panel:{hidden:false}};s.source={setData:data=>s.writes.push(data)};return s;}
function bounds(f){const [x,y]=f.geometry.coordinates;return [x-.01,y-.01,x+.01,y+.01];}
function fixture(data=dataset){const s=state(),p=makeProvider();return {s,p,q:fixtureFactory(s,p.tile.bind(p),data)};}
const keyFor=(x,y,language='en')=>language+'/8/'+x+'/'+y;
const records=[];
async function test(name,fn){try{const result=await fn();records.push({name,passed:true,...result});}catch(e){records.push({name,passed:false,error:e.message});}}
await test('actual curated z3 potential LRU cross-region keys',async()=>{
 const {q}=fixture(); const keys=new Set(dataset.features.filter(f=>f.properties.tier===3).flatMap(f=>q.majorNameTiles(f.geometry.coordinates,8).map(([x,y])=>keyFor(x,y))));
 assert(keys.size>256);return {stations:dataset.features.filter(f=>f.properties.tier===3).length,keys:keys.size};
});
await test('retired direct query does not admit neighbours after held empty result',async()=>{
 const {q,p}=fixture(); let active=true;const pending=q.majorStationName(f,'en',()=>active);assert.equal(p.reads.length,1);active=false;p.reads[0].resolve([]);await p.emptyAll();const result=await pending;assert.equal(result,null);assert.equal(p.reads.length,1,'retired caller issued additional reads');return {reads:p.reads.length};
});
await test('actual updateMajorStations retires old viewport lookup and keeps new one',async()=>{
 const {q,p,s}=fixture({type:'FeatureCollection',features:[f,other]});
 q.updateMajorStations();await wait();assert.equal(p.reads.length,1);const old=p.reads[0];
 s.bounds=bounds(other);q.updateMajorStations();await wait();assert.equal(p.reads.length,2);const next=p.reads[1];
 const otherID=String(other.properties.osm_ids||other.properties.id).split(';')[0];
 old.resolve([]);next.resolve([{id:otherID,name:'other',atlas_name:'other',localized_name:'other'}]);await p.emptyAll();
 assert.equal(p.reads.length,2,'old viewport issued more neighbour lookups');
 assert(s.writes.at(-1).features.some(f=>f.properties.atlas_name==='other'));return {reads:p.reads.length,publications:s.writes.length};
});
await test('actual disabled station layer retires ongoing name lookup without another generation',async()=>{
 const {q,p,s}=fixture({type:'FeatureCollection',features:[f]});q.updateMajorStations();await wait();assert.equal(p.reads.length,1);
 s.settings.stations=false;q.updateMajorStations();p.reads[0].resolve([]);await p.emptyAll();
 assert.equal(p.reads.length,1,'disabled layer admitted neighbours');assert.equal(s.writes.length,1,'disabled layer published stale names');return {reads:p.reads.length,publications:s.writes.length};
});
await test('returning same key retains in-flight tile; old caller retires and current neighbour obtains name',async()=>{
 const {q,p}=fixture();let oldCurrent=true;const old=q.majorStationName(f,'en',()=>oldCurrent);
 oldCurrent=false;const successor=q.majorStationName(f,'en',()=>true);assert.equal(p.reads.length,1);
 p.reads[0].resolve([]);await wait();assert.equal(p.reads.length,2);
 p.reads[1].resolve([sample]);await wait();const [a,b]=await Promise.all([old,successor]);assert.equal(a,null,'obsolete caller consumed name');assert.equal(b.atlas_name,'fixture name');assert.equal(p.reads.length,2);return {reads:p.reads.length};
});
await test('evicted older rejection cannot remove newer coalesced request',async()=>{
 const {q,p}=fixture();const [x,y]=q.majorNameTiles(f.geometry.coordinates,8)[0];const start=keyFor(x,y);
 const old=q.majorNameTile('en',8,x,y);old.catch(()=>{});
 const keys=[...new Map(dataset.features.filter(f=>f.properties.tier<=6).flatMap(f=>q.majorNameTiles(f.geometry.coordinates,8).map(v=>[keyFor(...v),v]))).entries()].filter(([k])=>k!==start).slice(0,256);
 assert.equal(keys.length,256);for(const [,v] of keys){q.majorNameTile('en',8,...v).catch(()=>{});}
 assert(!q.majorStationTiles.has(start));const successor=q.majorNameTile('en',8,x,y);old.catch(()=>{});p.byKey.get(start)[0].reject(Error('old request failed'));await wait();
 const joined=q.majorNameTile('en',8,x,y);assert.equal(joined,successor,'late failure deleted successor');
 p.byKey.get(start)[1].resolve([sample]);await p.emptyAll();assert.equal((await joined).get(id.split('-').slice(0,2).join('-')).atlas_name,'fixture name');return {sameKeyReads:p.byKey.get(start).length,cacheSize:q.majorStationTiles.size};
});
await test('current failed tile is still evicted and retried',async()=>{
 const {q,p}=fixture();const [x,y]=q.majorNameTiles(f.geometry.coordinates,8)[0];let a=q.majorNameTile('en',8,x,y);a.catch(()=>{});p.reads[0].reject(Error('failure'));await wait();assert(!q.majorStationTiles.has(keyFor(x,y)));let b=q.majorNameTile('en',8,x,y);assert.notEqual(a,b);p.reads[1].resolve([sample]);assert.equal((await b).size,1);return {reads:p.reads.length};
});
await test('active missing name tries all five neighbours; language remains separate',async()=>{
 const {q,p}=fixture();const a=q.majorStationName(f,'en',()=>true);
 for(let i=0;i<5;i++){await wait();assert.equal(p.reads.length,i+1);p.reads[i].resolve([]);}
 assert.equal(await a,null);const b=q.majorStationName(f,'fr',()=>true);await wait();p.reads[5].resolve([sample]);assert.equal((await b).atlas_name,'fixture name');
 assert.equal(p.reads.length,6);return {reads:p.reads.length};
});
await test('actual inspector stays independent of viewport retirement but stops on closure',async()=>{
 const {q,p,s}=fixture({type:'FeatureCollection',features:[f]});const open={source:'stationMajor',properties:{id:f.properties.id}};q.select(open);
 q.renameOpenMajorStation();await wait();assert.equal(p.reads.length,1);
 s.bounds=bounds(other);q.updateMajorStations();await wait();assert.equal(p.reads.length,1,'unexpected provider request for empty new viewport');
 p.reads[0].resolve([]);await wait();assert.equal(p.reads.length,2,'inspector lost independently required lookup');
 s.panel.hidden=true;p.reads[1].resolve([]);await p.emptyAll();assert.equal(p.reads.length,2,'closed inspector issued extra lookups');assert.deepEqual(s.details,[]);return {reads:p.reads.length};
});
await test('typed same-number alias is not a match; correct identity on neighbour is admitted',async()=>{
 const {q,p}=fixture();const a=q.majorStationName(f,'en',()=>true);
 await wait();p.reads[0].resolve([{id:id.replace(/^node-/,'way-'),atlas_name:'wrong type',name:'wrong type'}]);await wait();assert.equal(p.reads.length,2);
 p.reads[1].resolve([sample]);assert.equal((await a).atlas_name,'fixture name');return {reads:p.reads.length};
});
await test('actual language switch admits new language while retired language does not scan neighbours',async()=>{
 const {q,p,s}=fixture({type:'FeatureCollection',features:[f]});q.updateMajorStations();await wait();assert.equal(p.reads.length,1);
 s.settings.language='fr';q.updateMajorStations();await wait();assert.equal(p.reads.length,2);
 p.reads[0].resolve([]);p.reads[1].resolve([{...sample,atlas_name:'gare française',localized_name:'gare française'}]);await p.emptyAll();
 assert.equal(p.reads.length,2,'old-language neighbours admitted');assert.equal(s.writes.at(-1).features[0].properties.atlas_language,'fr');assert.equal(s.writes.at(-1).features[0].properties.atlas_name,'gare française');return {reads:p.reads.length};
});
await test('actual threshold transition to high zoom retires low-zoom name scans',async()=>{
 const {q,p,s}=fixture({type:'FeatureCollection',features:[f]});q.updateMajorStations();await wait();assert.equal(p.reads.length,1);
 s.zoom=7.2;q.updateMajorStations();await wait();p.reads[0].resolve([]);await p.emptyAll();
 assert.equal(p.reads.length,1,'old low-zoom neighbours admitted');assert.equal(s.writes.at(-1).features[0].properties.id,f.properties.id);return {reads:p.reads.length,publications:s.writes.length};
});
console.log(JSON.stringify({appSHA256:crypto.createHash('sha256').update(app).digest('hex'),tests:records},null,2));
if(records.some(r=>!r.passed))process.exitCode=1;
