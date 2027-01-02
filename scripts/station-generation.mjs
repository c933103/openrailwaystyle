// Station generation retention gate for an unpublished Pages staging tree.
// Prior receipt is bound by station-deployment-binding.mjs to the latest actual publication.
import assert from 'node:assert/strict';
import {readFile,lstat,mkdir,copyFile,writeFile} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {constants as fsConstants} from 'node:fs';
import {validWorldStationSnapshot} from '../styles/station-world.mjs';
import {ANCHOR_FILE,anchorDescriptor,anchorMemberPath} from './station-anchors/pages-anchor-member.mjs';
import {verifySidecar} from './station-sidecar-identity.mjs';
import {measureSite,siteSizeVerdict} from './check-site-size.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const hex=/^[a-f0-9]{64}$/, key=/^[0-7]\/[0-7]$/;
const station='data/station-points';
export async function checkedFile(root,path,decoded){
  // All paths are constructed from validated fixed schema components.
  let dir=root;const rootStat=await lstat(root);assert(rootStat.isDirectory()&&!rootStat.isSymbolicLink(),'Non-regular station root');const parts=path.split('/');
  for(const part of parts.slice(0,-1)){dir=join(dir,part);const ds=await lstat(dir);assert(ds.isDirectory()&&!ds.isSymbolicLink(),'Non-regular station directory: '+dir);}
  const f=join(root,path),st=await lstat(f);
  assert(st.isFile()&&!st.isSymbolicLink(),'Non-regular station file: '+path);
  assert(st.size<=(decoded?20*1024*1024:65536),'Station file too large');
  const b=await readFile(f);
  assert.equal(b.byteLength,st.size);
  if(decoded) assert.equal(sha(gunzipSync(b,{maxOutputLength:path.endsWith('.pbf.gz')?16*1024*1024:path.startsWith('anchors/')?96*1024*1024:128*1024*1024})),decoded,'Decoded member identity mismatch: '+path);
  return {path,bytes:b.byteLength,sha256:sha(b),...(decoded?{decodedSHA256:decoded}:{})};
}
// Match only the explicit sentinel emitted for git ls-remote exit 2.
// Never treat a corrupt or unfinished station snapshot as absent.
export function isMissingStationSnapshot(manifest,index,{qualified=false}={}){
  if(!manifest||!index||Array.isArray(manifest)||Array.isArray(index))return false;
  const expected=['complete','reason','schema',...(qualified?['memberIdentity']:[])].sort();
  if(JSON.stringify(Object.keys(manifest).sort())!==JSON.stringify(expected)
    ||manifest.complete!==false||manifest.schema!==1
    ||manifest.reason!=='Worldwide OSM acquisition still in progress'
    ||Object.keys(index).length!==1||!Array.isArray(index.tiles)||index.tiles.length!==0)return false;
  if(!qualified)return true;
  const i=manifest.memberIdentity;
  return Boolean(i&&Object.keys(i).sort().join(',')==='sha256Atb1,sha256Index,version'
    &&i.version===1&&hex.test(i.sha256Index)&&i.sha256Atb1&&typeof i.sha256Atb1==='object'
    &&!Array.isArray(i.sha256Atb1)&&Object.keys(i.sha256Atb1).length===0);
}
export async function verifyMissingStationIndex(root,current){
  if(!current.disabled)return;
  const actual=await checkedFile(root,'index.json');
  assert.equal(actual.sha256,current.indexSHA256,'Missing-station fallback index mismatch');
}
export async function generation(root,manifestBytes){
  // A plain legacy sidecar is not an immutable release member.
  try{await lstat(join(root,ANCHOR_FILE));assert.fail('Unqualified mutable station anchor file');}
  catch(e){if(e.code!=='ENOENT')throw e;}
  const manifest=JSON.parse(manifestBytes),i=manifest.memberIdentity;
  assert.equal(i?.version,1);assert.match(i.sha256Index,hex);
  const indexpath='indexes/'+i.sha256Index+'.json';
  const idx=await checkedFile(root,indexpath);
  assert.equal(idx.sha256,i.sha256Index);
  const index=JSON.parse(await readFile(join(root,indexpath)));
  if(isMissingStationSnapshot(manifest,index,{qualified:true}))
    return {schema:1,manifestSHA256:sha(manifestBytes),indexSHA256:i.sha256Index,files:[idx],disabled:true};
  assert(validWorldStationSnapshot(manifest,index),'Invalid snapshot metadata');
  const expected=index.bundles;
  assert(expected.every(k=>key.test(k)));
  const files=[idx];
  const banded=Object.hasOwn(i,'sha256Atb1Coarse')||Object.hasOwn(i,'sha256Atb1Detail');
  for(const name of ['sha256Atb1',...(banded?['sha256Atb1Coarse','sha256Atb1Detail']:[])]){
    const map=i[name];assert(map&&typeof map==='object'&&!Array.isArray(map)&&Object.keys(map).length===expected.length);
    assert(expected.every(k=>Object.hasOwn(map,k)));
    const suffix=name==='sha256Atb1'?'':name.endsWith('Coarse')?'.coarse':'.detail';
    for(const k of expected){
      const d=map[k];
      if(d===null&&suffix){continue;}
      assert.match(d,hex,'Invalid member identity '+k);
      files.push(await checkedFile(root,'members/'+d+'/3/'+k+suffix+'.bundle.gz',d));
    }
  }
  if(banded)assert(expected.every(k=>i.sha256Atb1Coarse[k]!==null||i.sha256Atb1Detail[k]!==null));
  files.push(...await verifySidecar({manifest,index,readBundle:async k=>{const encoded=await readFile(join(root,'members/'+i.sha256Atb1[k]+'/3/'+k+'.bundle.gz'));return {encoded,decoded:gunzipSync(encoded,{maxOutputLength:128*1024*1024})}},checkedFile:(p,d)=>checkedFile(root,p,d)}));
  if(Object.hasOwn(manifest,'stationTrackAnchors')){
    const descriptor=manifest.stationTrackAnchors,path=anchorMemberPath(descriptor);
    const entry=await checkedFile(root,path,descriptor.decodedSHA256);
    assert.deepEqual(anchorDescriptor(await readFile(join(root,path))),descriptor,'Station anchor member identity mismatch');
    assert.equal(entry.bytes,descriptor.bytes);assert.equal(entry.sha256,descriptor.sha256);
    files.push(entry);
  }
  files.sort((a,b)=>a.path.localeCompare(b.path));
  return {schema:1,manifestSHA256:sha(manifestBytes),indexSHA256:i.sha256Index,files};
}
export async function retain({siteRoot,previousRoot,previousManifest,previousReceipt,expectedPreviousManifestSHA256,limitBytes}){
  const currentRoot=join(siteRoot,station);
  const currentManifest=await readFile(join(currentRoot,'manifest.json'));
  const current=await generation(currentRoot,currentManifest);
  assert.match(expectedPreviousManifestSHA256,hex,'Require explicit verified deployment binding');
  assert.equal(sha(previousManifest),expectedPreviousManifestSHA256,'Wrong prior generation');
  const observed=await generation(previousRoot,previousManifest);
  assert.deepEqual(observed,previousReceipt,'Prior receipt does not bind these bytes');
  const before=await measureSite(siteRoot);
  const missing=[];
  for(const e of observed.files){
    try{
      const actual=await checkedFile(currentRoot,e.path,e.decodedSHA256);
      assert.deepEqual(actual,e,'Existing immutable path disagrees with previous receipt');
    }catch(err){
      if(err.code==='ENOENT')missing.push(e);else throw err;
    }
  }
  const bytes=missing.reduce((a,b)=>a+b.bytes,0);
  const projected=before.total+bytes;
  assert(projected<=limitBytes&&siteSizeVerdict(projected)!=='fail','Retained station files exceed exact site budget');
  // Preflight all bytes before copying any file. Stage is unpublished; prior live tree is untouched.
  for(const e of missing){
    let dir=currentRoot;for(const part of e.path.split('/').slice(0,-1)){dir=join(dir,part);try{await mkdir(dir);}catch(err){if(err.code!=='EEXIST')throw err;}const st=await lstat(dir);assert(st.isDirectory()&&!st.isSymbolicLink(),'Invalid retained directory');}
    const p=join(currentRoot,e.path);
    await copyFile(join(previousRoot,e.path),p,fsConstants.COPYFILE_EXCL);
    assert.deepEqual(await checkedFile(currentRoot,e.path,e.decodedSHA256),e);
  }
  const after=await measureSite(siteRoot);
  assert.equal(after.total,projected,'Staging changed during retention');
  assert.deepEqual(await generation(currentRoot,currentManifest),current,'Current station snapshot changed');
  assert.deepEqual(await generation(currentRoot,previousManifest),observed,'Prior station snapshot not reproducible in new staging tree');
  return {current,previous:observed,addedFiles:missing.length,addedBytes:bytes,before:before.total,after:after.total,verdict:siteSizeVerdict(after.total)};
}
