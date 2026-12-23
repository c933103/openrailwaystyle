import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gzipSync} from 'node:zlib';
import {encodeBundle} from '../styles/tile-bundles.mjs';
import {prepareWorldStationOverlay} from '../styles/station-world.mjs';
import {qualifyStationSite,prepareStationPublication,certifyStationPublication} from '../scripts/station-deployment.mjs';
import {stageRecoveryCapsule,verifyRecoveryCapsuleBytes,recoverStationPublication} from '../scripts/station-recovery.mjs';
import {verifyLegacyStation} from '../scripts/station-legacy-readback.mjs';
const missing={complete:false,schema:1,reason:'Worldwide OSM acquisition still in progress'},idx={tiles:[]};
const h='a'.repeat(40),pub=id=>({runId:id,attempt:1,head:h});
const run=id=>({id,run_attempt:1,head_branch:'main',event:'push',head_sha:h});
const jobs=(id,receipt)=>[{name:'deploy',conclusion:'success',steps:[{name:'Deploy to GitHub Pages',conclusion:'success',started_at:`2026-12-${id+10}T00:00:00Z`},{name:'Station deployment receipt '+receipt,conclusion:'success'},{name:'Upload verified station deployment receipt',conclusion:'success'}]}];
const root=site=>join(site,'data/station-points');
const baseURL=new URL('https://atlas.invalid/');
async function work(t){const d=await mkdtemp(join(tmpdir(),'station-fallback-'));t.after(()=>rm(d,{recursive:true,force:true}));return d;}
async function write(site,m=missing,index=idx){
 const r=root(site);await mkdir(r,{recursive:true});
 await writeFile(join(r,'manifest.json'),JSON.stringify(m)+'\n');await writeFile(join(r,'index.json'),JSON.stringify(index)+'\n');
}
async function complete(site,byte){
 await write(site,{complete:true,schema:1,license:'ODbL-1.0',minzoom:3,maxzoom:7,polar:0,pendingRegions:0,completedRegions:32,stations:1,tiles:1,bundles:1},{zoom:3,bundles:['0/0']});
 await mkdir(join(root(site),'3/0'),{recursive:true});
 await writeFile(join(root(site),'3/0/0.bundle.gz'),gzipSync(encodeBundle(new Map([['3/0/0',Uint8Array.of(byte)]]))));
 return qualifyStationSite(site);
}
const serve=site=>async url=>{try{return new Response(await readFile(join(root(site),url.pathname.slice(1))));}catch{return new Response('missing',{status:404})}};
const prepare=(site,id,cert,archive)=>prepareStationPublication({siteRoot:site,runs:[run(id)],readJobs:async()=>jobs(id,cert.digest),fetchArtifact:async()=>({artifacts:[{name:cert.name,expired:false,workflow_run:{id,head_sha:h,head_branch:'main'}}],bytes:await readFile(join(archive,'receipt.json')),root:join(archive,'station')})});
test('exact workflow sentinel qualifies reproducibly; client keeps existing markers and requests no overlay index or tiles',async t=>{
 const d=await work(t),site=join(d,'site');await write(site);
 const current=await qualifyStationSite(site);assert.equal(current.disabled,true);assert.equal(current.files.length,1);
 assert.deepEqual(await qualifyStationSite(site),current);
 let urls=[];const result=await prepareWorldStationOverlay({root:baseURL,fetcher:async url=>{urls.push(url.pathname);return serve(site)(url);}});
 assert.equal(result,null);assert.deepEqual(urls,['/manifest.json']);
 const cert=await certifyStationPublication({siteRoot:site,baseURL,prepared:{current,previous:null},publication:pub(1),archiveRoot:join(d,'receipt'),fetcher:serve(site)});
 assert.equal(cert.readback.fallbackIndexVerified,true);assert.equal(cert.readback.verifiedPaths,3);
});
test('complete → absent → complete keeps old immutable data exactly one publication; disabled capsule and receipt bind readback',async t=>{
 const d=await work(t),A=join(d,'A'),B=join(d,'B'),C=join(d,'C'),archiveA=join(d,'recA'),archiveB=join(d,'recB'),capsule=join(d,'capsule');
 const a=await complete(A,1);await write(B);const b=await qualifyStationSite(B);const certA=await certifyStationPublication({siteRoot:A,baseURL,prepared:{current:a,previous:null},publication:pub(1),archiveRoot:archiveA,fetcher:serve(A)});
 const prepB=await prepare(B,1,certA,archiveA);assert.deepEqual(prepB.current,b);assert.deepEqual(prepB.previous,a);
 for(const e of a.files)assert.deepEqual(await readFile(join(root(B),e.path)),await readFile(join(root(A),e.path)));
 const cap=await stageRecoveryCapsule({siteRoot:B,prepared:prepB,publication:pub(2),archiveRoot:capsule});
 const rec=await verifyRecoveryCapsuleBytes({publication:pub(2),digest:cap.digest,bytes:await readFile(join(capsule,'capsule.json')),root:join(capsule,'station'),baseURL,fetcher:serve(B)});
 assert.deepEqual(rec.current,b);assert.deepEqual(rec.previous,a);assert.equal(rec.readback.fallbackIndexVerified,true);
 const certB=await certifyStationPublication({siteRoot:B,baseURL,prepared:prepB,publication:pub(2),archiveRoot:archiveB,fetcher:serve(B)});
 const c=await complete(C,2),prepC=await prepare(C,2,certB,archiveB);assert.deepEqual(prepC.current,c);assert.deepEqual(prepC.previous,b);assert.deepEqual(await readFile(join(root(C),b.files[0].path)),await readFile(join(root(B),b.files[0].path)));
 const old=a.files.find(e=>e.decodedSHA256);await assert.rejects(()=>readFile(join(root(C),old.path)),{code:'ENOENT'});
});
test('pre-feature explicit absence can bootstrap but malformed absence or complete data never weakens gates',async t=>{
 const d=await work(t),site=join(d,'legacy');await write(site);const p={...pub(1),complete:true},wf='b'.repeat(40),allowed=new Set([wf]);
 const proof=await verifyLegacyStation({root:baseURL,publication:p,workflowBlob:wf,allowedLegacyWorkflowBlobs:allowed,fetcher:serve(site)});
 assert.equal(proof.disabled,true);assert.equal(proof.tiles,0);assert.equal(proof.allMembersVerified,true);
 const newSite=join(d,'new');await write(newSite);await qualifyStationSite(newSite);
 const prep=await prepareStationPublication({siteRoot:newSite,runs:[run(1)],readJobs:async()=>[{name:'deploy',conclusion:'success',steps:[{name:'Deploy to GitHub Pages',conclusion:'success',started_at:'2026-12-11T00:00:00Z'}]}],legacyProof:async()=>proof,allowedLegacyWorkflowBlobs:allowed});
 assert.equal(prep.current.disabled,true);assert.equal(prep.previous,null);
 for(const [m,i] of [[{...missing,complete:true},idx],[{...missing,reason:'unknown'},idx],[{...missing,stations:1},idx],[missing,{tiles:['3/0/0']}],[missing,{...idx,bundles:[]}], [{...missing,memberIdentity:{version:1,sha256Index:'f'.repeat(64),sha256Atb1:{}}},idx]]) {
   const broken=join(d,'broken'+Math.random());await write(broken,m,i);
   await assert.rejects(()=>qualifyStationSite(broken));
   await assert.rejects(()=>verifyLegacyStation({root:baseURL,publication:p,workflowBlob:wf,allowedLegacyWorkflowBlobs:allowed,fetcher:serve(broken)}));
 }
});
test('disabled generation rejects modified mutable fallback index at qualification, preparation, recovery staging and live readback',async t=>{
 const d=await work(t),site=join(d,'site');await write(site);const current=await qualifyStationSite(site);
 const prepared={current,previous:null},index=join(root(site),'index.json');
 await writeFile(index,'{"tiles":["unexpected"]}\n');
 await assert.rejects(()=>qualifyStationSite(site),/fallback index mismatch/);
 await assert.rejects(()=>prepareStationPublication({siteRoot:site}),/fallback index mismatch/);
 await assert.rejects(()=>stageRecoveryCapsule({siteRoot:site,prepared,publication:pub(1),archiveRoot:join(d,'cap')}),/fallback index mismatch/);
 await assert.rejects(()=>certifyStationPublication({siteRoot:site,baseURL,prepared,publication:pub(1),archiveRoot:join(d,'cert'),fetcher:serve(site)}),/fallback index mismatch/);
 await writeFile(index,JSON.stringify(idx)+'\n');
 await assert.rejects(()=>certifyStationPublication({siteRoot:site,baseURL,prepared,publication:pub(1),archiveRoot:join(d,'cert'),fetcher:async url=>url.pathname==='/index.json'?new Response('{"tiles":["x"]}'):serve(site)(url)}),/Served fallback index mismatch/);
});

test('consecutive absent generations deduplicate exact index, and a failed post-deploy verification recovers bound latest absence',async t=>{
 const d=await work(t),A=join(d,'A'),B=join(d,'B'),C=join(d,'C'),archiveA=join(d,'recA'),capsule=join(d,'cap');
 await write(A);await write(B);await write(C);
 const a=await qualifyStationSite(A),b=await qualifyStationSite(B),c=await qualifyStationSite(C);assert.deepEqual(a,b);assert.deepEqual(b,c);
 const certA=await certifyStationPublication({siteRoot:A,baseURL,prepared:{current:a,previous:null},publication:pub(1),archiveRoot:archiveA,fetcher:serve(A)});
 const prepB=await prepare(B,1,certA,archiveA);assert.equal(prepB.addedBytes,0);
 const cap=await stageRecoveryCapsule({siteRoot:B,prepared:prepB,publication:pub(2),archiveRoot:capsule});
 const publication={...pub(2),deploySucceeded:true,recoveryBound:true,recoveryDigest:cap.digest,recoveryStarted:'2026-12-12T00:00:00Z',recoveryCompleted:'2026-12-12T00:01:00Z'};
 const artifact={id:7,size_in_bytes:1024,expired:false,name:cap.name,created_at:'2026-12-12T00:00:30Z',workflow_run:{id:2,head_sha:h,head_branch:'main'}};
 const args={publication,artifacts:[artifact],bytes:await readFile(join(capsule,'capsule.json')),root:join(capsule,'station'),baseURL,fetcher:serve(B)};
 const verified=await recoverStationPublication(args);assert.deepEqual(verified.current,b);
 assert.equal(verified.readback.verifiedPaths,3);
 await assert.rejects(()=>recoverStationPublication({...args,publication:{...publication,recoveryBound:false}}),/No exact completed/);
 const bad=join(root(C),c.files[0].path);await writeFile(bad,'{"tiles":["broken"]}');
 await assert.rejects(()=>qualifyStationSite(C));
});
