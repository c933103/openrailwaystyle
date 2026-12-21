import {readFile,writeFile,cp,rm} from 'node:fs/promises';
import assert from 'node:assert/strict';

const src=process.argv[2];
await rm('./candidate',{recursive:true,force:true});
await cp(src,'./candidate',{recursive:true});
async function rewrite(file,before,after){
  const path='./candidate/'+file;
  const original=await readFile(path,'utf8');
  assert.equal(original.split(before).length,2,`Unexpected source for ${file}`);
  await writeFile(path,original.replace(before,after));
}

await rewrite('tile-bundles.mjs','decompress = gunzip, validatedBundleIndex}', 'decompress = gunzip, validatedBundleIndex, verifyBundle}');
await rewrite('tile-bundles.mjs','return decodeBundle(await decompress(await response.arrayBuffer()));',`const raw = await decompress(await response.arrayBuffer());
      if (verifyBundle) await verifyBundle(key, raw);
      return decodeBundle(raw);`);
await rewrite('station-world.mjs','  let manifest,index;',`  let manifest,index,verifyBundle;`);
await rewrite('station-world.mjs',"  } catch(error) {\n    if(error?.name!=='AbortError')",`
    if (Object.hasOwn(manifest,'memberIdentity')) {
      const id=manifest.memberIdentity;
      const digests=id?.sha256Atb1;
      if (id?.version!==1 || !digests || typeof digests!=='object' || Array.isArray(digests)
        || !globalThis.crypto?.subtle || Object.keys(digests).length!==index.bundles.length
        || !index.bundles.every(key=>Object.hasOwn(digests,key)
          && typeof digests[key]==='string' && /^[a-f0-9]{64}$/.test(digests[key])))
        throw new Error('Invalid station bundle identity');
      const expected=new Map(index.bundles.map(key=>['3/'+key,digests[key]]));
      verifyBundle=async(key,bytes)=>{
        const sum=await globalThis.crypto.subtle.digest('SHA-256',bytes);
        const hex=Array.from(new Uint8Array(sum),x=>x.toString(16).padStart(2,'0')).join('');
        if(hex!==expected.get(key))throw new Error('Station bundle does not belong to the selected release');
      };
    }
  } catch(error) {
    if(error?.name!=='AbortError')`);
await rewrite('station-world.mjs','keep:16,validatedBundleIndex:index}', 'keep:16,validatedBundleIndex:index,verifyBundle}');
await rewrite('station-world.mjs','    manifest,\n', '    manifest,\n    memberIdentityVerifiedOnRead: Boolean(verifyBundle),\n');

