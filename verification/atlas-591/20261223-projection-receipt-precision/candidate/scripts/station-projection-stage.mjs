// Evidence-only staging adaptor using the #662 generation and retention
// identity contract. Projection root is separate from canonical data. Do not
// wire the workflow until a combined publication receipt is qualified.
import assert from 'node:assert/strict';
import {lstat,readFile,mkdir,writeFile,copyFile} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {stageIdentity} from '../../pr662/scripts/station-stage.mjs';
import {generation} from '../../pr662/scripts/station-generation.mjs';
import {measureSite,siteSizeVerdict,LIMIT_BYTES} from '../../pr662/scripts/check-site-size.mjs';
import {stationVisualDescriptor} from '../styles/station-visual-anchor.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const key=/^[a-f0-9]{64}$/;
const safePath=/^(?:manifests\/[a-f0-9]{64}\.json|indexes\/[a-f0-9]{64}\.json|members\/[a-f0-9]{64}\/3\/[0-7]\/[0-7]\.bundle\.gz)$/;
async function checked(root,rel){
 assert(safePath.test(rel),'Unexpected projection member path');
 let p=root;const st=await lstat(p);assert(st.isDirectory()&&!st.isSymbolicLink(),'Invalid projection root');
 for(const dir of rel.split('/').slice(0,-1)){p=join(p,dir);const s=await lstat(p);assert(s.isDirectory()&&!s.isSymbolicLink(),'Invalid projection path');}
 p=join(root,rel);const s=await lstat(p);assert(s.isFile()&&!s.isSymbolicLink()&&s.size<=20*1024*1024,'Invalid projection member');
 const bytes=await readFile(p);assert.equal(bytes.byteLength,s.size);
 return {bytes,receipt:{path:rel,bytes:s.size,sha256:sha(bytes)}};
}
export async function projectionGeneration(root,manifestSHA256){
 assert(key.test(manifestSHA256));
 const manifestPath='manifests/'+manifestSHA256+'.json',file=await checked(root,manifestPath),m=JSON.parse(file.bytes);
 assert.equal(file.receipt.sha256,manifestSHA256,'Projection manifest digest mismatch');
 const d=stationVisualDescriptor(m);assert(d&&m.projectionCopies===1,'Invalid projection descriptor');
 const identity=await generation(root,file.bytes);assert.equal(identity.manifestSHA256,manifestSHA256);
 const files=[file.receipt,...identity.files].sort((x,y)=>x.path.localeCompare(y.path));
 return {schema:1,manifestSHA256,anchorSHA256:d.sha256,stationSha256:d.stationSha256,assembly:d.assembly,files};
}
async function missingPlan(root,source,receipt){
 const checkedReceipt=await projectionGeneration(source,receipt.manifestSHA256);
 assert.deepEqual(checkedReceipt,receipt,'Projection receipt does not bind archived bytes');
 const missing=[];
 for(const e of receipt.files){
  try{const actual=await checked(root,e.path);assert.equal(actual.receipt.sha256,e.sha256,'Existing immutable projection member differs');assert.equal(actual.receipt.bytes,e.bytes);}
  catch(err){if(err.code==='ENOENT')missing.push(e);else throw err;}
 }
 return missing;
}
async function writeMembers(root,source,missing){
 for(const e of missing){
  let dir=root;
  for(const part of e.path.split('/').slice(0,-1)){
   dir=join(dir,part);try{await mkdir(dir);}catch(err){if(err.code!=='EEXIST')throw err;}
   const st=await lstat(dir);assert(st.isDirectory()&&!st.isSymbolicLink(),'Invalid projection member directory');
  }
  const from=await checked(source,e.path);assert.equal(from.receipt.sha256,e.sha256);
  await copyFile(join(source,e.path),join(root,e.path),constants.COPYFILE_EXCL);
  assert.equal((await checked(root,e.path)).receipt.sha256,e.sha256);
 }
}
// source is an isolated unpublished projection-only legacy-format builder output.
// stageIdentity writes aliases there; the public projection root receives only
// immutable members and each content-addressed manifest (not mutable copies).
export async function prepareProjectionGeneration(source){
 const before=JSON.parse(await readFile(join(source,'manifest.json')));
 assert(before.projectionCopies===1&&stationVisualDescriptor(before),'Not a projected archive');
 await stageIdentity(source);
 const manifest=await readFile(join(source,'manifest.json')),path='manifests/'+sha(manifest)+'.json';
 await mkdir(join(source,'manifests'),{recursive:true});
 await writeFile(join(source,path),manifest,{flag:'wx'});
 return projectionGeneration(source,sha(manifest));
}
// expectedPreviousManifestSHA256 must be supplied from the exact prior Pages
// publication binding, not inferred from an old archive. Run after canonical
// retention so the budget includes its bytes, then verify the combined tree.
export async function stageProjection({siteRoot,source,current,canonicalBinding,previousRoot,previous,previousCanonicalBinding,expectedPreviousManifestSHA256,limitBytes=LIMIT_BYTES}){
 assert(Number.isSafeInteger(limitBytes)&&limitBytes>0&&limitBytes<=LIMIT_BYTES);
 const bound=(r,c)=>r&&key.test(c?.stationSha256??'')&&c.stationSha256===r.stationSha256&&typeof c?.assembly==='string'&&c.assembly===r.assembly;
 assert(bound(current,canonicalBinding),'Current canonical snapshot does not bind projection');
 const base=await lstat(siteRoot);assert(base.isDirectory()&&!base.isSymbolicLink(),'Invalid site root');
 let root=siteRoot;for(const part of ['data','station-projections']){root=join(root,part);try{await mkdir(root);}catch(e){if(e.code!=='EEXIST')throw e;}const st=await lstat(root);assert(st.isDirectory()&&!st.isSymbolicLink(),'Invalid projection staging directory');}
 const before=await measureSite(siteRoot);
 const pending=new Map();
 if(previous||previousRoot||expectedPreviousManifestSHA256||previousCanonicalBinding){
  assert(previous&&previousRoot&&key.test(expectedPreviousManifestSHA256)&&previous.manifestSHA256===expectedPreviousManifestSHA256,'Wrong prior publication projection receipt');
  assert(bound(previous,previousCanonicalBinding),'Prior canonical snapshot does not bind projection');
 }
 for(const [from,r] of [[source,current],...(previous?[[previousRoot,previous]]:[])]){
  for(const e of await missingPlan(root,from,r)){
   const old=pending.get(e.path);
   if(old){assert.equal(old.e.sha256,e.sha256,'Conflicting immutable projection bytes');assert.equal(old.e.bytes,e.bytes);}
   else pending.set(e.path,{e,from});
  }
 }
 const addedBytes=[...pending.values()].reduce((a,{e})=>a+e.bytes,0),expected=before.total+addedBytes;
 assert(expected<=limitBytes&&siteSizeVerdict(expected)!=='fail','Projection retention exceeds combined site budget');
 for(const {e,from} of pending.values())await writeMembers(root,from,[e]);
 const after=await measureSite(siteRoot);assert.equal(after.total,expected);
 assert.deepEqual(await projectionGeneration(root,current.manifestSHA256),current);
 if(previous)assert.deepEqual(await projectionGeneration(root,previous.manifestSHA256),previous);
 return {current,previous:previous??null,addedFiles:pending.size,addedBytes,before:before.total,after:after.total};
}
