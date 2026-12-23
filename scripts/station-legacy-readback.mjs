// One-time reviewed migration only: verify the presently served legacy
// generation from a specific allowlisted pre-feature workflow publication.
// This establishes observed legacy bytes, not a claim that old open browsers
// are pinned. They have no immutable member identities and must reload once.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {validWorldStationSnapshot} from '../styles/station-world.mjs';
import {isMissingStationSnapshot} from './station-generation.mjs';
import {validateATB1} from './station-stage.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const MiB=1024**2;
async function read(root,path,limit,fetcher){
 const response=await fetcher(new URL(path,root),{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000),headers:{'accept-encoding':'identity','cache-control':'no-cache'}});
 assert(response.status===200&&!response.redirected,'Legacy input HTTP failure '+path);
 const reader=response.body.getReader(),chunks=[];let n=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;assert(n<=limit,'Legacy input too large '+path);chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>{});}
 return Buffer.concat(chunks,n);
}
export async function verifyLegacyStation({root,publication,workflowBlob,allowedLegacyWorkflowBlobs,fetcher=fetch}){
 assert(publication?.complete&&!publication.receiptStepPresent&&!publication.receiptDigest,'Not proved pre-feature');
 assert(allowedLegacyWorkflowBlobs.has(workflowBlob),'Previous exact workflow not reviewed as pre-feature');
 const manifest=await read(root,'manifest.json',65536,fetcher),index=await read(root,'index.json',65536,fetcher);
 const m=JSON.parse(manifest),i=JSON.parse(index);
 assert(!Object.hasOwn(m,'memberIdentity'),'Live site already uses immutable station identities; never bootstrap');
 const disabled=isMissingStationSnapshot(m,i);
 assert(disabled||validWorldStationSnapshot(m,i),'Invalid legacy station snapshot');
 let tiles=0;const members={};
 for(const k of disabled?[]:i.bundles){
  const bytes=await read(root,'3/'+k+'.bundle.gz',128*MiB,fetcher);
  const decoded=bytes[0]===31&&bytes[1]===139?gunzipSync(bytes,{maxOutputLength:128*MiB}):bytes;
  tiles+=validateATB1(decoded,k);members[k]=sha(decoded);
 }
 if(!disabled)assert.equal(tiles,m.tiles);
 // Reject inconsistent metadata if a mutable branch switched during readback.
 assert.deepEqual(await read(root,'manifest.json',65536,fetcher),manifest);
 assert.deepEqual(await read(root,'index.json',65536,fetcher),index);
 return {kind:'verified-pre-feature-workflow-and-live-legacy-readback',publication:{runId:publication.runId,attempt:publication.attempt,head:publication.head},workflowBlob,
  manifestSHA256:sha(manifest),indexSHA256:sha(index),allMembersVerified:true,tiles,members,...(disabled?{disabled:true}:{})};
}
