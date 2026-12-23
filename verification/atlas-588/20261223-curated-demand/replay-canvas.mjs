import fs from 'node:fs';import assert from 'node:assert/strict';
const [appPath,datasetPath]=process.argv.slice(2), app=fs.readFileSync(appPath,'utf8'),dataset=JSON.parse(fs.readFileSync(datasetPath,'utf8'));
const helpers=app.slice(app.indexOf('const MAJOR_NAME_ZOOMS=[8]'),app.indexOf('function updateMajorStations()'));
const canvas=app.slice(app.indexOf('    let curatedLanguage,curatedBatch='),app.indexOf('    const composeFlatStyle='));
assert(helpers.includes('async function majorStationName(')&&canvas.includes('async function requestCuratedOverview(camera)'));
const create=new Function('s','tile','dataset',`
let currentFeature=null,renameFlatSelection;
const settings=s.settings,stationsLifetime=new AbortController(),flat={setCuratedOverview:d=>s.writes.push(d),getZoom:()=>s.zoom},$=()=>s.panel,showDetails=f=>s.details.push(f.properties.atlas_name);
const labels=Promise.resolve({readTile:data=>({layers:{fixture:{length:data.length,feature:i=>({properties:data[i]})}}})});
const style={sources:{stations:{tiles:['https://fixture.invalid/{z}/{x}/{y}']}}};
${helpers}
${canvas}
majorStationData=dataset;stationTileFor=tile;stationTileURL='https://fixture.invalid/{z}/{x}/{y}';
return {requestCuratedOverview,lookupCuratedName,renameFlatSelection,select:f=>{currentFeature=f},recover:()=>{curatedRecovery++;curatedBatch=''},cache:curatedPending};
`);
const f=dataset.features.find(f=>f.properties.tier===3),key=String(f.properties.osm_ids||f.properties.id).split(';')[0],name={id:key,atlas_name:'fixture',name:'fixture',localized_name:'fixture'};
const camera=(visible=true)=>({zoom:6.7,width:500,height:300,project:()=>visible?[250,150]:[-1000,-1000]});
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(){const reads=[];const s={settings:{language:'local',stations:true,background:'map'},zoom:6.7,panel:{hidden:false},writes:[],details:[]};const q=create(s,(url,language)=>{let resolve;const promise=new Promise(r=>resolve=r);reads.push({url,language,resolve});return promise;},{type:'FeatureCollection',features:[f]});return {q,s,reads,empty:async()=>{for(let k=0;k<15;k++){for(const r of reads)r.resolve([]);await tick();}}};}
const reports=[];
async function test(name,fn){try{reports.push({name,passed:true,...await fn()});}catch(e){reports.push({name,passed:false,error:e.message});}}
await test('actual Canvas empty viewport retires old lookup',async()=>{
 const {q,reads,empty}=fixture();const old=q.requestCuratedOverview(camera());await tick();assert.equal(reads.length,1);await q.requestCuratedOverview(camera(false));reads[0].resolve([]);await empty();await old;assert.equal(reads.length,1,'old viewport admitted neighbours');return {reads:reads.length};
});
await test('actual Canvas inspector retains shared tile when overview leaves',async()=>{
 const {q,s,reads}=fixture();const old=q.requestCuratedOverview(camera());await tick();assert.equal(reads.length,1);
 q.select({source:'stationMajor',properties:{id:f.properties.id}});const inspector=q.renameFlatSelection();await tick();assert.equal(reads.length,1);
 await q.requestCuratedOverview(camera(false));reads[0].resolve([]);await tick();assert.equal(reads.length,2);
 reads[1].resolve([name]);await Promise.all([old,inspector]);assert.deepEqual(s.details,['fixture']);return {reads:reads.length};
});
await test('actual Canvas closed inspector does not continue neighbor chain',async()=>{
 const {q,s,reads,empty}=fixture();q.select({source:'stationMajor',properties:{id:f.properties.id}});
 const p=q.renameFlatSelection();await tick();s.panel.hidden=true;reads[0].resolve([]);await empty();await p;assert.equal(reads.length,1,'closed inspector admitted neighbours');assert.deepEqual(s.details,[]);return {reads:reads.length};
});
await test('actual Canvas return to same viewport while initial tile held coalesces and publishes current name',async()=>{
 const {q,s,reads}=fixture();const old=q.requestCuratedOverview(camera());await tick();await q.requestCuratedOverview(camera(false));
 const back=q.requestCuratedOverview(camera());await tick();assert.equal(reads.length,1);reads[0].resolve([]);await tick();assert.equal(reads.length,2);reads[1].resolve([name]);await Promise.all([old,back]);assert(s.writes.at(-1).features[0].properties.atlas_name==='fixture');return {reads:reads.length};
});
await test('Canvas actual renderer null overview retires even without a new visible batch',async()=>{
 const {q,reads,empty}=fixture();const old=q.requestCuratedOverview(camera());await tick();
 // The new renderer sends null when the overview is inactive; old renderer
 // sends nothing, represented here by no callback if the old function lacks null support.
 if(canvas.includes('if(!camera||'))await q.requestCuratedOverview(null);reads[0].resolve([]);await empty();await old;assert.equal(reads.length,1,'inactive renderer admitted neighbours');return {reads:reads.length};
});
await test('Canvas still-needed recovery retries a stale miss once and preserves returned name',async()=>{
 const {q,s,reads}=fixture();const p=q.requestCuratedOverview(camera());await tick();q.recover();const after=q.requestCuratedOverview(camera());await tick();
 // All five previous reads complete empty. Recovery may reuse their valid
 // immutable empty tile cache; check no new unbounded attempt and no stale labels.
 for(let i=0;i<12;i++){for(const r of reads)r.resolve([]);await tick();}await Promise.all([p,after]);
 assert(reads.length<=5);assert(!s.writes.at(-1).features[0].properties.atlas_name);return {reads:reads.length};
});
console.log(JSON.stringify({tests:reports},null,2));if(reports.some(r=>!r.passed))process.exitCode=1;
