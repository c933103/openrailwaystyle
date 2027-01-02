import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gzipSync,gunzipSync} from 'node:zlib';
import {encodeBundle} from '../styles/tile-bundles.mjs';
import {anchorDescriptor,anchorMemberPath,ANCHOR_FILE} from '../scripts/station-anchors/pages-anchor-member.mjs';
import {stagePagesAnchor} from '../scripts/station-anchors/stage-pages.mjs';
import {qualifyStationSite} from '../scripts/station-deployment.mjs';
import {generation,retain} from '../scripts/station-generation.mjs';
import {verifyServed} from '../scripts/station-readback.mjs';
import {stageRecoveryCapsule,verifyRecoveryCapsuleBytes} from '../scripts/station-recovery.mjs';
const sha='a'.repeat(64),head='a'.repeat(40),manifest={complete:true,schema:1,license:'ODbL-1.0',minzoom:3,maxzoom:7,polar:0,pendingRegions:0,completedRegions:32,stations:1,tiles:2,bundles:1};
async function fixture(t,{marker=true,anchor=true,corruptSnapshot=false,wrongAssembly=false,invalidProof=false,delta=0}={}){
 const temp=await mkdtemp(join(tmpdir(),'atlas-anchor-pages-'));t.after(()=>rm(temp,{recursive:true,force:true}));
 const src=join(temp,'source'),site=join(temp,'site'),root=join(site,'data/station-points');
 for(const dir of [src,root])await mkdir(join(dir,'3','0'),{recursive:true});
 const snapshot=gzipSync('[{"id":"node-44"}]');
 const data={schema:1,assembly:'selected-A',stationSha256:createHash('sha256').update(snapshot).digest('hex'),stations:[{id:'node-44',coordinates:[5,5+delta],stop:'node-55',ways:['way-66']}]};
 const bytes=gzipSync(JSON.stringify(data)),descriptor=anchorDescriptor(bytes,{generation:'selected-A',snapshot});
 const changed=wrongAssembly?gzipSync(JSON.stringify({...data,assembly:'other'})):bytes;
 const markerData={schema:1,dataset:'station-points',source:'extract',complete:true,inputSha256:sha,...(marker?{stationTrackAnchors:invalidProof?{...descriptor,sha256:'b'.repeat(64)}:descriptor}:{})};
 for(const dir of [src,root]){
  await writeFile(join(dir,'manifest.json'),JSON.stringify(manifest));
  await writeFile(join(dir,'index.json'),JSON.stringify({zoom:3,bundles:['0/0']}));
  await writeFile(join(dir,'3/0/0.bundle.gz'),gzipSync(encodeBundle(new Map([['3/0/0',Uint8Array.of(1)],['4/0/0',Uint8Array.of(2)]]))));
 }
 await writeFile(join(src,'source.json'),JSON.stringify(markerData));
 await writeFile(join(src,'stations.json.gz'),corruptSnapshot?gzipSync('[]'):snapshot);
 if(anchor)await writeFile(join(src,ANCHOR_FILE),changed);
 const git=(...args)=>execFileSync('git',args,{cwd:src,encoding:'utf8'});git('init','-q');git('add','.');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-qm','Fixture');
 const commit=git('rev-parse','HEAD').trim();
 return {temp,src,site,root,commit,descriptor,bytes,apply:()=>stagePagesAnchor(root,commit,{cwd:src})};
}
const isMissing=async p=>{await assert.rejects(stat(p),{code:'ENOENT'});};
test('exact source commit joins the stamped optional sidecar and qualified retention receipt',async t=>{
 const a=await fixture(t),other=await fixture(t,{marker:false,anchor:true});
 const d=await a.apply();assert.deepEqual(d,a.descriptor);
 const path=anchorMemberPath(d);assert.deepEqual(await readFile(join(a.root,path)),a.bytes);
 await isMissing(join(a.root,ANCHOR_FILE));await isMissing(join(a.root,'stations.json.gz'));
 assert.equal(await other.apply(),null);
 const ar=await qualifyStationSite(a.site),br=await qualifyStationSite(other.site);
 assert.notEqual(ar.manifestSHA256,br.manifestSHA256);assert.equal(ar.indexSHA256,br.indexSHA256);
 assert.deepEqual(ar.files.filter(f=>f.path===path),[{path,bytes:d.bytes,sha256:d.sha256,decodedSHA256:d.decodedSHA256}]);
 assert(!br.files.some(f=>f.path.startsWith('anchors/')));
 const old=await readFile(join(a.root,'manifest.json'));
 const retained=await retain({siteRoot:other.site,previousRoot:a.root,previousManifest:old,previousReceipt:ar,expectedPreviousManifestSHA256:ar.manifestSHA256,limitBytes:900*1024*1024});
 assert.deepEqual(retained.current,br);assert.deepEqual(retained.previous,ar);
 assert.deepEqual(await readFile(join(other.root,path)),a.bytes);
 const fetcher=async url=>new Response(await readFile(join(other.root,new URL(url).pathname.slice(1))));
 const used=await verifyServed(new URL('https://fixture.invalid/'),{current:br,previous:ar,fetcher});
 assert.equal(used.verifiedPaths,new Set([...ar.files,...br.files].map(f=>f.path)).size+1);
 const decoded=await verifyServed(new URL('https://fixture.invalid/'),{current:br,previous:ar,fetcher:async url=>new URL(url).pathname.endsWith(path)?new Response(gunzipSync(a.bytes)):fetcher(url)});
 assert.equal(decoded.decodedTransport,1);
 await assert.rejects(verifyServed(new URL('https://fixture.invalid/'),{current:br,previous:ar,fetcher:async url=>new URL(url).pathname.endsWith(path)?new Response('wrong'):fetcher(url)}),/mismatch/i);
});
test('wrong assembly, snapshot, member hash, or missing stamped sidecar cannot stage',async t=>{
 for(const settings of [{wrongAssembly:true},{corruptSnapshot:true},{invalidProof:true},{anchor:false}]){
  const f=await fixture(t,settings);
  await assert.rejects(f.apply());await isMissing(join(f.root,'anchors'));
  assert.deepEqual(JSON.parse(await readFile(join(f.root,'manifest.json'))),manifest);
 }
});
test('mixed staged data, pre-existing raw sidecar, and unpinned ref are rejected',async t=>{
 for(const path of ['manifest.json','index.json','3/0/0.bundle.gz']){
  const f=await fixture(t);await writeFile(join(f.root,path),path.endsWith('.json')?'{}':'other');
  await assert.rejects(f.apply());await isMissing(join(f.root,'anchors'));
 }
 const f=await fixture(t);await writeFile(join(f.root,ANCHOR_FILE),f.bytes);await assert.rejects(f.apply(),/Unexpected mutable/);
 await assert.rejects(qualifyStationSite(f.site),/Unqualified mutable/);
 const g=await fixture(t);await assert.rejects(stagePagesAnchor(g.root,'HEAD',{cwd:g.src}),/exact station source commit/);
});
test('recovery capsule preserves the immutable anchor and detects corrupted bytes',async t=>{
 const f=await fixture(t);await f.apply();const current=await qualifyStationSite(f.site);
 const archiveRoot=join(f.temp,'capsule'),publication={runId:1,attempt:1,head};
 const c=await stageRecoveryCapsule({siteRoot:f.site,prepared:{current},publication,archiveRoot});
 const root=join(archiveRoot,'station'),bytes=await readFile(join(archiveRoot,'capsule.json'));
 const fetcher=async url=>new Response(await readFile(join(f.root,new URL(url).pathname.slice(1))));
 assert.deepEqual((await verifyRecoveryCapsuleBytes({publication,digest:c.digest,bytes,root,baseURL:new URL('https://fixture.invalid/'),fetcher})).current,current);
 await writeFile(join(root,anchorMemberPath(f.descriptor)),gzipSync('corrupt'));
 await assert.rejects(generation(root,await readFile(join(root,'manifest.json'))));
});

// Exercise the same overlay preparation used by both renderers. The
// qualification-only lookup is deliberately not a geometry rewrite.
const overlayRoot=new URL('https://fixture.invalid/'),quiet={warn(){}};
async function runtimeFixture(t,settings){
 const f=await fixture(t,settings);await f.apply();await qualifyStationSite(f.site);
 const calls=[];
 const fetcher=async (url,options)=>{
  const path=new URL(url).pathname.slice(1);
  calls.push({path,redirect:options?.redirect});
  try{return new Response(await readFile(join(f.root,path)));}catch{return new Response(null,{status:404});}
 };
 return {...f,calls,fetcher};
}
const prepare=async (fetcher,options={})=>{
 const {prepareWorldStationOverlay}=await import('../styles/station-world.mjs');
 return prepareWorldStationOverlay({root:overlayRoot,fetcher,logger:quiet,...options});
};
async function runtimeTile(overlay){
 let read;overlay.register({addProtocol(name,callback){assert.equal(name,'stationworldtiles');read=callback;}});
 const bytes=await read({url:'stationworldtiles://3/0/0'},new AbortController());
 assert.deepEqual([...new Uint8Array(bytes.data)],[1]);
}
test('runtime default is off; explicit exact selection reads gzip or HTTP decoded member without changing canonical tiles',async t=>{
 const f=await runtimeFixture(t),path=anchorMemberPath(f.descriptor);
 const canonical=await prepare(f.fetcher);
 assert(canonical);assert.equal(canonical.loadTrackAnchors,undefined);await runtimeTile(canonical);
 assert(!f.calls.some(c=>c.path.startsWith('anchors/')));
 for(const decoded of [false,true]){
  const overlay=await prepare(decoded?async(u,o)=>new URL(u).pathname.endsWith(path)
   ? new Response(gunzipSync(f.bytes)):f.fetcher(u,o):f.fetcher,{enableTrackAnchors:true});
  assert(overlay);assert.equal(f.calls.filter(c=>c.path===path).length,0);
  const reads=[overlay.loadTrackAnchors(),overlay.loadTrackAnchors()];
  assert.equal(reads[0],reads[1]);const lookup=await reads[0];assert.equal(lookup.size,1);
  assert.deepEqual(lookup.get('node-44'),{coordinates:[5,5],stop:'node-55',ways:['way-66']});
  assert.equal(lookup.get('way-44'),undefined);assert.equal(lookup.get('node-044'),undefined);
  assert.throws(()=>{lookup.get('node-44').coordinates[0]=99;},TypeError);
  await runtimeTile(overlay);
  if(!decoded){assert.deepEqual(f.calls.filter(c=>c.path===path),[{path,redirect:'error'}]);f.calls.length=0;}
 }
});
test('runtime keeps each immutable selection, including old member retained by a later refresh and an unmarked generation',async t=>{
 const a=await runtimeFixture(t),b=await runtimeFixture(t,{delta:1}),none=await runtimeFixture(t,{marker:false});
 let selected=a;
 const fetcher=async(u,o)=>{
  const path=new URL(u).pathname.slice(1);
  if(path===anchorMemberPath(a.descriptor))return a.fetcher(u,o); // retained alias
  return selected.fetcher(u,o);
 };
 const before=await prepare(fetcher,{enableTrackAnchors:true});
 // The mutable manifest reference exposed to existing callers cannot override
 // the captured descriptor, and the subsequent publication selects a new one.
 before.manifest.stationTrackAnchors.sha256=b.descriptor.sha256;
 selected=b;
 const later=await prepare(fetcher,{enableTrackAnchors:true});
 assert.deepEqual((await before.loadTrackAnchors()).get('node-44').coordinates,[5,5]);
 assert.deepEqual((await later.loadTrackAnchors()).get('node-44').coordinates,[5,6]);
 selected=none;
 const removed=await prepare(fetcher,{enableTrackAnchors:true});
 assert.equal(await removed.loadTrackAnchors(),null);await runtimeTile(removed);
 assert(!none.calls.some(c=>c.path.startsWith('anchors/')));
});
test('runtime rejects unbound, mismatched, malformed and oversized optional members without hiding canonical stations',async t=>{
 const f=await runtimeFixture(t),other=await runtimeFixture(t,{delta:1});
 const manifest=JSON.parse(await readFile(join(f.root,'manifest.json')));
 const original=JSON.parse(gunzipSync(f.bytes));
 const sha=b=>createHash('sha256').update(b).digest('hex');
 const alter=(body)=>{const bytes=gzipSync(JSON.stringify(body));return {bytes,descriptor:{...f.descriptor,sha256:sha(bytes),decodedSHA256:sha(gunzipSync(bytes)),bytes:bytes.length}};};
 const scenarios=[
  {name:'missing alias',response:()=>new Response(null,{status:404})},
  {name:'mixed generation raw gzip',response:()=>new Response(other.bytes)},
  {name:'mixed generation HTTP decoded',response:()=>new Response(gunzipSync(other.bytes))},
  {name:'oversized response',response:()=>new Response('wrong',{headers:{'content-length':String(97*1024*1024)}})},
  {name:'descriptor bad hash',descriptor:{...f.descriptor,sha256:'../manifest.json'},noFetch:true},
  {name:'unbound manifest',unbound:true,noFetch:true},
  ...[
   {...original,assembly:'wrong'},
   {...original,stationSha256:'b'.repeat(64)},
   {...original,stations:[{...original.stations[0],id:'node-0044'}]},
   {...original,stations:[{...original.stations[0],coordinates:[181,0]}]},
   {...original,stations:[{...original.stations[0],stop:'way-55'}]},
   {...original,stations:[{...original.stations[0],ways:['way-66','way-66']}]},
   {...original,stations:[original.stations[0],original.stations[0]]},
  ].map((body,i)=>({...alter(body),name:'matching digest invalid structure '+i})),
 ];
 for(const scenario of scenarios){
  const m={...manifest,stationTrackAnchors:scenario.descriptor??f.descriptor};
  if(scenario.unbound)delete m.memberIdentity;
  const requests=[];
  const overlay=await prepare(async (u,o)=>{
   const path=new URL(u).pathname.slice(1);requests.push(path);
   if(path==='manifest.json')return new Response(JSON.stringify(m));
   if(path.startsWith('anchors/'))return scenario.response?.()??new Response(scenario.bytes??f.bytes);
   return f.fetcher(u,o);
  },{enableTrackAnchors:true});
  assert(overlay,scenario.name);assert.equal(await overlay.loadTrackAnchors(),null,scenario.name);
  assert.equal(requests.filter(x=>x.startsWith('anchors/')).length,scenario.noFetch?0:1,scenario.name);
  await runtimeTile(overlay);
 }
});
test('runtime anchor cancellation settles even if the member response ignores abort',async t=>{
 const f=await runtimeFixture(t),lifetime=new AbortController();
 let resolve,started;
 const sent=new Promise(r=>started=r);
 const overlay=await prepare(async(u,o)=>{
  if(new URL(u).pathname.startsWith('/anchors/')){started();return new Promise(r=>resolve=r);}
  return f.fetcher(u,o);
 },{enableTrackAnchors:true,signal:lifetime.signal});
 const read=overlay.loadTrackAnchors();await sent;lifetime.abort();assert.equal(await read,null);
 resolve(new Response(f.bytes));assert.equal(await overlay.loadTrackAnchors(),null);
});
