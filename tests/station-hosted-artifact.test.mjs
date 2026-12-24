import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,cp,rm,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {stageFixtureCapsule,qualifyHostedArtifact} from '../scripts/check-station-recovery-artifact.mjs';
import {bindRecoveryArtifact} from '../scripts/station-recovery.mjs';
const head='a'.repeat(40),source='b'.repeat(40),publication={runId:321,attempt:1,head};
const expectedId=456,expectedZipDigest='c'.repeat(64),branch='fix/station-fixture',iso=n=>new Date(Date.UTC(2026,11,22,0,n)).toISOString();
async function scenario(t,currentAttempt=1){
 const dir=await mkdtemp(join(tmpdir(),'hosted-station-artifact-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const archive=join(dir,'staged'),staged=await stageFixtureCapsule({fixtureRoot:join(dir,'creator'),archive,publication});
 const run={id:publication.runId,run_attempt:currentAttempt,head_sha:head,head_branch:branch,path:'.github/workflows/station-recovery-qualification.yml',event:'pull_request'};
 const job={id:789,run_id:publication.runId,run_attempt:1,head_sha:head,head_branch:branch,name:'recover-station',conclusion:'success',steps:[
  {name:'Hosted recovery capsule '+staged.digest,number:7,conclusion:'success',started_at:iso(1),completed_at:iso(2)},
  {name:'Upload hosted recovery fixture',number:8,conclusion:'success',started_at:iso(2),completed_at:iso(4)}
 ]};
 const artifact={id:expectedId,name:staged.name,expired:false,size_in_bytes:1024,digest:'sha256:'+expectedZipDigest,created_at:iso(3),workflow_run:{id:publication.runId,head_sha:head,head_branch:branch}};
 let downloads=0,queries=[];
 const service={repo:'owner/repository',get:async path=>{
  queries.push(path);
  if(path==='actions/runs/'+publication.runId)return run;
  if(path==='actions/runs/'+publication.runId+'/attempts/1/jobs?per_page=100')return {total_count:1,jobs:[job]};
  if(path==='actions/runs/'+publication.runId+'/artifacts?name='+encodeURIComponent(staged.name)+'&per_page=100')return {total_count:1,artifacts:[artifact]};
  assert.fail('Unexpected API query '+path);
 }};
 const root=join(dir,'consumer');await mkdir(root);
 const args={publication,currentAttempt,source,digest:staged.digest,expectedId,expectedZipDigest,service,root,download:async x=>{
  downloads++;assert.equal(x.runId,publication.runId);assert.equal(x.repo,service.repo);assert.equal(x.name,staged.name);await cp(archive,x.destination,{recursive:true});
 }};
 return {args,run,job,artifact,archive,staged,queries,getDownloads:()=>downloads};
}
test('exact PR artifact metadata and fresh independently downloaded byte/readback fixture qualify without pretending Pages deployment',async t=>{
 const s=await scenario(t);
 const out=await qualifyHostedArtifact(s.args);
 assert.equal(s.getDownloads(),1);assert.equal(out.kind,'hosted-station-capsule-roundtrip-not-pages');assert.equal(out.artifactId,expectedId);assert.equal(out.raw.verifiedPaths,4);assert.equal(out.rawRequests,5);assert.equal(out.decodedRequests,5);assert.equal(out.decodedTransport.decodedTransport,2);assert.equal(out.negativeControls,2);assert.equal(out.metadataNegativeControls,2);
});
test('failed-job-only rerun uses explicitly recorded original producer attempt rather than guessing current attempt',async t=>{
 const s=await scenario(t,2);const out=await qualifyHostedArtifact(s.args);
 assert.equal(out.publication.attempt,1);assert(s.queries.some(x=>x.includes('/attempts/1/jobs')));
});
test('wrong upload receipt digest, actual branch, or artifact creation after upload fails before downloading',async t=>{
 const s=await scenario(t);s.artifact.digest='sha256:'+'d'.repeat(64);await assert.rejects(()=>qualifyHostedArtifact(s.args),/Wrong archive digest/);
 s.artifact.digest='sha256:'+expectedZipDigest;s.artifact.workflow_run.head_branch='main';await assert.rejects(()=>qualifyHostedArtifact(s.args),/run\/head mismatch/);
 s.artifact.workflow_run.head_branch=branch;s.artifact.created_at=iso(5);await assert.rejects(()=>qualifyHostedArtifact(s.args),/outside bound job window/);
 assert.equal(s.getDownloads(),0);
});
test('incomplete marker and wrong source job reject before artifact lookup',async t=>{
 const s=await scenario(t);s.job.steps[0].conclusion='skipped';await assert.rejects(()=>qualifyHostedArtifact(s.args),/Unbound hosted upload/);
 s.job.steps[0].conclusion='success';s.job.run_attempt=2;await assert.rejects(()=>qualifyHostedArtifact(s.args));
 assert.equal(s.getDownloads(),0);assert(!s.queries.some(x=>x.includes('/artifacts?')));
});
test('a fresh restored capsule with mutated member is rejected even if artifact metadata is perfect',async t=>{
 const s=await scenario(t);
 const file=s.staged.capsule.current.files.find(e=>e.path.endsWith('.gz')).path;
 await writeFile(join(s.archive,'station',file),Buffer.from('tampered'));
 await assert.rejects(()=>qualifyHostedArtifact(s.args));assert.equal(s.getDownloads(),1);
});
test('production and PR retain distinct branch requirements and exact upload time bounds',async t=>{
 const s=await scenario(t);
 const args={publication,digest:s.staged.digest,artifacts:[s.artifact],expectedBranch:branch,createdNotBefore:iso(2),createdNotAfter:iso(4)};
 assert.equal(bindRecoveryArtifact(args).id,expectedId);
 assert.throws(()=>bindRecoveryArtifact({...args,expectedBranch:'main'}));
 assert.throws(()=>bindRecoveryArtifact({...args,createdNotAfter:iso(2)}));
});

async function legacyScenario(t,{changedPublication=false,unreviewed=false,identityAware=false,workflowBlob='ba90cd6ab49c8e034155b1600e49ccbc5e1d93f0'}={}){
 const {probeLiveLegacy}=await import('../scripts/station-pages-runner.mjs');
 const {encodeBundle}=await import('../styles/tile-bundles.mjs');
 const {gzipSync}=await import('node:zlib');
 const manifest=Buffer.from(JSON.stringify({complete:true,schema:1,license:'ODbL-1.0',minzoom:3,maxzoom:7,polar:0,pendingRegions:0,completedRegions:32,stations:1,tiles:2,bundles:1}));
 const index=Buffer.from(JSON.stringify({zoom:3,bundles:['0/0']}));
 const bundle=gzipSync(encodeBundle(new Map([['3/0/0',Uint8Array.of(1)],['4/0/0',Uint8Array.of(2)]])));
 const content=new Map([['manifest.json',manifest],['index.json',index],['3/0/0.bundle.gz',bundle]]);
 const repo='owner/repository',origin='https://github.com',root=new URL('https://atlas.invalid/');
 let windows=0,reads=0;
 const service={repo,get:async path=>{
  if(path.startsWith('deployments?')){windows++;return [{id:changedPublication&&windows>1?11:10,environment:'github-pages',sha:head}];}
  if(path.startsWith('actions/runs/')){const id=Number(path.split('/').at(-1));return {id,head_sha:head,head_branch:'main',run_attempt:1,path:'.github/workflows/site.yml',event:'push'};}
  if(path.startsWith('contents/'))return {sha:unreviewed?'f'.repeat(40):workflowBlob};
  assert.fail('unexpected API path '+path);
 },paginated:async path=>{
  if(path.startsWith('deployments/')){const id=Number(path.split('/')[1]);return [{log_url:`${origin}/${repo}/actions/runs/${id}/job/${id+100}`}];}
  const id=Number(path.split('/')[2]);
  return [{id:id+100,name:'deploy',run_id:id,run_attempt:1,head_sha:head,head_branch:'main',conclusion:'success',steps:[
   {name:'Deploy to GitHub Pages',conclusion:'success',started_at:iso(id)},
   ...(identityAware?[{name:'Station deployment receipt '+'a'.repeat(64),conclusion:'success'},{name:'Upload verified station deployment receipt',conclusion:'success'}]:[])
  ]}];
 }};
 const fetcher=async url=>{reads++;const b=content.get(url.pathname.slice(1));return b?new Response(b):new Response('missing',{status:404});};
 return {run:()=>probeLiveLegacy(service,origin,root,fetcher),getReads:()=>reads,getWindows:()=>windows};
}
test('read-only live legacy probe confirms exact reviewed workflow, current and final index/manifest, and unchanged publication window',async t=>{
 const s=await legacyScenario(t),out=await s.run();
 assert.equal(out.kind,'read-only-live-legacy-qualification-not-deployment');assert.equal(out.deploymentId,10);assert.equal(out.proof.tiles,2);assert.equal(s.getWindows(),2);assert.equal(s.getReads(),5);
});
test('legacy probe refuses a concurrent publication even with exactly unchanged manifest/index/body',async t=>{
 const s=await legacyScenario(t,{changedPublication:true});
 await assert.rejects(()=>s.run(),/Live publication changed/);assert.equal(s.getReads(),5);
});
test('unreviewed workflow and already-identity-aware publication do not read or mislabel legacy data',async t=>{
 const a=await legacyScenario(t,{unreviewed:true});await assert.rejects(()=>a.run(),/not explicitly reviewed/);assert.equal(a.getReads(),0);
 const b=await legacyScenario(t,{identityAware:true});const result=await b.run();assert.equal(result.kind,'legacy-readback-not-applicable');assert.equal(b.getReads(),0);
});

test('exact #667 startup-only legacy workflow still requires complete bound readback',async t=>{
 const s=await legacyScenario(t,{workflowBlob:'d89d780c7c08e7fa818d4b20f00bc966d1935799'}),out=await s.run();
 assert.equal(out.kind,'read-only-live-legacy-qualification-not-deployment');assert.equal(out.proof.workflowBlob,'d89d780c7c08e7fa818d4b20f00bc966d1935799');assert.equal(s.getWindows(),2);assert.equal(s.getReads(),5);
 const changed=await legacyScenario(t,{workflowBlob:'d89d780c7c08e7fa818d4b20f00bc966d1935799',changedPublication:true});
 await assert.rejects(()=>changed.run(),/Live publication changed/);assert.equal(changed.getReads(),5);
});
