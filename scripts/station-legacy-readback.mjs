// One-time reviewed migration only: verify the presently served legacy
// generation from a specific allowlisted pre-feature workflow publication.
// This establishes observed legacy bytes, not a claim that old open browsers
// are pinned. They have no immutable member identities and must reload once.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gunzipSync,gzipSync} from 'node:zlib';
import {mkdir,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {decodeBundle} from '../styles/tile-bundles.mjs';
import {coverageFor,STATION_TILE_LIMIT} from '../styles/station-tile-layout.mjs';
import {tileTable} from './station-sidecar-identity.mjs';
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
export async function verifyLegacyStation({root,publication,workflowBlob,allowedLegacyWorkflowBlobs,fetcher=fetch,sidecarRoot}){
 assert(publication?.complete&&!publication.receiptStepPresent&&!publication.receiptDigest,'Not proved pre-feature');
 assert(allowedLegacyWorkflowBlobs.has(workflowBlob),'Previous exact workflow not reviewed as pre-feature');
 const manifest=await read(root,'manifest.json',65536,fetcher),index=await read(root,'index.json',65536,fetcher);
 const m=JSON.parse(manifest),i=JSON.parse(index);
 assert(!Object.hasOwn(m,'memberIdentity'),'Live site already uses immutable station identities; never bootstrap');
 const disabled=isMissingStationSnapshot(m,i);
 assert(disabled||validWorldStationSnapshot(m,i),'Invalid legacy station snapshot');
 let tiles=0;const members={};
 const layout=i.tilesV1,has=layout?coverageFor(layout,m.tiles,i.bundles):null;
 if(layout)assert(!disabled&&has,'Invalid legacy sidecar coverage');
 const generationHash=createHash('sha256'),sidecarFiles=[];

 for(const k of disabled?[]:i.bundles){
  const bytes=await read(root,'3/'+k+'.bundle.gz',128*MiB,fetcher);
  const decoded=bytes[0]===31&&bytes[1]===139?gunzipSync(bytes,{maxOutputLength:128*MiB}):bytes;
  tiles+=validateATB1(decoded,k);members[k]=sha(decoded);
  if(layout){
   const compressed=bytes[0]===31&&bytes[1]===139?bytes:gzipSync(decoded);
   generationHash.update(k).update(createHash('sha256').update(compressed).digest());
   const table=tileTable(decoded,k,has);
   if(sidecarRoot)for(const [key,tile] of decodeBundle(decoded)){
    const path='tiles/'+layout.generation+'/'+key+'.pbf.gz';
    const encoded=gzipSync(tile),target=join(sidecarRoot,path);
    assert.equal(sha(tile),table.map[key]);
    await mkdir(dirname(target),{recursive:true});
    await writeFile(target,encoded,{flag:'wx'});
    sidecarFiles.push({path,bytes:encoded.length,sha256:sha(encoded),decodedSHA256:sha(tile)});
   }
  }

 }
 if(!disabled)assert.equal(tiles,m.tiles);
 if(layout){
  assert.equal(generationHash.digest('hex'),layout.generation,'Legacy tile generation is not bound to the observed bundles');
  if(sidecarRoot)assert.equal(sidecarFiles.length,tiles);
 }

 // Reject inconsistent metadata if a mutable branch switched during readback.
 assert.deepEqual(await read(root,'manifest.json',65536,fetcher),manifest);
 assert.deepEqual(await read(root,'index.json',65536,fetcher),index);
 return {kind:'verified-pre-feature-workflow-and-live-legacy-readback',publication:{runId:publication.runId,attempt:publication.attempt,head:publication.head},workflowBlob,
  manifestSHA256:sha(manifest),indexSHA256:sha(index),allMembersVerified:true,tiles,members,...(layout?{sidecarSummary:{generation:layout.generation,tiles}}:{}),
  ...(layout&&sidecarRoot?{sidecarRoot,sidecarFiles:sidecarFiles.sort((a,b)=>a.path.localeCompare(b.path))}:{}),
  ...(disabled?{disabled:true}:{})};
}
