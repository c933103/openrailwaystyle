// Read-only hosted qualification of the *station capsule* artifact, using
// synthetic files. Neither job publishes Pages or changes a production site.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp,rm,appendFile,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {encodeBundle} from '../styles/tile-bundles.mjs';
import {qualifyStationSite} from './station-deployment.mjs';
import {retain} from './station-generation.mjs';
import {stageRecoveryCapsule,bindRecoveryArtifact,verifyRecoveryCapsuleBytes,recoveryName} from './station-recovery.mjs';
const station=site=>join(site,'data/station-points');
const positive=n=>Number.isSafeInteger(n)&&n>0;
const hex=/^[a-f0-9]{64}$/,oid=/^[a-f0-9]{40}$/;
async function fixture(site,byte){
 const root=station(site);await mkdir(join(root,'3','0'),{recursive:true});
 const m={complete:true,schema:1,license:'ODbL-1.0',minzoom:3,maxzoom:7,polar:0,pendingRegions:0,completedRegions:32,stations:1,tiles:2,bundles:1};
 await writeFile(join(root,'manifest.json'),JSON.stringify(m));
 await writeFile(join(root,'index.json'),JSON.stringify({zoom:3,bundles:['0/0']}));
 await writeFile(join(root,'3/0/0.bundle.gz'),gzipSync(encodeBundle(new Map([['3/0/0',Uint8Array.of(byte)],['4/0/0',Uint8Array.of(byte+1)]]))));
 return qualifyStationSite(site);
}
async function createFixture(root){
 const A=join(root,'A'),B=join(root,'B'),a=await fixture(A,1),b=await fixture(B,3);
 const previousManifest=await readFile(join(station(A),'manifest.json'));
 const prepared=await retain({siteRoot:B,previousRoot:station(A),previousManifest,previousReceipt:a,expectedPreviousManifestSHA256:a.manifestSHA256,limitBytes:64*1024*1024});
 assert.deepEqual(prepared.current,b);assert.deepEqual(prepared.previous,a);assert(prepared.addedBytes>0);
 return {B,a,b,prepared};
}
export async function stageFixtureCapsule({fixtureRoot,archive,publication}){
 const {B,prepared}=await createFixture(fixtureRoot);
 return stageRecoveryCapsule({siteRoot:B,prepared,publication,archiveRoot:archive});
}
function identity(mode){
 const currentAttempt=Number(process.env.GITHUB_RUN_ATTEMPT);
 const p={runId:Number(process.env.GITHUB_RUN_ID),attempt:mode==='check'?Number(process.env.STATION_FIXTURE_STAGE_ATTEMPT):currentAttempt,head:process.env.STATION_FIXTURE_HEAD};
 assert(positive(p.runId)&&positive(currentAttempt)&&positive(p.attempt)&&p.attempt<=currentAttempt&&oid.test(p.head));
 return p;
}
function checkout(){
 const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
 assert(oid.test(head)&&head===process.env.GITHUB_SHA,'Unexpected checkout source');
 return head;
}
function api(){
 const repo=process.env.GITHUB_REPOSITORY,token=process.env.GH_TOKEN,base=new URL(process.env.GITHUB_API_URL);
 assert(/^[\w.-]+\/[\w.-]+$/.test(repo??'')&&token&&base.protocol==='https:'&&!base.username&&!base.password&&!base.search&&!base.hash);
 return {repo,get:async path=>{
  const res=await fetch(new URL('repos/'+repo+'/'+path,base.href.replace(/\/?$/,'/')),{headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json'},redirect:'error',signal:AbortSignal.timeout(30000)});
  assert(res.ok,'GitHub API HTTP '+res.status+' for '+path);return res.json();
 }};
}
export async function checkFixtureBytes({fixtureRoot,archive,publication,digest}){
 const {B,a,b}=await createFixture(fixtureRoot);
 const capsule=join(archive,'capsule.json'),stat=await lstat(capsule);
 assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.size<=256*1024);
 const bytes=await readFile(capsule),root=join(archive,'station');
 let missing=null,requests=0,decoded=false;
 const server=createServer(async (req,res)=>{
  requests++;const path=req.url.slice(1);
  if(path.includes('..')||path===missing){res.writeHead(404).end();return;}
  try{const data=await readFile(join(station(B),path));if(decoded&&path.endsWith('.gz'))res.setHeader('Content-Encoding','gzip');res.end(data);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const baseURL=new URL('http://127.0.0.1:'+server.address().port+'/');
 try{
  const args={publication,digest,bytes,root,baseURL};
  await assert.rejects(()=>verifyRecoveryCapsuleBytes({...args,bytes:Buffer.concat([bytes,Buffer.from(' ')] )}),/digest mismatch/);
  missing=a.files.find(e=>!b.files.some(n=>n.path===e.path)).path;
  await assert.rejects(()=>verifyRecoveryCapsuleBytes(args),/Unverified response 404/);
  requests=0;missing=null;
  const raw=await verifyRecoveryCapsuleBytes(args);assert.deepEqual(raw.current,b);assert.deepEqual(raw.previous,a);assert.equal(raw.readback.verifiedPaths,4);
  const rawRequests=requests;
  requests=0;decoded=true;
  const compressedTransport=await verifyRecoveryCapsuleBytes(args);
  assert.equal(compressedTransport.readback.decodedTransport,2);
  return {raw:raw.readback,decodedTransport:compressedTransport.readback,rawRequests,decodedRequests:requests,negativeControls:2};
 }finally{await new Promise(r=>server.close(r));}
}
export async function qualifyHostedArtifact({publication:p,currentAttempt,source,digest,expectedId,expectedZipDigest,service,download,root}){
 assert(positive(p.runId)&&positive(p.attempt)&&positive(currentAttempt)&&p.attempt<=currentAttempt&&oid.test(p.head)&&oid.test(source));
 assert(hex.test(digest??'')&&positive(expectedId)&&hex.test((expectedZipDigest??'').replace(/^sha256:/,'')),'Missing stage job output');
  const run=await service.get('actions/runs/'+p.runId);
  assert(run.id===p.runId&&run.run_attempt===currentAttempt&&run.head_sha===p.head&&run.path==='.github/workflows/station-recovery-qualification.yml'&&['pull_request','workflow_dispatch'].includes(run.event),'Wrong qualification run');
  const payload=await service.get('actions/runs/'+p.runId+'/attempts/'+p.attempt+'/jobs?per_page=100');
  assert.equal(payload.jobs.length,payload.total_count);
  const creators=payload.jobs.filter(j=>j.name==='recover-station');
  assert.equal(creators.length,1);
  const creator=creators[0];
  assert(positive(creator.id)&&creator.run_id===p.runId&&creator.run_attempt===p.attempt&&creator.head_sha===p.head&&creator.head_branch===run.head_branch&&creator.conclusion==='success');
  const markers=creator.steps.filter(s=>s.name==='Hosted recovery capsule '+digest);
  const uploads=creator.steps.filter(s=>s.name==='Upload hosted recovery fixture');
  assert.equal(markers.length,1);assert.equal(uploads.length,1);
  const marker=markers[0],upload=uploads[0];
  assert(marker.conclusion==='success'&&upload.conclusion==='success'&&upload.number>marker.number&&Date.parse(upload.started_at)>=Date.parse(marker.completed_at),'Unbound hosted upload');
  const name=recoveryName(p,digest);
  let artifacts=[];
  // Allow eventual indexing only; never retry a conflicting metadata result.
  for(let i=0;i<3;i++){
   const result=await service.get('actions/runs/'+p.runId+'/artifacts?name='+encodeURIComponent(name)+'&per_page=100');
   assert.equal(result.total_count,result.artifacts.length);
   artifacts=result.artifacts;if(artifacts.length)break;
   if(i<2)await new Promise(r=>setTimeout(r,2000));
  }
  const binding={publication:p,digest,artifacts,expectedBranch:run.head_branch,createdNotBefore:upload.started_at,createdNotAfter:upload.completed_at,expectedArtifactId:expectedId,expectedZipDigest};
  const artifact=bindRecoveryArtifact(binding);
  assert.throws(()=>bindRecoveryArtifact({...binding,expectedArtifactId:expectedId+1}),/Wrong just-uploaded artifact ID/);
  assert.throws(()=>bindRecoveryArtifact({...binding,expectedZipDigest:'0'.repeat(64)===expectedZipDigest.replace(/^sha256:/,'')?'1'.repeat(64):'0'.repeat(64)}),/Wrong archive digest/);
  const fresh=join(root,'fresh');await mkdir(fresh);
  await download({runId:p.runId,repo:service.repo,name,destination:fresh});
  const evidence=await checkFixtureBytes({fixtureRoot:join(root,'fixture'),archive:fresh,publication:p,digest});
  return {kind:'hosted-station-capsule-roundtrip-not-pages',publication:p,checkout:source,artifactId:artifact.id,artifactZipDigest:artifact.digest,capsuleDigest:digest,createdAt:artifact.created_at,uploadStarted:upload.started_at,uploadCompleted:upload.completed_at,jobId:creator.id,...evidence,metadataNegativeControls:2};
}
async function main(){
 const [mode,archive]=process.argv.slice(2);const p=identity(mode),source=checkout();
 const tmp=await mkdtemp(join(tmpdir(),'hosted-station-recovery-'));
 try{
  if(mode==='stage'){
   assert(archive);
   const staged=await stageFixtureCapsule({fixtureRoot:tmp,archive,publication:p});
   await appendFile(process.env.GITHUB_OUTPUT,`digest=${staged.digest}\nname=${staged.name}\ncheckout=${source}\nattempt=${p.attempt}\n`);
   console.log(JSON.stringify({kind:'synthetic-station-capsule-staged-not-pages',publication:p,checkout:source,digest:staged.digest,files:staged.capsule.current.files.length}));
   return;
  }
  assert.equal(mode,'check');
  const digest=process.env.STATION_FIXTURE_DIGEST,expectedId=Number(process.env.STATION_FIXTURE_ARTIFACT_ID),expectedZipDigest=process.env.STATION_FIXTURE_ZIP_DIGEST;
  assert(hex.test(digest??'')&&positive(expectedId)&&hex.test((expectedZipDigest??'').replace(/^sha256:/,'')),'Missing stage job output');
  assert.equal(source,process.env.STATION_FIXTURE_CHECKOUT);
  const result=await qualifyHostedArtifact({publication:p,currentAttempt:Number(process.env.GITHUB_RUN_ATTEMPT),source,digest,expectedId,expectedZipDigest,service:api(),root:tmp,download:async ({runId,repo,name,destination})=>execFileSync('gh',['run','download',String(runId),'--repo',repo,'--name',name,'--dir',destination],{stdio:'inherit',timeout:180000})});
  console.log(JSON.stringify(result));
 }finally{await rm(tmp,{recursive:true,force:true});}
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href)await main();
