import test from 'node:test';
import assert from 'node:assert/strict';
import {cp,mkdir,readFile,writeFile,rm,readdir,symlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {gunzipSync,gzipSync} from 'node:zlib';
import {VectorTile} from '@mapbox/vector-tile';import Pbf from 'pbf';import vtpbf from 'vt-pbf';
import {encodeBundle,decodeBundle} from '../pr662/styles/tile-bundles.mjs';
import {prepareProjectionGeneration,projectionGeneration,stageProjection} from '../candidate/scripts/station-projection-stage.mjs';
import {prepareStationProjectionReader} from '../candidate/styles/station-projection-loader.mjs';
import {prepareStationProjectionReader as old} from '../candidate/styles/old-projection-loader.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const base=resolve('fixtures/test-run'),a=join(base,'A'),b=join(base,'B');
const B=resolve('fixtures/genB/data/projected',(await readdir('fixtures/genB/data/projected'))[0]);
const rawA=resolve('fixtures/genA');
const root=new URL('https://atlas.example/data/station-projections/'),canonicalRoot=new URL('https://atlas.example/data/station-points/');
const siteA=join(base,'siteA'),siteB=join(base,'siteB'),path=(s)=>join(s,'data','station-projections');
const receiptA=JSON.parse(await readFile(join(rawA,'manifest.json'))).stationAnchorProjection;
const oldRoot=new URL('https://atlas.example/data/projected/'+receiptA.sha256+'/');
const tileAt=([lon,lat],z)=>[z,Math.floor((lon+180)/360*2**z),Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*2**z)];
const tileEdge=tileAt([.9,5],11),tileFar=tileAt([106.7786253,47.9084139],11);
function rows(bytes,z,x,y){const layer=new VectorTile(new Pbf(new Uint8Array(bytes))).layers.atlas_station_points;if(!layer)return [];
 return Array.from({length:layer.length},(_,i)=>{const f=layer.feature(i),geo=f.toGeoJSON(x,y,z);return {id:f.properties.id,name:f.properties.name,point:geo.geometry.coordinates,applied:f.properties.atlas_visual_anchor_applied};});}
function mutateName(bundle,tag='wrong-generation'){
 const dict=decodeBundle(gunzipSync(bundle)),out=new Map();
 for(const [tile,bytes] of dict){
   const L='atlas_station_points',layer=new VectorTile(new Pbf(bytes)).layers[L];if(!layer){out.set(tile,bytes);continue;}
   const features=Array.from({length:layer.length},(_,i)=>{const f=layer.feature(i);return {id:f.id,type:f.type,tags:{...f.properties,name:tag},geometry:f.loadGeometry().map(p=>p.map(q=>[q.x,q.y]))}});
   out.set(tile,vtpbf.fromGeojsonVt({[L]:{features}},{version:2,extent:layer.extent}));
 }
 return gzipSync(encodeBundle(out));
}
async function fresh(name){const p=join(base,name);await mkdir(join(p,'data'),{recursive:true});await writeFile(join(p,'data','canonical-fixture.bin'),Buffer.alloc(16384,123));return p;}
let rA,rB;const requests=[];let active=siteA,replaceMember=null,replaceIndex=null,replaceManifest=null;
const fetcher=async(url,init)=>{const rel=new URL(url).pathname.slice(root.pathname.length);requests.push(rel);let body;
 try{body=await readFile(join(path(active),rel));}catch(e){return new Response(null,{status:404});}
 if(replaceMember&&rel===replaceMember)body=mutateName(body);
 if(replaceIndex&&rel===replaceIndex)body=Buffer.from(JSON.stringify({...JSON.parse(body),test:'wrong-index'}));
 if(replaceManifest&&rel===replaceManifest)body=Buffer.from(JSON.stringify({...JSON.parse(body),test:'wrong-manifest'}));
 assert.equal(init?.redirect,'error');return new Response(body);};
const currentCaseA=JSON.parse(await readFile('fixtures/genA/case.json')),currentCaseB=JSON.parse(await readFile('fixtures/genB/data/case.json'));
const bindingA={stationSha256:currentCaseA.receipt.stationSha256,assembly:currentCaseA.receipt.assembly};
const bindingB={stationSha256:currentCaseB.receipt.stationSha256,assembly:currentCaseB.receipt.assembly};
const opts=r=>({root,canonicalRoot,receipt:r,canonicalBinding:r.manifestSHA256===rA.manifestSHA256?bindingA:bindingB,fetcher});
await rm(base,{recursive:true,force:true});await mkdir(base,{recursive:true});
await cp(rawA,a,{recursive:true});await cp(B,b,{recursive:true});
rA=await prepareProjectionGeneration(a);rB=await prepareProjectionGeneration(b);
await fresh('siteA');await fresh('siteB');
const report={A:rA,B:rB,stages:{}};
report.stages.A=await stageProjection({siteRoot:siteA,source:a,current:rA,canonicalBinding:bindingA});
report.stages.B=await stageProjection({siteRoot:siteB,source:b,current:rB,canonicalBinding:bindingB,previousRoot:path(siteA),previous:rA,previousCanonicalBinding:bindingA,expectedPreviousManifestSHA256:rA.manifestSHA256});
const withoutPrevious=await fresh('without-previous');
report.stages.withoutPrevious=await stageProjection({siteRoot:withoutPrevious,source:b,current:rB,canonicalBinding:bindingB});
test('old archived loader accepts a structurally valid wrong bundle under unchanged anchor-digest path',async()=>{
 let mutated=false;const hits=[];const f=async url=>{const rel=new URL(url).pathname.slice(oldRoot.pathname.length);hits.push(rel);
  try{const data=await readFile(join(rawA,rel));return new Response(mutated&&rel.endsWith('.bundle.gz')?mutateName(data):data);}catch{return new Response(null,{status:404});}};
 const original=await old({root:oldRoot,canonicalRoot,receipt:receiptA,fetcher:f});assert(original);
 const good=rows(await original.read(...tileEdge),...tileEdge);
 mutated=true;
 const wrong=await old({root:oldRoot,canonicalRoot,receipt:receiptA,fetcher:f});assert(wrong);
 const bad=rows(await wrong.read(...tileEdge),...tileEdge);assert(bad.some(f=>f.name==='wrong-generation'));assert.notDeepEqual(good,bad);report.oldLoader={good,bad,hits};
});
test('A open tab reads untouched far tile after B publication, while fresh B reads B',async()=>{
 active=siteA;const reader=await prepareStationProjectionReader(opts(rA));assert(reader);
 const edgeA=rows(await reader.read(...tileEdge),...tileEdge);
 assert(edgeA.some(f=>f.id==='node-200'&&f.applied));const prior=requests.length;
 active=siteB;
 const farA=rows(await reader.read(...tileFar),...tileFar);assert(farA.some(f=>f.id==='node-1317293828'&&f.applied));assert(requests.slice(prior).some(s=>s.startsWith('members/')));
 const again=rows(await reader.read(...tileEdge),...tileEdge);assert.deepEqual(again,edgeA);
 const next=await prepareStationProjectionReader(opts(rB));assert(next);assert.notEqual(next.source.tiles[0],reader.source.tiles[0]);const edgeB=rows(await next.read(...tileEdge),...tileEdge);
 assert(edgeB.some(f=>f.name?.includes('Revised')));assert(edgeA.every(f=>!f.name?.includes('Revised')));
 report.retention={edgeA,edgeB,farA,requests:requests.slice()};
});
test('missing old generation after publication is explicit unavailable rather than newest data',async()=>{
 active=siteA;const oldTab=await prepareStationProjectionReader(opts(rA));assert(oldTab);
 active=withoutPrevious;await assert.rejects(oldTab.read(...tileFar),/404/);
 assert.equal(await prepareStationProjectionReader(opts(rA)),null);active=siteB;
});
test('wrong compressed member with valid ATB1 is rejected, then correct retry passes',async()=>{
 active=siteB;const read=await prepareStationProjectionReader(opts(rB));assert(read);
 const manifest=read.manifest, [z,x,y]=tileEdge;const k=(x>>(z-3))+'/'+(y>>(z-3));replaceMember='members/'+manifest.memberIdentity.sha256Atb1[k]+'/3/'+k+'.bundle.gz';
 await assert.rejects(read.read(...tileEdge),/does not belong/);replaceMember=null;
 const v=rows(await read.read(...tileEdge),...tileEdge);assert(v.some(x=>x.id==='node-200'&&x.applied));
});
test('manifest, index and receipt mismatch fail before tile requests',async()=>{
 active=siteB;let n=requests.length;replaceManifest='manifests/'+rB.manifestSHA256+'.json';assert.equal(await prepareStationProjectionReader(opts(rB)),null);assert.equal(requests.length,n+1);replaceManifest=null;
 const data=JSON.parse(await readFile(join(path(siteB),'manifests',rB.manifestSHA256+'.json')));n=requests.length;replaceIndex='indexes/'+data.memberIdentity.sha256Index+'.json';assert.equal(await prepareStationProjectionReader(opts(rB)),null);assert.equal(requests.length,n+2);replaceIndex=null;
 assert.equal(await prepareStationProjectionReader(opts({...rB,stationSha256:'a'.repeat(64)})),null);
 assert.equal(await prepareStationProjectionReader(opts({...rB,anchorSHA256:rA.anchorSHA256})),null);
 n=requests.length;assert.equal(await prepareStationProjectionReader({...opts(rB),canonicalBinding:bindingA}),null);assert.equal(requests.length,n);
 assert.equal(await prepareStationProjectionReader({...opts(rB),canonicalBinding:undefined}),null);assert.equal(requests.length,n);
 assert.equal(await prepareStationProjectionReader({...opts(rB),root:new URL('https://other.example/data/station-projections/')}),null);assert.equal(requests.length,n);
 assert.equal(await prepareStationProjectionReader({...opts(rB),root:new URL('https://atlas.example/data/station-projections/latest/')}),null);assert.equal(requests.length,n);
});
test('wrong prior publication and insufficient combined site budget fail before copying member bytes',async()=>{
 const s=await fresh('budget');await assert.rejects(stageProjection({siteRoot:s,source:b,current:rB,canonicalBinding:bindingA}),/Current canonical/);
 await assert.rejects(stageProjection({siteRoot:s,source:b,current:rB,canonicalBinding:bindingB,previousRoot:path(siteA),previous:rA,previousCanonicalBinding:bindingA,expectedPreviousManifestSHA256:rB.manifestSHA256}),/Wrong prior/);assert.deepEqual(await readdir(path(s)),[]);
 const min=report.stages.B.after-1;await assert.rejects(stageProjection({siteRoot:s,source:b,current:rB,canonicalBinding:bindingB,previousRoot:path(siteA),previous:rA,previousCanonicalBinding:bindingA,expectedPreviousManifestSHA256:rA.manifestSHA256,limitBytes:min}),/combined site budget/);assert.deepEqual(await readdir(path(s)),[]);
});
test('missing prior archive member or mismatched receipt blocks staging',async()=>{
 const x=join(base,'broken');await cp(path(siteA),x,{recursive:true});const e=rA.files.find(e=>e.path.startsWith('members/'));await rm(join(x,e.path));
 const s=await fresh('broken-site');await assert.rejects(stageProjection({siteRoot:s,source:b,current:rB,canonicalBinding:bindingB,previousRoot:x,previous:rA,previousCanonicalBinding:bindingA,expectedPreviousManifestSHA256:rA.manifestSHA256}));assert.deepEqual(await readdir(path(s)),[]);
 await assert.rejects(stageProjection({siteRoot:s,source:b,current:{...rB,assembly:'other'},canonicalBinding:{...bindingB,assembly:'other'}}),/does not bind/);assert.deepEqual(await readdir(path(s)),[]);
});
test('immutable compressed bytes conflict rejects rather than overwrites',async()=>{
 const s=await fresh('conflict');await cp(path(siteA),path(s),{recursive:true});const m=rA.files.find(x=>x.path.startsWith('members/'));
 await writeFile(join(path(s),m.path),mutateName(await readFile(join(path(s),m.path))));
 const wrong=sha(await readFile(join(path(s),m.path)));await assert.rejects(stageProjection({siteRoot:s,source:b,current:rB,canonicalBinding:bindingB,previousRoot:path(siteA),previous:rA,previousCanonicalBinding:bindingA,expectedPreviousManifestSHA256:rA.manifestSHA256}),/differs/);assert.equal(sha(await readFile(join(path(s),m.path))),wrong);
});
test('no mutable aliases copied; full retained receipts match exactly',async()=>{
 const rootPath=path(siteB);assert.deepEqual((await readdir(rootPath)).sort(),['indexes','manifests','members']);
 assert.deepEqual(await projectionGeneration(rootPath,rA.manifestSHA256),rA);assert.deepEqual(await projectionGeneration(rootPath,rB.manifestSHA256),rB);
 await writeFile('release-results.json',JSON.stringify(report,null,2)+'\n');
 console.log('qualified fixture bytes A',report.stages.A.addedBytes,'B without retention',report.stages.withoutPrevious.addedBytes,'B+prior',report.stages.B.addedBytes);
});
