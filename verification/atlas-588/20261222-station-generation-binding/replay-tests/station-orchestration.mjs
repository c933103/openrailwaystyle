import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,cp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {qualifyStationSite,prepareStationPublication,certifyStationPublication} from '../scripts/station-deployment.mjs';
import {verifyLegacyStation} from '../scripts/station-legacy-readback.mjs';
const root=process.argv[2],src='/tmp/atlas-stations-real-0740',h='a'.repeat(40),workflow='b'.repeat(40);
const base=join(root,'orchestration'),siteA=join(base,'A'),siteB=join(base,'B');
const station=site=>join(site,'data/station-points'),archiveA=join(base,'archive-A'),archiveB=join(base,'archive-B');
await mkdir(base);
for(const [site,c] of [[siteA,'A'],[siteB,'B']]){
 await mkdir(station(site),{recursive:true});for(const f of ['3','index.json'])await cp(join(src,c,f),join(station(site),f),{recursive:true});
 const m=JSON.parse(await readFile(join(src,c,'manifest.json')));delete m.memberIdentity;
 await writeFile(join(station(site),'manifest.json'),JSON.stringify(m)+'\n');
}
let serve=station(siteA),broken=false;
const server=createServer(async(req,res)=>{
 try{if(broken&&req.url.includes('members/')){res.writeHead(404).end();return;}res.end(await readFile(join(serve,req.url.slice(1))));}catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url=new URL('http://127.0.0.1:'+server.address().port+'/');
const run=id=>({id,run_attempt:1,head_branch:'main',head_sha:h,event:'push'});
const deploy=(id,digest)=>[{name:'deploy',conclusion:'success',steps:[{name:'Deploy to GitHub Pages',started_at:`2026-12-${20+id}T08:00:00Z`,conclusion:'success'},...(digest?[{name:'Station deployment receipt '+digest,conclusion:'success'},{name:'Upload verified station deployment receipt',conclusion:'success'}]:[])]}];
const publication=id=>({runId:id,attempt:1,head:h});
const allowedLegacyWorkflowBlobs=new Set([workflow]);let checks=0;
try{
 const proof=await verifyLegacyStation({root:url,publication:{...publication(1),complete:true,receiptStepPresent:false,receiptDigest:null},workflowBlob:workflow,allowedLegacyWorkflowBlobs});
 assert.equal(proof.tiles,2496);checks++;
 const currentA=await qualifyStationSite(siteA);assert.equal(currentA.files.length,27);
 const a=await prepareStationPublication({siteRoot:siteA,runs:[run(1)],readJobs:async()=>deploy(1),legacyProof:async()=>proof,allowedLegacyWorkflowBlobs});
 assert.equal(a.previous,null);checks++;
 const certA=await certifyStationPublication({siteRoot:siteA,baseURL:url,prepared:a,publication:publication(2),archiveRoot:archiveA});
 assert.equal(certA.readback.verifiedPaths,28);checks++;
 await assert.rejects(()=>verifyLegacyStation({root:url,publication:{...publication(1),complete:true,receiptStepPresent:false,receiptDigest:null},workflowBlob:workflow,allowedLegacyWorkflowBlobs}));checks++;
 await qualifyStationSite(siteB);
 const runs=[run(1),run(2)],readJobs=async i=>i===1?deploy(1):deploy(2,certA.digest);
 const fetchArtifact=async(p,name)=>{
  assert.equal(p.runId,2);assert.equal(name,certA.name);
  return {artifacts:[{name,expired:false,workflow_run:{id:2,head_sha:h,head_branch:'main'}}],bytes:await readFile(join(archiveA,'receipt.json')),root:join(archiveA,'station')};
 };
 const b=await prepareStationPublication({siteRoot:siteB,runs,readJobs,fetchArtifact,legacyProof:async()=>assert.fail('Should not bootstrap'),allowedLegacyWorkflowBlobs});
 assert.equal(b.previous.manifestSHA256,a.current.manifestSHA256);assert(b.addedBytes>0);checks++;
 serve=station(siteB);broken=true;
 await assert.rejects(()=>certifyStationPublication({siteRoot:siteB,baseURL:url,prepared:b,publication:publication(3),archiveRoot:archiveB}));checks++;
 broken=false;const certB=await certifyStationPublication({siteRoot:siteB,baseURL:url,prepared:b,publication:publication(3),archiveRoot:archiveB});
 assert.equal(certB.readback.verifiedPaths,50);checks++;
 assert.equal(certB.receipt.current.files.length,27);assert.equal(certB.receipt.previous.files.length,27);
 assert.equal((await import('../scripts/station-generation.mjs')).generation?true:false,true);
 // A newer actual publication lacking receipt should block; legacy allowlist proof is for run 1 only.
 await assert.rejects(()=>prepareStationPublication({siteRoot:siteB,runs:[...runs,run(3)],readJobs:async i=>i===3?deploy(3):readJobs(i),fetchArtifact,legacyProof:async()=>proof,allowedLegacyWorkflowBlobs}));checks++;
 await assert.rejects(()=>prepareStationPublication({siteRoot:siteB,runs,readJobs,fetchArtifact:async()=>{throw Error('artifact expired');},legacyProof:async()=>proof,allowedLegacyWorkflowBlobs}));checks++;
 const out={checks,bootstrapLegacyTiles:proof.tiles,priorReceiptArchivedFiles:certA.receipt.current.files.length,retainedBytes:b.addedBytes,siteBytes:b.siteBytes,readback:certB.readback,receiptArtifactCurrentFiles:certB.receipt.current.files.length,legacyProof:proof};
 await writeFile(process.argv[3],JSON.stringify(out,null,2)+'\n');console.log(JSON.stringify({...out,legacyProof:undefined}));
}finally{await new Promise(r=>server.close(r));}
