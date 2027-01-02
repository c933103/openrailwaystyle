// A pre-publication capsule and independent live readback recover station
// continuity when a Pages deploy succeeded but later verification/upload failed.
// It is not a successful deployment receipt or proof of other site features.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,copyFile,lstat} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {generation,verifyMissingStationIndex} from './station-generation.mjs';
import {verifyServed} from './station-readback.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const hex=/^[a-f0-9]{64}$/;
const member=/^(?:indexes\/[a-f0-9]{64}\.json|anchors\/[a-f0-9]{64}\.json\.gz|members\/[a-f0-9]{64}\/3\/[0-7]\/[0-7](?:\.coarse|\.detail)?\.bundle\.gz|tiles\/[0-9a-f]{64}\/(?:digests\/[0-7]\/[0-7]\.json|[3-7]\/(?:0|[1-9]\d{0,2})\/(?:0|[1-9]\d{0,2})\.pbf\.gz))$/;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const identity=p=>({runId:p.runId,attempt:p.attempt,head:p.head});
function members(current,previous){
 const union=new Map();
 for(const r of [current,previous].filter(Boolean)){
  assert(r.schema===1&&hex.test(r.manifestSHA256)&&hex.test(r.indexSHA256)&&Array.isArray(r.files)&&r.files.length<=22082);
  const anchors=r.files.filter(e=>typeof e.path==='string'&&e.path.startsWith('anchors/'));
  assert(anchors.length<=1&&r.files.length-anchors.length<=22081);
  const own=new Set();
  for(const e of r.files){
   assert(!own.has(e.path),'Duplicate member in generation');own.add(e.path);
   assert(member.test(e.path)&&hex.test(e.sha256)&&positive(e.bytes)&&e.bytes<=20*1024*1024);
   if(e.decodedSHA256)assert(hex.test(e.decodedSHA256));
   const old=union.get(e.path);if(old)assert.deepEqual(old,e);else union.set(e.path,e);
  }
 }
 return union;
}
async function checkedPath(root,path){
 let p=root;const base=await lstat(root);assert(base.isDirectory()&&!base.isSymbolicLink());
 for(const part of path.split('/').slice(0,-1)){p=join(p,part);const s=await lstat(p);assert(s.isDirectory()&&!s.isSymbolicLink());}
 p=join(root,path);const s=await lstat(p);assert(s.isFile()&&!s.isSymbolicLink());
 return p;
}
export function recoveryName(p,digest){
 assert(positive(p.runId)&&positive(p.attempt)&&/^[a-f0-9]{40}$/.test(p.head)&&hex.test(digest));
 return `station-recovery-${p.runId}-${p.attempt}-${digest}`;
}
export async function stageRecoveryCapsule({siteRoot,prepared,publication,archiveRoot}){
 const src=join(siteRoot,'data/station-points'),manifest=await readFile(join(src,'manifest.json'));
 const current=await generation(src,manifest);await verifyMissingStationIndex(src,current);assert.deepEqual(current,prepared.current);
 const previous=prepared.previous??null,union=members(current,previous);
 // Validate the entire retained union in the exact staged tree. Store current
 // only: previous member bytes are independently checked on live readback.
 for(const e of union.values()){
  const b=await readFile(await checkedPath(src,e.path));
  assert.equal(b.length,e.bytes);assert.equal(sha(b),e.sha256);
 }
 const capsule={schema:1,kind:'station-prepublication-recovery',publication:identity(publication),current,previous};
 const data=Buffer.from(JSON.stringify(capsule)+'\n'),digest=sha(data);assert(data.length<=16*1024*1024);
 await mkdir(archiveRoot);const dest=join(archiveRoot,'station');await mkdir(dest);
 await writeFile(join(dest,'manifest.json'),manifest,{flag:'wx'});
 for(const e of current.files){const target=join(dest,e.path);await mkdir(dirname(target),{recursive:true});await copyFile(await checkedPath(src,e.path),target);}
 assert.deepEqual(await generation(dest,manifest),current);
 await writeFile(join(archiveRoot,'capsule.json'),data,{flag:'wx'});
 return {digest,name:recoveryName(publication,digest),capsule};
}
// Shared byte/readback verifier. This checks station data only and does not
// assert a production Pages deployment. Its caller must establish metadata.
export async function verifyRecoveryCapsuleBytes({publication,digest,bytes,root,baseURL,fetcher=fetch,attempts=1}){
 assert(hex.test(digest??'')&&bytes.length<=16*1024*1024&&sha(bytes)===digest,'Recovery capsule digest mismatch');
 const c=JSON.parse(bytes);
 assert(c.schema===1&&c.kind==='station-prepublication-recovery');assert.deepEqual(c.publication,identity(publication));
 members(c.current,c.previous);
 const manifest=await readFile(join(root,'manifest.json'));assert.deepEqual(await generation(root,manifest),c.current,'Recovery archive differs from staged manifest/members');
 const readback=await verifyServed(baseURL,{current:c.current,previous:c.previous,fetcher,attempts});
 return {current:c.current,previous:c.previous,readback};
}
// Shared exact attempt/name/metadata binding. A PR fixture can pass its actual
// PR branch; production below always requires main and a successful deploy.
export function bindRecoveryArtifact({publication,digest,artifacts,expectedBranch,createdNotBefore,createdNotAfter,expectedArtifactId,expectedZipDigest}){
 const name=recoveryName(publication,digest),matches=artifacts.filter(a=>a.name===name);
 assert.equal(matches.length,1,'Missing/ambiguous prepublication capsule');
 const a=matches[0];
 assert(typeof expectedBranch==='string'&&expectedBranch.length>0&&a.expired===false&&a.workflow_run?.id===publication.runId&&a.workflow_run?.head_sha===publication.head&&a.workflow_run?.head_branch===expectedBranch,'Recovery artifact run/head mismatch or expired');
 assert(positive(a.id)&&positive(a.size_in_bytes)&&a.size_in_bytes<=900*1024*1024,'Missing artifact identity');
 assert(Date.parse(a.created_at)>=Date.parse(createdNotBefore)&&Date.parse(a.created_at)<=Date.parse(createdNotAfter),'Capsule uploaded outside bound job window');
 if(expectedArtifactId!==undefined)assert.equal(a.id,expectedArtifactId,'Wrong just-uploaded artifact ID');
 if(expectedZipDigest!==undefined){
  const normalize=x=>typeof x==='string'?x.replace(/^sha256:/,''):'';
  const expected=normalize(expectedZipDigest),observed=normalize(a.digest);
  assert(hex.test(expected)&&observed===expected,'Wrong archive digest from artifact service');
 }
 return a;
}
export async function recoverStationPublication({publication,artifacts,bytes,root,baseURL,fetcher=fetch,attempts=1}){
 // No recovery from a failed/cancelled/ambiguous deploy, missing staging
 // marker, or any older successful run. Job may have failed AFTER deploy.
 assert(publication.deploySucceeded===true&&publication.recoveryDigest&&publication.recoveryBound===true,'No exact completed Pages publication with a bound recovery capsule');
 const a=bindRecoveryArtifact({publication,digest:publication.recoveryDigest,artifacts,expectedBranch:'main',createdNotBefore:publication.recoveryStarted,createdNotAfter:publication.recoveryCompleted});
 const checked=await verifyRecoveryCapsuleBytes({publication,digest:publication.recoveryDigest,bytes,root,baseURL,fetcher,attempts});
 return {kind:'recovered-station-publication-only',publication:identity(publication),artifactId:a.id,capsuleSHA256:publication.recoveryDigest,...checked};
}
