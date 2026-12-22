// Run with two existing qualified historical station roots, not public servers.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,link,rm,mkdtemp} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {generation} from '../scripts/station-generation.mjs';
import {prepareStationPublication,certifyStationPublication} from '../scripts/station-deployment.mjs';
import {stageRecoveryCapsule} from '../scripts/station-recovery.mjs';
const [srcA,srcB,out]=process.argv.slice(2);assert(srcA&&srcB&&out);
const root=await mkdtemp(join(tmpdir(),'atlas-real-station-recovery-')),station=site=>join(site,'data/station-points');
const A=join(root,'A'),B=join(root,'B'),C=join(root,'C'),receiptA=join(root,'receiptA'),capsuleB=join(root,'capsuleB');
const h='e1bde347f301821bf7a312c6970295aa8dd58c74',pub=id=>({runId:id,attempt:1,head:h}),run=id=>({id,run_attempt:1,head_branch:'main',event:'push',head_sha:h});
async function stage(src,site){
 const dest=station(site),manifest=await readFile(join(src,'manifest.json')),g=await generation(src,manifest);
 await mkdir(dest,{recursive:true});await writeFile(join(dest,'manifest.json'),manifest);
 for(const e of g.files){const f=join(dest,e.path);await mkdir(dirname(f),{recursive:true});await link(join(src,e.path),f);}
 assert.deepEqual(await generation(dest,manifest),g);return g;
}
let serve=station(A),encoded=false,missing=null,requests=0,wireBytes=0;
const server=createServer(async(req,res)=>{
 const path=req.url.slice(1);requests++;
 if(path===missing){res.writeHead(404).end();return;}
 try{const b=await readFile(join(serve,path));wireBytes+=b.length;
  if(encoded&&path.endsWith('.gz'))res.setHeader('Content-Encoding','gzip');
  res.end(b);
 }catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url=new URL('http://127.0.0.1:'+server.address().port+'/');
try{
 const a=await stage(srcA,A),b=await stage(srcB,B),c=await stage(srcA,C);
 const certA=await certifyStationPublication({siteRoot:A,baseURL:url,prepared:{current:a,previous:null},publication:pub(1),archiveRoot:receiptA});
 const firstJobs=[{name:'deploy',conclusion:'success',steps:[{name:'Deploy to GitHub Pages',started_at:'2026-12-21T00:00:00Z',conclusion:'success'},{name:'Station deployment receipt '+certA.digest,conclusion:'success'},{name:'Upload verified station deployment receipt',conclusion:'success'}]}];
 const preparedB=await prepareStationPublication({siteRoot:B,runs:[run(1)],readJobs:async()=>firstJobs,fetchArtifact:async()=>({artifacts:[{name:certA.name,expired:false,workflow_run:{id:1,head_sha:h,head_branch:'main'}}],bytes:await readFile(join(receiptA,'receipt.json')),root:join(receiptA,'station')})});
 const capsule=await stageRecoveryCapsule({siteRoot:B,prepared:preparedB,publication:pub(2),archiveRoot:capsuleB});
 serve=station(B);encoded=true;
 const iso=i=>new Date(Date.UTC(2026,11,22,0,i)).toISOString();
 const names=['Station recovery capsule '+capsule.digest,'Upload station recovery capsule','Run actions/upload-pages-artifact@v3','Wait for the just-uploaded Pages artifact','Deploy to GitHub Pages','Verify published Atlas in Firefox without WebGL'];
 const latestJobs=[{name:'deploy',id:1234,run_id:2,run_attempt:1,head_sha:h,head_branch:'main',conclusion:'failure',steps:names.map((name,i)=>({name,number:10+i,started_at:iso(i*2),completed_at:iso(i*2+1),conclusion:i===5?'failure':'success'}))}];
 const artifact={id:123,name:capsule.name,size_in_bytes:30997399,created_at:iso(2),expired:false,workflow_run:{id:2,head_sha:h,head_branch:'main'}};
 const params={siteRoot:C,runs:[run(1),run(2)],readJobs:async id=>id===2?latestJobs:firstJobs,fetchRecovery:async()=>({artifacts:[artifact],bytes:await readFile(join(capsuleB,'capsule.json')),root:join(capsuleB,'station')}),recoveryBaseURL:url,legacyProof:async()=>assert.fail('old code wrongly falls to legacy')};
 const oldOnly=a.files.find(e=>!b.files.some(x=>x.path===e.path));assert(oldOnly);missing=oldOnly.path;
 let rejected;try{await prepareStationPublication(params);}catch(e){rejected=String(e);}
 assert.match(rejected,/Unverified response 404/);missing=null;requests=0;wireBytes=0;
 const recovered=await prepareStationPublication(params);assert.deepEqual(recovered.current,c);assert.deepEqual(recovered.previous,b);
 assert.equal(recovered.recovered.readback.previous,a.manifestSHA256);
 const result={mode:'local HTTP with actual historical station packages; synthetic GitHub metadata',a:a.manifestSHA256,b:b.manifestSHA256,retainedABytes:preparedB.addedBytes,recoveryCapsuleBytes:b.files.reduce((n,e)=>n+e.bytes,0),priorJobConclusion:'failure',deployStep:'success',rejectedMissingOldMember:rejected,recoveryReadback:recovered.recovered.readback,requests,wireBytes,restoredBBytes:recovered.addedBytes,stagedBytes:recovered.siteBytes};
 await writeFile(out,JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
}finally{await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true});}
