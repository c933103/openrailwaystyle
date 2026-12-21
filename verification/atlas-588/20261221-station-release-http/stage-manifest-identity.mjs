import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGunzip} from 'node:zlib';
import {pathToFileURL} from 'node:url';

async function describe(index,openMember) {
  assert.equal(index.zoom,3);
  assert.ok(Array.isArray(index.bundles)&&index.bundles.length>0&&index.bundles.length<=64);
  assert.equal(new Set(index.bundles).size,index.bundles.length);
  const sha256Atb1={};
  for(const key of index.bundles){
    assert.match(key,/^[0-7]\/[0-7]$/);
    const hash=createHash('sha256');
    let prefix=Buffer.alloc(0);
    await pipeline(openMember(key),createGunzip(),async chunks=>{
      for await(const chunk of chunks){
        if(prefix.length<4)prefix=Buffer.concat([prefix,chunk.subarray(0,4-prefix.length)]);
        hash.update(chunk);
      }
    });
    assert.equal(prefix.toString('ascii'),'ATB1','Not an ATB1 archive: '+key);
    sha256Atb1[key]=hash.digest('hex');
  }
  return {version:1,sha256Atb1};
}

export function fixtureIdentity(snapshot) {
  return describe(snapshot.index,key=>Readable.from([snapshot.archives.get('3/'+key+'.bundle.gz')]));
}

// Run only after the production workflow's existing complete snapshot checks,
// inside the extracted Git archive, before that directory can be published.
export async function stageManifestIdentity(dir) {
  const path=join(dir,'manifest.json');
  const manifest=JSON.parse(await readFile(path,'utf8'));
  const index=JSON.parse(await readFile(join(dir,'index.json'),'utf8'));
  assert.equal(manifest.schema,1);
  assert.equal(manifest.complete,true);
  assert.equal(manifest.pendingRegions,0);
  assert.equal(manifest.bundles,index.bundles?.length);
  const memberIdentity=await describe(index,key=>createReadStream(join(dir,'3',key+'.bundle.gz')));
  const temp=path+'.'+randomUUID()+'.tmp';
  try {
    await writeFile(temp,JSON.stringify({...manifest,memberIdentity})+'\n',{flag:'wx'});
    await rename(temp,path);
  } finally {await rm(temp,{force:true});}
  return memberIdentity;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  assert.equal(process.argv.length,3,'Usage: node stage-manifest-identity.mjs <staged-station-dir>');
  await stageManifestIdentity(process.argv[2]);
}
