import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gzipSync} from 'node:zlib';
import {encodeBundle} from '../styles/tile-bundles.mjs';
import {qualifyStationSite,prepareStationPublication,certifyStationPublication} from '../scripts/station-deployment.mjs';
import {verifyLegacyStation} from '../scripts/station-legacy-readback.mjs';
import {environmentRunIds} from '../scripts/station-pages-runner.mjs';
import {latestPublication,verifiedReceiptName} from '../scripts/station-deployment-binding.mjs';
import {validateATB1} from '../scripts/station-stage.mjs';
const h='a'.repeat(40),legacy='b'.repeat(40),digest='c'.repeat(64);
const pub=id=>({runId:id,attempt:1,head:h});
const run=(id,attempt=1)=>({id,run_attempt:attempt,head_branch:'main',event:'push',head_sha:h});
const jobs=(id,receipt,conclusion='success')=>[{name:'deploy',conclusion,steps:[{name:'Deploy to GitHub Pages',conclusion,started_at:`2026-12-${id+10}T00:00:00Z`},...(receipt?[{name:'Station deployment receipt '+receipt,conclusion:'success'},{name:'Upload verified station deployment receipt',conclusion:'success'}]:[])]}];
const station=site=>join(site,'data/station-points');
async function fixture(site,byte){
 const root=station(site);await mkdir(join(root,'3','0'),{recursive:true});
 const m={complete:true,schema:1,license:'ODbL-1.0',minzoom:3,maxzoom:7,polar:0,pendingRegions:0,completedRegions:32,stations:1,tiles:2,bundles:1};
 await writeFile(join(root,'manifest.json'),JSON.stringify(m));
 await writeFile(join(root,'index.json'),JSON.stringify({zoom:3,bundles:['0/0']}));
 await writeFile(join(root,'3/0/0.bundle.gz'),gzipSync(encodeBundle(new Map([['3/0/0',Uint8Array.of(byte)],['4/0/0',Uint8Array.of(byte+1)]]))));
}
test('latest actual publication masks older valid receipt and handles skipped rerun',async()=>{
 let p=await latestPublication([run(1),run(2)],async id=>id===1?jobs(1,digest):jobs(2,null,'failure'));
 assert.equal(p.runId,2);assert.throws(()=>verifiedReceiptName(p));
 p=await latestPublication([run(1,2)],async(_,attempt)=>attempt===2?[{name:'deploy',steps:[{name:'Deploy to GitHub Pages',conclusion:'skipped'}]}]:jobs(1,digest));
 assert.equal(p.attempt,1);assert.equal(p.receiptDigest,digest);
});
test('environment run references include old reruns; unknown or ambiguous deployment fails closed',async()=>{
 const repo='owner/project',origin='https://github.com',rows=[{id:20,environment:'github-pages',sha:h},{id:19,environment:'github-pages',sha:h}];
 const status=id=>[{log_url:`${origin}/${repo}/actions/runs/${id===20?5:98}/job/123`}];
 assert.deepEqual(await environmentRunIds(rows,status,repo,origin),[5,98]);
 await assert.rejects(()=>environmentRunIds(rows,async()=>[],repo,origin));
 await assert.rejects(()=>environmentRunIds(rows,async()=>[{log_url:`${origin}/other/project/actions/runs/5`}],repo,origin));
 await assert.rejects(()=>environmentRunIds(rows,async()=>[{log_url:`${origin}/${repo}/actions/runs/5`},{log_url:`${origin}/${repo}/actions/runs/6`}],repo,origin));
});
test('ATB1 parent, bounds and duplicate restrictions reject bad source',()=>{
 const wrong=Buffer.from(encodeBundle(new Map([['3/1/0',Uint8Array.of(1)]])));
 assert.throws(()=>validateATB1(wrong,'0/0'));
 const truncated=wrong.subarray(0,wrong.length-1);assert.throws(()=>validateATB1(truncated,'1/0'));
});
test('legacy bootstrap, qualified A, B retaining A, exact receipt and corrupt/expired/no-receipt refusal',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'station-ci-')),A=join(dir,'A'),B=join(dir,'B'),archive=join(dir,'receipt-A');
 try{
  await fixture(A,1);await fixture(B,3);
  let served=station(A),failure=false,transient=false;
  const fetcher=async url=>{
   const p=url.pathname.slice(1);
   if(failure&&p.startsWith('members/'))return new Response('missing',{status:404});
   if(transient&&p.startsWith('members/')){transient=false;return new Response('not ready',{status:503});}
   try{return new Response(await readFile(join(served,p)));}catch{return new Response('missing',{status:404});}
  };
  const root=new URL('https://atlas.invalid/'),allowedLegacyWorkflowBlobs=new Set([legacy]);
  const proof=await verifyLegacyStation({root,publication:{...pub(1),complete:true},workflowBlob:legacy,allowedLegacyWorkflowBlobs,fetcher});
  await qualifyStationSite(A);
  const a=await prepareStationPublication({siteRoot:A,runs:[run(1)],readJobs:async()=>jobs(1),legacyProof:async()=>proof,allowedLegacyWorkflowBlobs});
  const cert=await certifyStationPublication({siteRoot:A,baseURL:root,prepared:a,publication:pub(2),archiveRoot:archive,fetcher});
  await assert.rejects(()=>verifyLegacyStation({root,publication:{...pub(1),complete:true},workflowBlob:legacy,allowedLegacyWorkflowBlobs,fetcher}));
  await qualifyStationSite(B);
  const runs=[run(1),run(2)],readJobs=async id=>id===1?jobs(1):jobs(2,cert.digest);
  const artifact={name:cert.name,expired:false,workflow_run:{id:2,head_sha:h,head_branch:'main'}};
  const fetchArtifact=async()=>({artifacts:[artifact],bytes:await readFile(join(archive,'receipt.json')),root:join(archive,'station')});
  const b=await prepareStationPublication({siteRoot:B,runs,readJobs,fetchArtifact,legacyProof:async()=>assert.fail('Unexpected bootstrap'),allowedLegacyWorkflowBlobs});
  assert.equal(b.previous.manifestSHA256,a.current.manifestSHA256);assert(b.addedBytes>0);
  served=station(B);failure=true;
  await assert.rejects(()=>certifyStationPublication({siteRoot:B,baseURL:root,prepared:b,publication:pub(3),archiveRoot:join(dir,'receipt-B'),fetcher}));
  failure=false;transient=true;
  // A transient readback response can recover without changing the required bytes.
  const c=await certifyStationPublication({siteRoot:B,baseURL:root,prepared:b,publication:pub(3),archiveRoot:join(dir,'receipt-B'),fetcher,attempts:2});
  assert.equal(c.readback.verifiedPaths,4);
  assert.equal(c.receipt.current.files.length,2);
  await assert.rejects(()=>prepareStationPublication({siteRoot:B,runs,readJobs,fetchArtifact:async()=>({...await fetchArtifact(),artifacts:[{...artifact,expired:true}]}),legacyProof:async()=>proof,allowedLegacyWorkflowBlobs}));
  await assert.rejects(()=>prepareStationPublication({siteRoot:B,runs:[...runs,run(3)],readJobs:async id=>id===3?jobs(3):readJobs(id),fetchArtifact,legacyProof:async()=>proof,allowedLegacyWorkflowBlobs}));
 }finally{await rm(dir,{recursive:true,force:true});}
});
