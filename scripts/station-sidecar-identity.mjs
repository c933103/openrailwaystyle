// A compact per-parent digest table binds individually addressed tiles to
// the same verified ATB1 bytes. Each table is bounded by the 341 descendants
// of one z3 parent. The legacy index remains unchanged for old clients.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {coverageFor,STATION_TILE_LIMIT} from '../styles/station-tile-layout.mjs';
import {decodeBundle} from '../styles/tile-bundles.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const hex=/^[a-f0-9]{64}$/;
export function tileTable(decoded,parent,has){
 const archive=decodeBundle(decoded), map={};
 assert(archive.size>0&&archive.size<=341);
 for(const [k,bytes] of archive){
  const [z,x,y]=k.split('/').map(Number);
  assert(z>=3&&z<=7&&x>=0&&x<2**z&&y>=0&&y<2**z&&`${x>>(z-3)}/${y>>(z-3)}`===parent&&has(z,x,y),'Sidecar coverage differs from ATB1 membership');
  assert(bytes.length>0&&bytes.length<=STATION_TILE_LIMIT);
  map[k]=sha(bytes);
 }
 return {map,bytes:Buffer.from(JSON.stringify(map)+'\n')};
}
export async function buildSidecarDigests({manifest,index,readBundle,writeDigest}){
 if(!index.tilesV1)return index;
 assert(!Object.hasOwn(index.tilesV1,'digests'),'Unexpected already staged sidecar digests');
 const has=coverageFor(index.tilesV1,manifest.tiles,index.bundles);
 assert(has,'Invalid station sidecar coverage');
 const digests={},generationHash=createHash('sha256');let n=0;
 for(const parent of index.bundles){
  const {encoded,decoded}=await readBundle(parent);generationHash.update(parent).update(createHash('sha256').update(encoded).digest());
  const t=tileTable(decoded,parent,has);n+=Object.keys(t.map).length;
  digests[parent]=sha(t.bytes);
  await writeDigest(`tiles/${index.tilesV1.generation}/digests/${parent}.json`,t.bytes);
 }
 assert.equal(n,manifest.tiles);assert.equal(generationHash.digest('hex'),index.tilesV1.generation,'Station sidecar was staged from different bundle bytes');
 return {...index,tilesV1:{...index.tilesV1,digests}};
}
export async function verifySidecar({manifest,index,readBundle,checkedFile}){
 if(!index.tilesV1)return [];
 const layout=index.tilesV1,has=coverageFor(layout,manifest.tiles,index.bundles);
 assert(has,'Invalid station sidecar coverage');
 const d=layout.digests;
 // A legacy receipt cannot silently ignore an advertised sidecar.
 assert(d&&typeof d==='object'&&!Array.isArray(d)&&Object.keys(d).length===index.bundles.length&&index.bundles.every(k=>Object.hasOwn(d,k)&&hex.test(d[k])),'Unbound station sidecar digests');
 const prefix=`tiles/${layout.generation}/`,files=[],generationHash=createHash('sha256');let n=0;
 for(const parent of index.bundles){
  const {encoded,decoded}=await readBundle(parent);generationHash.update(parent).update(createHash('sha256').update(encoded).digest());
  const table=tileTable(decoded,parent,has);n+=Object.keys(table.map).length;
  const path=prefix+'digests/'+parent+'.json';
  const e=await checkedFile(path);
  assert.equal(e.sha256,d[parent]);assert.equal(e.sha256,sha(table.bytes),'Sidecar digest table differs from verified bundle');
  files.push(e);
  for(const [key,digest] of Object.entries(table.map)){
   files.push(await checkedFile(prefix+key+'.pbf.gz',digest));
  }
 }
 assert.equal(n,manifest.tiles);assert.equal(generationHash.digest('hex'),layout.generation,'Station sidecar generation differs from retained bundle bytes');
 return files;
}
