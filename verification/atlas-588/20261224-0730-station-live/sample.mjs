import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {decodeBundle} from '../atlas-0530-662/candidate/styles/tile-bundles.mjs';
const call=promisify(execFile), sha=b=>createHash('sha256').update(b).digest('hex');
const m=JSON.parse(await readFile('manifest.json')),i=JSON.parse(await readFile('index.json'));
const prefix='https://10671435.xyz/data/station-points/';
const load=async path=>{const {stdout}=await call('curl',['-fsSL','--max-time','35','-H','Cache-Control: no-cache',prefix+path],{encoding:'buffer',maxBuffer:24*1024*1024});return stdout};
const decoded=b=>b[0]===31&&b[1]===139?gunzipSync(b,{maxOutputLength:128*1024*1024}):b;
assert.equal(sha(await readFile('index.json')),m.memberIdentity.sha256Index);
assert.equal(i.tilesV1.generation,'904c2cda3560c2546d7aa29e5305756e2c70d26dbaeff4251cc47641fd949c95');
const results=[];
for(const k of ['4/2','6/3','7/3']){
 const p='members/'+m.memberIdentity.sha256Atb1[k]+'/3/'+k+'.bundle.gz', d='tiles/'+i.tilesV1.generation+'/digests/'+k+'.json';
 const [bundle,table]=await Promise.all([load(p),load(d)]);
 const b=decoded(bundle);assert.equal(sha(b),m.memberIdentity.sha256Atb1[k]);assert.equal(sha(table),i.tilesV1.digests[k]);
 const map=decodeBundle(b), hashes=JSON.parse(table);
 assert.equal(map.size,Object.keys(hashes).length);
 for(const [key,v] of map)assert.equal(sha(v),hashes[key]);
 const entries=[...map]; const sample=[entries[0],entries.at(-1)];
 const tiles=await Promise.all(sample.map(async([key,v])=>{const p='tiles/'+i.tilesV1.generation+'/'+key+'.pbf.gz';const fresh=decoded(await load(p));assert.deepEqual(fresh,Buffer.from(v));return {key,path:p,decodedSHA256:sha(fresh),bytes:fresh.length};}));
 results.push({parent:k,path:p,decodedSHA256:sha(b),digestTableSHA256:sha(table),checkedTableEntries:map.size,tiles});console.log(JSON.stringify(results.at(-1)));
}
const again=await load('manifest.json');assert.equal(sha(again),sha(await readFile('manifest.json')));
await writeFile('sample-results.json',JSON.stringify({manifestSHA256:sha(again),indexSHA256:m.memberIdentity.sha256Index,sidecarGeneration:i.tilesV1.generation,results},null,2)+'\n');
