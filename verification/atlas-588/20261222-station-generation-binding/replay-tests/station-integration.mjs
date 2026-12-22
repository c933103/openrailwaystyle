import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,mkdir,cp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {gunzipSync} from 'node:zlib';
import {stageIdentity,validateATB1} from '../scripts/station-stage.mjs';
import {generation,retain} from '../scripts/station-generation.mjs';
import {verifyServed} from '../scripts/station-readback.mjs';
import {latestPublication,verifiedReceiptName,bindReceipt,requireLegacyBootstrap} from '../scripts/station-deployment-binding.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const root=process.argv[2],MiB=1024**2;
const A=join(root,'A','data/station-points'),B=join(root,'B','data/station-points');
const h='a'.repeat(40),workflow='b'.repeat(40),digest='c'.repeat(64);
const results={controls:[],actual:{}};
const control=async(name,fn)=>{await fn();results.controls.push(name);console.log('PASS',name);};
const run=(id,run_attempt=1)=>({id,run_attempt,head_branch:'main',head_sha:h,event:'push'});
const deploy=(t,conclusion='success',receipt=digest)=>[{name:'deploy',conclusion,started_at:t,steps:[
  {name:'Deploy to GitHub Pages',started_at:t,conclusion},...(receipt?[{name:'Station deployment receipt '+receipt,conclusion:'success'},{name:'Upload verified station deployment receipt',conclusion:'success'}]:[])
]}];
const old='2026-12-21T08:00:00Z',newer='2026-12-22T08:00:00Z';
await control('latest actual successful publication selected, not run order',async()=>{
 const p=await latestPublication([run(2),run(1)],async i=>deploy(i===1?newer:old));assert.equal(p.runId,1);
});
await control('latest failed publication blocks fallback to older receipt',async()=>{
 const p=await latestPublication([run(1),run(2)],async i=>deploy(i===1?old:newer,i===1?'success':'failure',i===1?digest:null));assert.equal(p.runId,2);assert.throws(()=>verifiedReceiptName(p));
});
await control('latest successful deploy without station receipt does not qualify',async()=>{
 const p=await latestPublication([run(1),run(2)],async i=>deploy(i===1?old:newer,'success',i===1?digest:null));assert.equal(p.runId,2);assert.throws(()=>verifiedReceiptName(p));
});
await control('rerun with failed deploy masks prior good attempt',async()=>{
 const p=await latestPublication([run(3,2)],async(_,a)=>deploy(a===1?old:newer,a===1?'success':'failure',a===1?digest:null));assert.equal(p.attempt,2);assert.equal(p.complete,false);
});
await control('skipped rerun does not erase earlier actual publication',async()=>{
 const p=await latestPublication([run(3,2)],async(_,a)=>a===2?[{name:'deploy',steps:[{name:'Deploy to GitHub Pages',conclusion:'skipped'}]}]:deploy(old));assert.equal(p.attempt,1);
});
await control('selected publication cannot bootstrap from missing receipt alone',async()=>{
 const p=await latestPublication([run(3)],async()=>deploy(old,'success',null));assert.throws(()=>requireLegacyBootstrap(p,{},new Set([workflow])));
 const proof={kind:'verified-pre-feature-workflow-and-live-legacy-readback',publication:{runId:3,attempt:1,head:h},workflowBlob:workflow,manifestSHA256:digest,indexSHA256:digest,allMembersVerified:true};
 assert.throws(()=>requireLegacyBootstrap(p,proof,new Set()));assert(requireLegacyBootstrap(p,proof,new Set([workflow])));
});
await control('receipt artifact upload step must succeed',async()=>{
 const jobs=deploy(newer);jobs[0].steps[2].conclusion='failure';const p=await latestPublication([run(1)],async()=>jobs);assert.throws(()=>verifiedReceiptName(p));
});
await control('ambiguous publication times fail closed',async()=>{await assert.rejects(()=>latestPublication([run(1),run(2)],async()=>deploy(old)));});
await control('partial or inaccessible job list fails closed',async()=>{await assert.rejects(()=>latestPublication([run(1)],async()=>null));});
const a=await stageIdentity(A),b=await stageIdentity(B);
results.actual.staging={A:a.tiles,B:b.tiles,Abytes:a.encoded,Bbytes:b.encoded};
console.log('STAGED',results.actual.staging);
const manifestA=await readFile(join(A,'manifest.json')),manifestB=await readFile(join(B,'manifest.json'));
const beforeB=await readFile(join(B,'index.json'));
const retained=await retain({siteRoot:join(root,'B'),previousRoot:A,previousManifest:manifestA,previousReceipt:a.receipt,expectedPreviousManifestSHA256:a.receipt.manifestSHA256,limitBytes:900*MiB});
results.actual.retention={addedFiles:retained.addedFiles,addedBytes:retained.addedBytes,before:retained.before,after:retained.after};
assert.deepEqual(await readFile(join(B,'manifest.json')),manifestB);assert.deepEqual(await readFile(join(B,'index.json')),beforeB);
let mode='raw',requests=0;
const server=createServer(async(req,res)=>{
 try {
  requests++;
  const path=req.url.slice(1);
  if(mode==='redirect'&&path==='manifest.json'){res.writeHead(302,{location:'/other.json'}).end();return;}
  let bytes=await readFile(join(B,path));
  if(mode==='corrupt'&&path.startsWith('indexes/'))bytes=Buffer.from('{}');
  if(mode==='missing'&&path.startsWith('members/')){res.writeHead(404).end();return;}
  if(mode==='decoded'&&path.endsWith('.gz')){res.setHeader('Content-Encoding','gzip');}
  res.end(bytes);
 }catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=new URL('http://127.0.0.1:'+server.address().port+'/');
try{
 const readback=await verifyServed(url,{current:b.receipt,previous:a.receipt});results.actual.rawReadback=readback;
 mode='decoded';results.actual.decodedReadback=await verifyServed(url,{current:b.receipt,previous:a.receipt});
 const receipt={schema:1,publication:{runId:3,attempt:1,head:h},current:b.receipt,previous:a.receipt,readback};
 const bytes=Buffer.from(JSON.stringify(receipt)),d=sha(bytes);
 const p=await latestPublication([run(3)],async()=>deploy(newer,'success',d));
 const art={name:verifiedReceiptName(p),expired:false,workflow_run:{id:3,head_sha:h,head_branch:'main'}};
 await control('exact latest receipt bound to run, attempt, head, digest and union of paths',async()=>assert.deepEqual(bindReceipt(p,[art],bytes),receipt));
 await control('expired or wrong-head artifact rejected',async()=>{
  assert.throws(()=>bindReceipt(p,[{...art,expired:true}],bytes));assert.throws(()=>bindReceipt(p,[{...art,workflow_run:{...art.workflow_run,head_sha:'d'.repeat(40)}}],bytes));
 });
 await control('wrong attempt, missing, duplicate or altered artifact rejected',async()=>{
  assert.throws(()=>bindReceipt({...p,attempt:2},[art],bytes));assert.throws(()=>bindReceipt(p,[],bytes));assert.throws(()=>bindReceipt(p,[art,art],bytes));assert.throws(()=>bindReceipt(p,[art],Buffer.from('{}')));
 });
 for(const bad of ['redirect','corrupt','missing']){
  mode=bad;await control('post-deploy '+bad+' prevents receipt',async()=>await assert.rejects(()=>verifyServed(url,{current:b.receipt,previous:a.receipt})));
 }
 mode='raw';const first=await verifyServed(url,{current:b.receipt});assert.equal(first.previous,null);
 results.actual.firstReadback=first;results.actual.requests=requests;
}finally{await new Promise(r=>server.close(r));}
await control('wrong prior manifest cannot be retained',async()=>await assert.rejects(()=>retain({siteRoot:join(root,'B'),previousRoot:A,previousManifest:manifestA,previousReceipt:a.receipt,expectedPreviousManifestSHA256:digest,limitBytes:900*MiB})));
await control('wrong prior receipt cannot be retained',async()=>await assert.rejects(()=>retain({siteRoot:join(root,'B'),previousRoot:A,previousManifest:manifestA,previousReceipt:b.receipt,expectedPreviousManifestSHA256:a.receipt.manifestSHA256,limitBytes:900*MiB})));
const mk=(tiles,body)=>{const j=Buffer.from(JSON.stringify({tiles}));const pre=Buffer.alloc(8);pre.write('ATB1');pre.writeUInt32LE(j.length,4);return Buffer.concat([pre,j,body]);};
await control('valid exact shared byte ranges allowed',async()=>assert.equal(validateATB1(mk([[3,0,0,0,1],[4,0,0,0,1]],Buffer.from([0])),'0/0'),2));
for(const [name,rows,body] of [
 ['wrong parent',[[3,1,0,0,1]],[0]],['negative offset',[[3,0,0,-1,1]],[0]],['duplicate',[[3,0,0,0,1],[3,0,0,0,1]],[0]],['overlap',[[3,0,0,0,2],[4,0,0,1,2]],[0,0,0]],['unused bytes',[[3,0,0,0,1]],[0,0]]]){
 await control('ATB1 '+name+' rejected',async()=>assert.throws(()=>validateATB1(mk(rows,Buffer.from(body)),'0/0')));
}
await writeFile(process.argv[3],JSON.stringify(results,null,2)+'\n');
console.log(JSON.stringify(results.actual),results.controls.length,'controls');
