// Identity-only migration: preserve legacy paths, publish immutable index/member aliases.
// Only run in an unpublished staging tree.
import assert from 'node:assert/strict';
import {lstat,readFile,writeFile,mkdir,rename,rm} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {validWorldStationSnapshot} from '../styles/station-world.mjs';
import {buildSidecarDigests} from './station-sidecar-identity.mjs';
import {generation,isMissingStationSnapshot} from './station-generation.mjs';
const sha = b=>createHash('sha256').update(b).digest('hex');
const MiB=1024*1024;
async function bounded(root,rel,limit) {
  let p=root;
  const rootStat=await lstat(root);
  assert(rootStat.isDirectory()&&!rootStat.isSymbolicLink());
  for(const part of rel.split('/').slice(0,-1)){
    p=join(p,part);const st=await lstat(p);assert(st.isDirectory()&&!st.isSymbolicLink(),'Invalid staging directory');
  }
  p=join(root,rel);const st=await lstat(p);
  assert(st.isFile()&&!st.isSymbolicLink()&&st.size>0&&st.size<=limit,'Invalid staging file '+rel);
  const b=await readFile(p);assert.equal(b.length,st.size);return b;
}
export function validateATB1(buf,parent) {
  assert(buf.length>=8&&buf.subarray(0,4).toString()==='ATB1','Invalid ATB1 magic');
  const len=buf.readUInt32LE(4),body=8+len;
  assert(len>0&&body<=buf.length&&len<=4*MiB,'Invalid ATB1 header length');
  const header=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(8,body)));
  assert(Array.isArray(header.tiles)&&header.tiles.length>0&&header.tiles.length<=341,'Invalid ATB1 tile count');
  const ids=new Set(), intervals=[];
  for(const row of header.tiles){
    assert(Array.isArray(row)&&row.length===5&&row.every(Number.isSafeInteger),'Invalid tile row');
    const [z,x,y,offset,size]=row;
    assert(z>=3&&z<=7&&x>=0&&y>=0&&x<2**z&&y<2**z,'Invalid coordinates');
    assert.equal(`${x>>(z-3)}/${y>>(z-3)}`,parent,'Tile outside advertised bundle');
    assert(offset>=0&&size>0&&offset<=buf.length-body-size,'Invalid tile payload range');
    const key=`${z}/${x}/${y}`;assert(!ids.has(key),'Duplicate tile');ids.add(key);
    intervals.push([offset,offset+size]);
  }
  // Exact deduplicated spans allowed; overlapping or unreferenced bytes forbidden.
  const sorted=[...new Map(intervals.map(x=>[x.join(':'),x])).values()].sort((a,b)=>a[0]-b[0]);
  let cursor=0;for(const [start,end] of sorted){assert.equal(start,cursor,'Overlapping or unused ATB1 bytes');cursor=end;}
  assert.equal(cursor,buf.length-body,'Trailing unused ATB1 bytes');
  return ids.size;
}
async function immutableWrite(root,rel,bytes) {
  let dir=root;for(const part of rel.split('/').slice(0,-1)){
    dir=join(dir,part);try{await mkdir(dir);}catch(e){if(e.code!=='EEXIST')throw e;}
    const st=await lstat(dir);assert(st.isDirectory()&&!st.isSymbolicLink(),'Invalid immutable directory');
  }
  const target=join(root,rel);
  try{await writeFile(target,bytes,{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}
  assert.deepEqual(await bounded(root,rel,Math.max(bytes.length,65536)),bytes,'Conflicting immutable alias '+rel);
}
export async function stageIdentity(root){
  const manifestBytes=await bounded(root,'manifest.json',65536),legacyIndexBytes=await bounded(root,'index.json',65536);
  let indexBytes=legacyIndexBytes;
  const manifest=JSON.parse(manifestBytes),index=JSON.parse(indexBytes);
  const disabled=isMissingStationSnapshot(manifest,index);
  assert(disabled||validWorldStationSnapshot(manifest,index),'Incomplete or invalid station snapshot');
  // Do not rewrite a future schema into an older one.
  assert(!Object.hasOwn(manifest,'memberIdentity'),'Identity already present; use generation verification instead');
  const sha256Atb1={},members=[];let tiles=0,encoded=0;
  for(const k of disabled?[]:index.bundles){
    const rel='3/'+k+'.bundle.gz',b=await bounded(root,rel,20*MiB);
    const decoded=gunzipSync(b,{maxOutputLength:128*MiB});
    tiles+=validateATB1(decoded,k);encoded+=b.length;
    const digest=sha(decoded);sha256Atb1[k]=digest;members.push({rel:'members/'+digest+'/'+rel,source:rel,digest,encodedDigest:sha(b),bytes:b.length});
  }
  if(!disabled)assert.equal(tiles,manifest.tiles,'Manifest does not account for all tiles');
  assert(encoded<=300*MiB,'Station snapshot exceeds source budget');
  if(index.tilesV1){
    const bound=await buildSidecarDigests({manifest,index,readBundle:async k=>{const encoded=await bounded(root,'3/'+k+'.bundle.gz',20*MiB);return {encoded,decoded:gunzipSync(encoded,{maxOutputLength:128*MiB})}},writeDigest:(name,bytes)=>immutableWrite(root,name,bytes)});
    indexBytes=Buffer.from(JSON.stringify(bound)+'\n');assert(indexBytes.length<=65536);
  }
  const sha256Index=sha(indexBytes),newManifest=Buffer.from(JSON.stringify({...manifest,memberIdentity:{version:1,sha256Index,sha256Atb1}})+'\n');
  assert(newManifest.length<=65536);
  for(const member of members){
    const bytes=await bounded(root,member.source,20*MiB);assert.equal(sha(bytes),member.encodedDigest,'Source moved during staging');
    await immutableWrite(root,member.rel,bytes);
  }
  await immutableWrite(root,'indexes/'+sha256Index+'.json',indexBytes);
  // Validate the complete unpublished immutable tree before replacing manifest.
  const receipt=await generation(root,newManifest);
  const tmp=join(root,'manifest.json.'+randomUUID()+'.tmp');
  try{await writeFile(tmp,newManifest,{flag:'wx'});await rename(tmp,join(root,'manifest.json'));}
  finally{await rm(tmp,{force:true});}
  return {receipt,tiles,encoded,manifestBytes:newManifest.length};
}
