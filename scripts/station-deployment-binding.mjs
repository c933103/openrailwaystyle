// Select the actual immediately preceding Pages publication, NOT the most
// recent successful run. Callers must enumerate the complete relevant run list
// and fetch every run attempt's jobs with pagination; partial API data is fatal.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const hex=/^[a-f0-9]{64}$/;
const oid=/^[a-f0-9]{40}$/;
const marker=/^Station deployment receipt ([a-f0-9]{64})$/;
const upload='Upload verified station deployment receipt';
const recoveryMarker=/^Station recovery capsule ([a-f0-9]{64})$/;
function unique(rows,name){const matches=rows.filter(x=>x.name===name);assert(matches.length<=1,'Duplicate '+name);return matches[0];}
export async function latestPublication(runs,readJobs,{excludeRun,excludeAttempt}={}){
  assert(Array.isArray(runs));
  const publications=[];
  for(const run of runs){
    if(run.head_branch!=='main'||run.event==='pull_request')continue;
    assert(Number.isSafeInteger(run.id)&&run.id>0&&Number.isSafeInteger(run.run_attempt)&&run.run_attempt>0&&oid.test(run.head_sha),'Invalid run identity');
    for(let attempt=run.run_attempt;attempt>0;attempt--){
      if(run.id===excludeRun&&attempt===excludeAttempt)continue;
      const jobs=await readJobs(run.id,attempt);assert(Array.isArray(jobs),'Incomplete jobs');
      const deploy=unique(jobs,'deploy');if(!deploy)continue;
      assert(Array.isArray(deploy.steps),'Incomplete deploy steps');
      const pub=unique(deploy.steps,'Deploy to GitHub Pages');
      if(!pub||pub.conclusion==='skipped'||(!pub.started_at&&!pub.conclusion))continue;
      // Failed/cancelled/in-progress deploy can still have changed the site.
      // A previously successful attempt is not evidence for a later attempt.
      const started=pub.started_at??deploy.started_at;
      assert(typeof started==='string'&&Number.isFinite(Date.parse(started)),'Undated publication');
      const relevant=deploy.steps.filter(s=>marker.test(s.name));
      assert(relevant.length<=1,'Ambiguous receipt marker');
      const digest=relevant[0]?.conclusion==='success'?marker.exec(relevant[0].name)[1]:null;
      const complete=pub.conclusion==='success'&&deploy.conclusion==='success';
      const capsules=deploy.steps.filter(s=>recoveryMarker.test(s.name));assert(capsules.length<=1,'Ambiguous recovery capsule');
      const capsule=capsules[0],capsuleUpload=unique(deploy.steps,'Upload station recovery capsule'),pagesUpload=unique(deploy.steps,'Run actions/upload-pages-artifact@v3'),waitPages=unique(deploy.steps,'Wait for the just-uploaded Pages artifact');
      const ordered=[capsule,capsuleUpload,pagesUpload,waitPages,pub];
      const exactJob=Number.isSafeInteger(deploy.id)&&deploy.id>0&&deploy.run_id===run.id&&deploy.run_attempt===attempt&&deploy.head_sha===run.head_sha&&deploy.head_branch==='main';
      const recoveryBound=exactJob&&ordered.every(s=>s?.conclusion==='success'&&Number.isSafeInteger(s.number)&&Number.isFinite(Date.parse(s.started_at))&&Number.isFinite(Date.parse(s.completed_at)))&&ordered.every((s,i)=>i===0||(s.number>ordered[i-1].number&&Date.parse(s.started_at)>=Date.parse(ordered[i-1].completed_at)));
      const recoveryDigest=recoveryBound?recoveryMarker.exec(capsule.name)[1]:null;
      publications.push({runId:run.id,attempt,head:run.head_sha,jobId:deploy.id??null,jobIdentityMatches:exactJob,started,
        complete,deploySucceeded:pub.conclusion==='success',recoveryBound,recoveryDigest,recoveryStepPresent:Boolean(capsule||capsuleUpload),recoveryStarted:recoveryBound?capsuleUpload.started_at:null,recoveryCompleted:recoveryBound?capsuleUpload.completed_at:null,receiptDigest:complete&&unique(deploy.steps,upload)?.conclusion==='success'?digest:null,
        receiptStepPresent:relevant.length>0||Boolean(unique(deploy.steps,upload))});
      break;
    }
  }
  publications.sort((a,b)=>Date.parse(b.started)-Date.parse(a.started));
  assert(!publications[1]||Date.parse(publications[0].started)!==Date.parse(publications[1].started),'Ambiguous publication ordering');
  return publications[0]??null;
}
export function verifiedReceiptName(p){
  assert(p?.complete&&hex.test(p.receiptDigest??''),'Latest publication has no verified station receipt');
  return `station-receipt-${p.runId}-${p.attempt}-${p.receiptDigest}`;
}
export function bindReceipt(publication,artifacts,receiptBytes){
  const name=verifiedReceiptName(publication);
  assert(Array.isArray(artifacts));
  const matches=artifacts.filter(a=>a.name===name);
  assert.equal(matches.length,1,'Missing or ambiguous exact receipt artifact');
  const a=matches[0];
  assert(a.expired===false&&a.workflow_run?.id===publication.runId&&a.workflow_run?.head_sha===publication.head,'Artifact run/head mismatch or expired');
  assert(a.workflow_run?.head_branch==='main','Not a main artifact');
  assert(receiptBytes.length<=16*1024*1024&&sha(receiptBytes)===publication.receiptDigest,'Receipt digest mismatch');
  const r=JSON.parse(receiptBytes);
  assert.equal(r.schema,1);assert.deepEqual(r.publication,{runId:publication.runId,attempt:publication.attempt,head:publication.head});
  assert(hex.test(r.current?.manifestSHA256??'')&&Array.isArray(r.current?.files));
  assert.equal(r.readback?.current,r.current.manifestSHA256);
  assert.equal(r.readback?.previous,r.previous?.manifestSHA256??null);
  const union=new Set([...r.current.files,...(r.previous?.files??[])].map(e=>e.path));
  assert.equal(r.readback?.verifiedPaths,union.size+1+(r.current.disabled?1:0));
  if(r.current.disabled)assert.equal(r.readback.fallbackIndexVerified,true);
  assert.equal(r.readback.exactFile+r.readback.decodedTransport,union.size);
  return r;
}
// Bootstrap is deliberately separate. A caller must establish the latest
// exact publication's known pre-feature workflow from trusted source, and
// live-read its legacy generation, rather than inferring from absent marker.
// A failed/unknown post-feature publication can never bootstrap.
export function requireLegacyBootstrap(publication,proof,allowedLegacyWorkflowBlobs){
  assert(publication?.complete&&!publication.receiptStepPresent&&!publication.receiptDigest,'Not a proven legacy publication');
  assert(proof?.kind==='verified-pre-feature-workflow-and-live-legacy-readback');
  assert.deepEqual(proof.publication,{runId:publication.runId,attempt:publication.attempt,head:publication.head});
  assert(oid.test(proof.workflowBlob??'')&&allowedLegacyWorkflowBlobs instanceof Set&&allowedLegacyWorkflowBlobs.has(proof.workflowBlob),'Unqualified legacy workflow');
  assert(hex.test(proof.manifestSHA256??'')&&hex.test(proof.indexSHA256??'')&&proof.allMembersVerified===true);
  return true;
}
