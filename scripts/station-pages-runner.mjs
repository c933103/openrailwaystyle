// Candidate GitHub runner adapter. Must be qualified on hosted workflow with
// actual deployment-status/log URL metadata before enabling production gate.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,appendFile,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {qualifyStationSite,prepareStationPublication,certifyStationPublication} from './station-deployment.mjs';
import {latestPublication} from './station-deployment-binding.mjs';
import {recoveryName,stageRecoveryCapsule} from './station-recovery.mjs';
import {verifyLegacyStation} from './station-legacy-readback.mjs';
const oid=/^[a-f0-9]{40}$/;
const positive=n=>Number.isSafeInteger(n)&&n>0;
// Exact reviewed pre-feature workflow blobs only. #661 changes the push
// [hold-pages] predicate; #667 adds the reviewed startup packaging step but
// does not change station data selection, publication, or legacy readback.
const allowedLegacyWorkflowBlobs=new Set([
 '561dcb8181efac4961beab57dde85400746ce04b',
 'ba90cd6ab49c8e034155b1600e49ccbc5e1d93f0',
 'd89d780c7c08e7fa818d4b20f00bc966d1935799',
 // #668 adds only the reviewed individual-tile staging line; its live
 // legacy proof must now reconstruct and retain the advertised generation.
 '008d3868bce7229acb352df10b68a4c95eb6ff0b',
 // #669 adds WebKit installation to the startup-preload browser cohort only.
 'a0f4167df8bc51db6114f60f0ca792f32e1ae68e'
]);
// Use environment deployment history rather than runs sorted by creation date:
// rerunning an old Actions run can publish after a newer run.
export async function environmentRunBindings(deployments,readStatuses,repo,serverOrigin){
 assert(Array.isArray(deployments)&&deployments.length>0,'No Pages environment deployments');
 const bindings=new Map(),deploymentIds=new Set();
 for(const d of deployments){
  assert(d.environment==='github-pages'&&positive(d.id)&&oid.test(d.sha)&&!deploymentIds.has(d.id),'Invalid or duplicate Pages deployment record');
  deploymentIds.add(d.id);
  const statuses=await readStatuses(d.id);assert(Array.isArray(statuses)&&statuses.length>0,'Missing deployment status history');
  const found=new Set(),jobs=new Set();
  for(const s of statuses){
   for(const value of [s.log_url,s.target_url]){
    if(!value)continue;let url;try{url=new URL(value);}catch{continue;}
    if(url.origin!==serverOrigin)continue;
    const prefix='/'+repo+'/actions/runs/';
    if(!url.pathname.startsWith(prefix))continue;
    const match=/^(\d+)(?:\/attempts\/\d+)?(?:\/job\/(\d+))?\/?$/.exec(url.pathname.slice(prefix.length));
    if(match&&positive(Number(match[1]))){
     found.add(Number(match[1]));
     if(match[2]&&positive(Number(match[2])))jobs.add(Number(match[2]));
    }
   }
  }
  assert.equal(found.size,1,'Unbound or ambiguous Pages deployment '+d.id);
  assert.equal(jobs.size,1,'Unbound or ambiguous Pages deployment job '+d.id);
  const runId=[...found][0],jobId=[...jobs][0],list=bindings.get(runId)??new Map();
  assert(!list.has(jobId),'Multiple deployment records for the same Pages job '+jobId);
  list.set(jobId,{deploymentId:d.id,head:d.sha});
  bindings.set(runId,list);
 }
 return bindings;
}
export async function environmentRunIds(deployments,readStatuses,repo,serverOrigin){
 return [...(await environmentRunBindings(deployments,readStatuses,repo,serverOrigin)).keys()];
}
export function requireEnvironmentJob(bindings,p){
 const d=bindings.get(p.runId)?.get(p.jobId);
 assert(d&&d.head===p.head,'Selected Pages job/head lacks exact environment binding');
 return d.deploymentId;
}
function github(){
 const repo=process.env.GITHUB_REPOSITORY,api=process.env.GITHUB_API_URL,token=process.env.GH_TOKEN;
 assert(/^[\w.-]+\/[\w.-]+$/.test(repo??'')&&api&&token,'Missing trusted runner input');
 async function get(path){
  const res=await fetch(api+'/repos/'+repo+'/'+path,{redirect:'error',signal:AbortSignal.timeout(30000),headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json'}});
  assert(res.ok,'GitHub API HTTP '+res.status+' for '+path);return res.json();
 }
 async function paginated(path,field,cap=1000){
  const rows=[];for(let page=1;page<=Math.ceil(cap/100);page++){
   const data=await get(path+(path.includes('?')?'&':'?')+'per_page=100&page='+page),part=field?data[field]:data;
   assert(Array.isArray(part));rows.push(...part);
   if(part.length<100){if(field&&Number.isSafeInteger(data.total_count))assert.equal(rows.length,data.total_count,'Incomplete API pagination');return rows;}
  }
  throw Error('GitHub API pagination bound reached; do not assume complete history');
 }
 return {repo,get,paginated};
}
export async function loadEnvironmentHistory(api,serverOrigin){
  // First page ordered by deployment creation time. A fail-closed scan of all
  // recent environment jobs is enough only if the newest prior publication
  // is found; never bootstrap if no actual publication exists in this window.
  const deployments=await api.get('deployments?environment=github-pages&per_page=20');
  const bindings=await environmentRunBindings(deployments,id=>api.paginated('deployments/'+id+'/statuses',null),api.repo,serverOrigin),ids=[...bindings.keys()];
  const runs=[];for(const id of ids){
   const run=await api.get('actions/runs/'+id);
   assert(run.id===id&&run.path==='.github/workflows/site.yml'&&run.head_branch==='main'&&run.event!=='pull_request','Unexpected Pages publication workflow');
   assert([...bindings.get(id).values()].every(d=>d.head===run.head_sha),'Environment and run head mismatch');
   runs.push(run);
  }
  const readJobs=(id,attempt)=>api.paginated('actions/runs/'+id+'/attempts/'+attempt+'/jobs','jobs');
  return {bindings,runs,readJobs};
}
export async function probeEnvironmentHistory(api,serverOrigin){
 const {bindings,runs,readJobs}=await loadEnvironmentHistory(api,serverOrigin);
 const prior=await latestPublication(runs,readJobs);
 assert(prior,'No actual Pages publication in bounded history');
 assert(prior.jobIdentityMatches,'Selected historical job metadata does not match run/attempt/head');
 const deploymentId=requireEnvironmentJob(bindings,prior);
 return {kind:'read-only-metadata-qualification-not-deployment',deployments:[...bindings.values()].reduce((n,x)=>n+x.size,0),runs:runs.length,latest:prior,deploymentId};
}
// Read-only PR qualification of the CURRENT legacy data, bracketed by the
// actual environment selection. It never stages/upload/deploys a Pages site.
export async function probeLiveLegacy(api,serverOrigin,root,fetcher=fetch){
 const before=await probeEnvironmentHistory(api,serverOrigin),prior=before.latest;
 if(prior.receiptDigest||prior.recoveryStepPresent){
  return {kind:'legacy-readback-not-applicable',reason:'Identity-aware publication; qualify actual receipt/capsule separately',publication:prior};
 }
 assert(prior.complete,'Latest Pages publication not complete; retry after the active deployment');
 const file=await api.get('contents/.github/workflows/site.yml?ref='+prior.head);
 assert(allowedLegacyWorkflowBlobs.has(file.sha),'Latest pre-feature workflow not explicitly reviewed');
 const proof=await verifyLegacyStation({root,publication:prior,workflowBlob:file.sha,allowedLegacyWorkflowBlobs,fetcher});
 const after=await probeEnvironmentHistory(api,serverOrigin);
 assert.equal(after.deploymentId,before.deploymentId,'Live publication changed during legacy readback');
 assert.deepEqual(after.latest,before.latest,'Live publication/job changed during legacy readback');
 return {kind:'read-only-live-legacy-qualification-not-deployment',deploymentId:before.deploymentId,publication:prior,proof};
}
async function main(){
 const [mode,siteRoot,state,extra]=process.argv.slice(2);
 if(mode==='probe-legacy'){
  const root=new URL('data/station-points/',new URL(siteRoot));
  assert(root.protocol==='https:'&&!root.username&&!root.password&&!root.search&&!root.hash);
  console.log(JSON.stringify(await probeLiveLegacy(github(),new URL(process.env.GITHUB_SERVER_URL).origin,root)));return;
 }
 if(mode==='probe-metadata'){console.log(JSON.stringify(await probeEnvironmentHistory(github(),new URL(process.env.GITHUB_SERVER_URL).origin)));return;}
 if(mode==='qualify'){console.log(JSON.stringify(await qualifyStationSite(siteRoot)));return;}
 assert(process.env.GITHUB_REF==='refs/heads/main'&&process.env.GITHUB_EVENT_NAME!=='pull_request');
 const publication={runId:Number(process.env.GITHUB_RUN_ID),attempt:Number(process.env.GITHUB_RUN_ATTEMPT),head:process.env.GITHUB_SHA};
 assert(positive(publication.runId)&&positive(publication.attempt)&&oid.test(publication.head));
 if(mode==='prepare'){
  const api=github(),serverOrigin=new URL(process.env.GITHUB_SERVER_URL).origin;
  const {bindings,runs,readJobs}=await loadEnvironmentHistory(api,serverOrigin);
  assert(bindings.has(publication.runId),'Current environment job is not bound yet');
  const currentJobs=(await readJobs(publication.runId,publication.attempt)).filter(j=>j.name==='deploy');
  assert.equal(currentJobs.length,1,'Current Pages job unavailable');
  const currentJob=currentJobs[0];
  assert(currentJob.run_id===publication.runId&&currentJob.run_attempt===publication.attempt&&currentJob.head_sha===publication.head);
  requireEnvironmentJob(bindings,{...publication,jobId:currentJob.id});
  const out=await prepareStationPublication({siteRoot,runs,readJobs,excludeRun:publication.runId,excludeAttempt:publication.attempt,allowedLegacyWorkflowBlobs,verifyPublication:prior=>{assert(prior.jobIdentityMatches,'Selected historical job metadata does not match run/attempt/head');return requireEnvironmentJob(bindings,prior);},
   legacyProof:async prior=>{
    const file=await api.get('contents/.github/workflows/site.yml?ref='+prior.head);
    return verifyLegacyStation({root:new URL('data/station-points/',new URL(extra)),publication:prior,workflowBlob:file.sha,allowedLegacyWorkflowBlobs,sidecarRoot:await mkdtemp(join(tmpdir(),'legacy-station-tiles-'))});
   },
   recoveryBaseURL:new URL('data/station-points/',new URL(extra)),
   fetchRecovery:async prior=>{
    const name=recoveryName(prior,prior.recoveryDigest);
    const artifacts=await api.paginated('actions/runs/'+prior.runId+'/artifacts','artifacts');
    const matches=artifacts.filter(a=>a.name===name&&a.expired===false);
    assert.equal(matches.length,1,'No exact recovery capsule');
    const a=matches[0];assert(a.workflow_run?.id===prior.runId&&a.workflow_run?.head_sha===prior.head&&a.workflow_run?.head_branch==='main','Recovery capsule outside exact run/head');
    const dir=await mkdtemp(join(tmpdir(),'station-recovery-'));
    execFileSync('gh',['run','download',String(prior.runId),'--repo',api.repo,'--name',name,'--dir',dir],{stdio:'inherit',timeout:180000});
    const capsule=join(dir,'capsule.json'),stat=await lstat(capsule);
    assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.size<=16*1024*1024,'Invalid downloaded capsule');
    return {artifacts,bytes:await readFile(capsule),root:join(dir,'station')};
   },
   fetchArtifact:async(prior,name)=>{
    const artifacts=await api.paginated('actions/runs/'+prior.runId+'/artifacts','artifacts');
    const matches=artifacts.filter(a=>a.name===name&&a.expired===false);
    assert.equal(matches.length,1,'No exact prior receipt artifact');
    const dir=await mkdtemp(join(tmpdir(),'station-receipt-'));
    // gh receives an exact name and run id, not arbitrary artifact contents.
    // No files in the artifact are executed; module verifies exact receipt and
    // all station members before use.
    execFileSync('gh',['run','download',String(prior.runId),'--repo',api.repo,'--name',name,'--dir',dir],{stdio:'inherit',timeout:180000});
    return {artifacts,bytes:await readFile(join(dir,'receipt.json')),root:join(dir,'station')};
   }});
  await writeFile(state,JSON.stringify(out)+'\n',{flag:'wx'});console.log('Prepared exact station generation',out.current.manifestSHA256,'previous',out.previous?.manifestSHA256??'legacy bootstrap','bytes',out.siteBytes);return;
 }
 if(mode==='stage-recovery'){
  const prepared=JSON.parse(await readFile(state,'utf8')),archiveRoot=process.env.STATION_RECOVERY_DIR;
  assert(archiveRoot);
  const result=await stageRecoveryCapsule({siteRoot,prepared,publication,archiveRoot});
  await appendFile(process.env.GITHUB_OUTPUT,`digest=${result.digest}\nname=${result.name}\n`);
  console.log('Prepared recovery capsule (not a deployment receipt):',result.digest);return;
 }
 if(mode==='certify'){
  const prepared=JSON.parse(await readFile(state,'utf8')),archiveRoot=process.env.STATION_RECEIPT_DIR;
  assert(archiveRoot);
  const result=await certifyStationPublication({siteRoot,baseURL:new URL('data/station-points/',new URL(extra)),prepared,publication,archiveRoot,attempts:6});
  await appendFile(process.env.GITHUB_OUTPUT,`digest=${result.digest}\nname=${result.name}\n`);
  console.log(JSON.stringify(result.readback));return;
 }
 throw Error('Usage: station-pages-runner.mjs probe-metadata | probe-legacy SITE_URL | qualify SITE | prepare SITE STATE SITE_URL | stage-recovery SITE STATE | certify SITE STATE SITE_URL');
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href)await main();
