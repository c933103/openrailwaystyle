// Portable orchestration. Trusted CI adapter must supply actual publication
// metadata and an independently retrieved, exact run-bound receipt archive.
// This module never publishes or requests write permissions itself.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,copyFile,lstat} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {createHash} from 'node:crypto';
import {generation,retain,verifyMissingStationIndex} from './station-generation.mjs';
import {stageIdentity} from './station-stage.mjs';
import {verifyServed} from './station-readback.mjs';
import {bindReceipt,latestPublication,requireLegacyBootstrap,verifiedReceiptName} from './station-deployment-binding.mjs';
import {recoverStationPublication} from './station-recovery.mjs';
import {measureSite,siteSizeVerdict,LIMIT_BYTES} from './check-site-size.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const station='data/station-points';
// Run once in the build job before packaging/browser tests. An already
// qualified source tree is verified, not requalified with mutable aliases.
export async function qualifyStationSite(siteRoot){
 const root=join(siteRoot,station);
 const bytes=await readFile(join(root,'manifest.json')),m=JSON.parse(bytes);
 const current=Object.hasOwn(m,'memberIdentity')?await generation(root,bytes):(await stageIdentity(root)).receipt;
 await verifyMissingStationIndex(root,current);
 const size=await measureSite(siteRoot);
 assert(siteSizeVerdict(size.total)!=='fail','Qualified station site exceeds budget');
 return current;
}
// Run before upload-pages-artifact, after all other site modifications.
// Publication enumeration must be complete; adapter may not fall back to an
// older receipt or interpret an API/download error as a legacy publication.
export async function prepareStationPublication({siteRoot,runs,readJobs,excludeRun,excludeAttempt,fetchArtifact,fetchRecovery,verifyPublication,legacyProof,allowedLegacyWorkflowBlobs,recoveryBaseURL,recoveryFetcher,limitBytes=LIMIT_BYTES}){
 const root=join(siteRoot,station),currentBytes=await readFile(join(root,'manifest.json'));
 const current=await generation(root,currentBytes);
 await verifyMissingStationIndex(root,current);
 const publication=await latestPublication(runs,readJobs,{excludeRun,excludeAttempt});
 assert(publication,'No actual previous publication found; bootstrap must be explicitly reviewed');
 if(verifyPublication)await verifyPublication(publication);
 if(publication.receiptDigest){
  const name=verifiedReceiptName(publication);
  const {artifacts,bytes,root:priorRoot}=await fetchArtifact(publication,name);
  const verified=bindReceipt(publication,artifacts,bytes);
  const manifest=await readFile(join(priorRoot,'manifest.json'));
  // The previous archive contains only the previous CURRENT generation. The
  // predecessor's predecessor is intentionally not retained indefinitely.
  const retained=await retain({siteRoot,previousRoot:priorRoot,previousManifest:manifest,previousReceipt:verified.current,expectedPreviousManifestSHA256:verified.current.manifestSHA256,limitBytes});
  assert.deepEqual(retained.current,current);
  return {current,previous:retained.previous,previousPublication:publication,addedBytes:retained.addedBytes,siteBytes:retained.after};
 }
 if(publication.recoveryDigest){
  assert(fetchRecovery&&recoveryBaseURL,'Recovery adapter required; cannot fall back to legacy');
  const {artifacts,bytes,root:priorRoot}=await fetchRecovery(publication);
  const recovered=await recoverStationPublication({publication,artifacts,bytes,root:priorRoot,baseURL:recoveryBaseURL,fetcher:recoveryFetcher,attempts:1});
  const manifest=await readFile(join(priorRoot,'manifest.json'));
  const retained=await retain({siteRoot,previousRoot:priorRoot,previousManifest:manifest,previousReceipt:recovered.current,expectedPreviousManifestSHA256:recovered.current.manifestSHA256,limitBytes});
  assert.deepEqual(retained.current,current);
  return {current,previous:retained.previous,previousPublication:publication,recovered,addedBytes:retained.addedBytes,siteBytes:retained.after};
 }
 assert(!publication.recoveryStepPresent,'Latest publication has incomplete or unbound recovery metadata; do not bootstrap');
 const proof=await legacyProof(publication);
 requireLegacyBootstrap(publication,proof,allowedLegacyWorkflowBlobs);
 const size=await measureSite(siteRoot);assert(size.total<=limitBytes&&siteSizeVerdict(size.total)!=='fail');
 return {current,previous:null,previousPublication:publication,legacy:proof,addedBytes:0,siteBytes:size.total};
}
// Run after deployed readbacks, before artifact receipt upload. The caller
// must retain the digest in successful step metadata and upload the exact
// named artifact only after all relevant post-deployment checks pass.
export async function certifyStationPublication({siteRoot,baseURL,prepared,publication,archiveRoot,fetcher=fetch,attempts=1}){
 const root=join(siteRoot,station),manifest=await readFile(join(root,'manifest.json'));
 const current=await generation(root,manifest);
 await verifyMissingStationIndex(root,current);
 assert.deepEqual(current,prepared.current,'Staged snapshot changed after preparation');
 const readback=await verifyServed(baseURL,{current,previous:prepared.previous,fetcher,attempts});
 const receipt={schema:1,publication,current,previous:prepared.previous,readback};
 const bytes=Buffer.from(JSON.stringify(receipt)+'\n'),digest=sha(bytes);
 assert(bytes.length<=256*1024);
 // Archive only exact current members, index and manifest; no secrets or
 // unrelated Pages data, no mutable source paths, no third generation.
 await mkdir(archiveRoot);const stationRoot=join(archiveRoot,'station');await mkdir(stationRoot);
 await writeFile(join(stationRoot,'manifest.json'),manifest,{flag:'wx'});
 for(const e of current.files){
  const source=join(root,e.path),target=join(stationRoot,e.path);
  await mkdir(dirname(target),{recursive:true});await copyFile(source,target);
 }
 assert.deepEqual(await generation(stationRoot,manifest),current,'Receipt archive differs from staged bytes');
 await writeFile(join(archiveRoot,'receipt.json'),bytes,{flag:'wx'});
 return {digest,name:verifiedReceiptName({...publication,complete:true,receiptDigest:digest}),readback,receipt};
}
