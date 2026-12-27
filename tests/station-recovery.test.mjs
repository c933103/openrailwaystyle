import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gzipSync,gunzipSync} from 'node:zlib';
import {encodeBundle} from '../styles/tile-bundles.mjs';
import {qualifyStationSite,prepareStationPublication,certifyStationPublication} from '../scripts/station-deployment.mjs';
import {latestPublication} from '../scripts/station-deployment-binding.mjs';
import {stageRecoveryCapsule,recoverStationPublication} from '../scripts/station-recovery.mjs';
const h='a'.repeat(40),pub=(id,attempt=1)=>({runId:id,attempt,head:h});
const run=(id,attempt=1)=>({id,run_attempt:attempt,head_branch:'main',event:'push',head_sha:h});
const station=site=>join(site,'data/station-points');
const baseURL=new URL('https://atlas.invalid/');
const iso=n=>new Date(Date.UTC(2026,11,22,0,n)).toISOString();
function jobs(digest,{deploy='success',post='failure',offset=0,runId=2,attempt=1}={}){
 const names=['Station recovery capsule '+digest,'Upload station recovery capsule','Run actions/upload-pages-artifact@v3','Wait for the just-uploaded Pages artifact','Deploy to GitHub Pages','Verify deployed current and retained station generations'];
 return [{name:'deploy',id:1234,run_id:runId,run_attempt:attempt,head_sha:h,head_branch:'main',conclusion:post,steps:names.map((name,i)=>({name,number:i+10,started_at:iso(i*2+offset),completed_at:iso(i*2+offset+1),conclusion:i===4?deploy:i===5?post:'success'}))}];
}
async function fixture(site,byte){
 const root=station(site);await mkdir(join(root,'3','0'),{recursive:true});
 const m={complete:true,schema:1,license:'ODbL-1.0',minzoom:3,maxzoom:7,polar:0,pendingRegions:0,completedRegions:32,stations:1,tiles:2,bundles:1};
 await writeFile(join(root,'manifest.json'),JSON.stringify(m));await writeFile(join(root,'index.json'),JSON.stringify({zoom:3,bundles:['0/0']}));
 await writeFile(join(root,'3/0/0.bundle.gz'),gzipSync(encodeBundle(new Map([['3/0/0',Uint8Array.of(byte)],['4/0/0',Uint8Array.of(byte+1)]]))));
 return qualifyStationSite(site);
}
async function scenario(t){
 const dir=await mkdtemp(join(tmpdir(),'station-recovery-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const A=join(dir,'A'),B=join(dir,'B'),C=join(dir,'C'),receiptA=join(dir,'receiptA'),capsuleB=join(dir,'capsuleB');
 const a=await fixture(A,1),b=await fixture(B,3),c=await fixture(C,5);
 let served=station(A),missing=null,decode=false,mutateManifest=false,manifestReads=0;
 const fetcher=async url=>{
  const path=url.pathname.slice(1);
  if(path===missing)return new Response('missing',{status:404});
  if(path==='manifest.json'&&mutateManifest&&++manifestReads>1)return new Response('changed');
  try{const data=await readFile(join(served,path));return new Response(decode&&path.endsWith('.gz')?gunzipSync(data):data);}catch{return new Response('missing',{status:404});}
 };
 const certA=await certifyStationPublication({siteRoot:A,baseURL,prepared:{current:a,previous:null},publication:pub(1),archiveRoot:receiptA,fetcher});
 const firstJobs=[{name:'deploy',conclusion:'success',steps:[
  {name:'Deploy to GitHub Pages',conclusion:'success',started_at:'2026-12-21T00:00:00Z'},
  {name:'Station deployment receipt '+certA.digest,conclusion:'success'},
  {name:'Upload verified station deployment receipt',conclusion:'success'}]}];
 const preparedB=await prepareStationPublication({siteRoot:B,runs:[run(1)],readJobs:async()=>firstJobs,fetchArtifact:async()=>({artifacts:[{name:certA.name,expired:false,workflow_run:{id:1,head_sha:h,head_branch:'main'}}],bytes:await readFile(join(receiptA,'receipt.json')),root:join(receiptA,'station')})});
 assert.equal(preparedB.previous.manifestSHA256,a.manifestSHA256);
 const capsule=await stageRecoveryCapsule({siteRoot:B,prepared:preparedB,publication:pub(2),archiveRoot:capsuleB});
 served=station(B);
 const artifact={id:123,size_in_bytes:1024,created_at:iso(2),name:capsule.name,expired:false,workflow_run:{id:2,head_sha:h,head_branch:'main'}};
 const bytes=await readFile(join(capsuleB,'capsule.json')),root=join(capsuleB,'station');
 const readJobs=async id=>id===1?firstJobs:jobs(capsule.digest);
 const p=await latestPublication([run(1),run(2)],readJobs);
 const fetchRecovery=async()=>({artifacts:[artifact],bytes,root});
 const params={publication:p,artifacts:[artifact],bytes,root,baseURL,fetcher};
 const prep={siteRoot:C,runs:[run(1),run(2)],readJobs,fetchRecovery,recoveryBaseURL:baseURL,recoveryFetcher:fetcher,legacyProof:async()=>assert.fail('Never bootstrap or fall back to an older receipt')};
 return {a,b,c,A,B,C,artifact,capsule,preparedB,p,params,prep,fetchRecovery,readJobs,fetcher,root,bytes,
  setMissing:x=>missing=x,setDecode:x=>decode=x,setServed:x=>served=station(x),setMutate:x=>{mutateManifest=x;manifestReads=0;}};
}
test('postdeploy failure recovers latest exact capsule, verifies current plus old union, retains only latest current',async t=>{
 const s=await scenario(t);
 const C=await prepareStationPublication(s.prep);
 assert.equal(s.p.complete,false);assert.equal(s.p.deploySucceeded,true);assert.equal(s.p.recoveryBound,true);
 const recovered=await recoverStationPublication(s.params);assert.equal(recovered.kind,'recovered-station-publication-only');assert.equal(recovered.readback.verifiedPaths,4);assert.equal(C.current.manifestSHA256,s.c.manifestSHA256);assert.equal(C.previous.manifestSHA256,s.b.manifestSHA256);
 assert.equal(C.recovered.readback.previous,s.a.manifestSHA256);
 const old=s.a.files.find(e=>e.path.includes('members/'));await assert.rejects(()=>readFile(join(station(s.C),old.path)),{code:'ENOENT'});
 const newest=await readFile(join(station(s.C),s.b.files.find(e=>e.path.includes('members/')).path));assert(newest.length>0);
});
test('decode transport and missing retained predecessor are handled without accepting an incomplete union',async t=>{
 const s=await scenario(t);s.setDecode(true);
 const recovered=await recoverStationPublication(s.params);assert.equal(recovered.readback.decodedTransport,2);
 s.setMissing(s.a.files.find(e=>e.path.includes('members/')).path);
 await assert.rejects(()=>prepareStationPublication(s.prep),/Unverified response 404/);
});
test('wrong live current or concurrent manifest switch must fail',async t=>{
 const s=await scenario(t);s.setServed(s.A);await assert.rejects(()=>recoverStationPublication(s.params),/Served current manifest mismatch/);
 s.setServed(s.B);s.setMutate(true);await assert.rejects(()=>recoverStationPublication(s.params),/Served current manifest mismatch/);
});
test('wrong artifact, expired, duplicate, wrong head, wrong time, corrupted capsule and archive fail closed',async t=>{
 const s=await scenario(t);
 for(const artifacts of [[],[s.artifact,s.artifact],[{...s.artifact,expired:true}],[{...s.artifact,workflow_run:{...s.artifact.workflow_run,head_sha:'b'.repeat(40)}}],[{...s.artifact,created_at:iso(9)}],[{...s.artifact,name:s.artifact.name.replace('-2-1-','-2-2-')}]]){
  await assert.rejects(()=>recoverStationPublication({...s.params,artifacts}));
 }
 await assert.rejects(()=>recoverStationPublication({...s.params,bytes:Buffer.concat([s.bytes,Buffer.from(' ')] )}),/digest mismatch/);
 await unlink(join(s.root,s.b.files.find(e=>e.path.includes('members/')).path));
 await assert.rejects(()=>recoverStationPublication(s.params));
});
test('failed deploy, skipped upload, out-of-order step, and newer attempt without capsule cannot recover older one',async t=>{
 const s=await scenario(t);
 for(const broken of [jobs(s.capsule.digest,{deploy:'failure'}),jobs(s.capsule.digest),jobs(s.capsule.digest)]){
  if(broken[0].steps[4].conclusion==='success'){
   const step=broken[0].steps[1];if(step.conclusion==='success')step.conclusion='skipped';
  }
  const p=await latestPublication([run(2)],async()=>broken);
  assert.equal(p.recoveryBound,false);await assert.rejects(()=>recoverStationPublication({...s.params,publication:p}));
 }
 const wrongAttempt=jobs(s.capsule.digest,{attempt:2});
 assert.equal((await latestPublication([run(2)],async()=>wrongAttempt)).recoveryBound,false);
 const reordered=jobs(s.capsule.digest);reordered[0].steps[1].number=99;
 assert.equal((await latestPublication([run(2)],async()=>reordered)).recoveryBound,false);
 const p=await latestPublication([run(2,2)],async(_,attempt)=>attempt===1?jobs(s.capsule.digest):[{name:'deploy',conclusion:'failure',steps:[{name:'Deploy to GitHub Pages',started_at:iso(20),conclusion:'failure'}]}]);
 assert.equal(p.attempt,2);assert.equal(p.recoveryDigest,null);
});
test('a valid receipt still has priority and a receipt failure never silently tries a capsule',async t=>{
 const s=await scenario(t);const j=jobs(s.capsule.digest,{post:'success'});
 j[0].steps.push({name:'Station deployment receipt '+'c'.repeat(64),conclusion:'success'},{name:'Upload verified station deployment receipt',conclusion:'success'});
 await assert.rejects(()=>prepareStationPublication({...s.prep,readJobs:async id=>id===2?j:s.readJobs(id),fetchArtifact:async()=>{throw Error('receipt unavailable');},fetchRecovery:async()=>assert.fail('must not mask bad receipt')}),/receipt unavailable/);
});
test('staging refuses changed retained bytes before page upload',async t=>{
 const s=await scenario(t);
 const entry=s.a.files.find(e=>e.path.includes('members/'));
 await writeFile(join(station(s.B),entry.path),Buffer.from('changed'));
 await assert.rejects(()=>stageRecoveryCapsule({siteRoot:s.B,prepared:s.preparedB,publication:pub(2,2),archiveRoot:join(s.B,'bad')}));
});
test('environment status binds exact job ID and SHA, including two reruns of one run',async()=>{
 const {environmentRunBindings,requireEnvironmentJob}=await import('../scripts/station-pages-runner.mjs');
 const repo='owner/project',origin='https://github.com',d=[{id:10,environment:'github-pages',sha:h},{id:11,environment:'github-pages',sha:h}];
 const read=id=>[{log_url:`${origin}/${repo}/actions/runs/2/job/${id+100}`}];
 const b=await environmentRunBindings(d,read,repo,origin);
 assert.equal(requireEnvironmentJob(b,{...pub(2),jobId:110}),10);assert.equal(requireEnvironmentJob(b,{...pub(2,2),jobId:111}),11);
 assert.throws(()=>requireEnvironmentJob(b,{...pub(2),jobId:999}));
 assert.throws(()=>requireEnvironmentJob(b,{...pub(2),head:'b'.repeat(40),jobId:110}));
 await assert.rejects(()=>environmentRunBindings(d,async()=>read(10),repo,origin),/Multiple deployment records/);
 await assert.rejects(()=>environmentRunBindings(d,async()=>[{log_url:`${origin}/${repo}/actions/runs/2`}],repo,origin),/ambiguous Pages deployment job/);
});
test('metadata-only probe selects a successful deploy step even where whole job failed',async()=>{
 const {probeEnvironmentHistory}=await import('../scripts/station-pages-runner.mjs');
 const repo='owner/project',origin='https://github.com';
 const api={repo,get:async path=>path.startsWith('deployments?')?[{id:10,environment:'github-pages',sha:h}]:{...run(2),path:'.github/workflows/site.yml'},paginated:async path=>path.startsWith('deployments/')?[{log_url:`${origin}/${repo}/actions/runs/2/job/1234`}]:jobs('c'.repeat(64))};
 const p=await probeEnvironmentHistory(api,origin);assert.equal(p.latest.complete,false);assert.equal(p.latest.deploySucceeded,true);assert.equal(p.latest.recoveryBound,true);assert.equal(p.deploymentId,10);assert.equal(p.kind,'read-only-metadata-qualification-not-deployment');
});
