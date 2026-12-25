import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gzipSync} from 'node:zlib';
import encode from 'vt-pbf';
import {stageStationTiles} from '../scripts/stage-station-tiles.mjs';
import {encodeBundle} from '../styles/tile-bundles.mjs';
import {prepareWorldStationOverlay} from '../styles/station-world.mjs';
import {createStationTileReader} from '../styles/station-tiles.mjs';
const identity=await import('../scripts/station-stage.mjs').catch(e=>{if(e.code!=='ERR_MODULE_NOT_FOUND')throw e;return null});
const station=id=>Buffer.from(encode.fromGeojsonVt({atlas_station_points:{features:[{type:1,id,geometry:[[2048,2048]],tags:{id:'node-'+id,state:'present',feature:'station'}}]}},{version:2}));
const root=new URL('https://atlas.invalid/data/station-points/');
const rootPath=site=>join(site,'data/station-points');
const manifest={schema:1,complete:true,license:'ODbL-1.0',minzoom:3,maxzoom:7,stations:4,tiles:4,bundles:2,polar:0,pendingRegions:0,completedRegions:32};
const tiles=['3/0/0','4/1/1','3/7/7','6/63/63'];
async function fixture(t,id,bound=true){
 const site=await mkdtemp(join(tmpdir(),'atlas-station-generation-'));t.after(()=>rm(site,{recursive:true,force:true}));const dir=rootPath(site);
 for(const k of ['0','7'])await mkdir(join(dir,'3',k),{recursive:true});
 for(const [parent,keys] of [['0/0',tiles.slice(0,2)],['7/7',tiles.slice(2)]]){
  await writeFile(join(dir,'3/'+parent+'.bundle.gz'),gzipSync(encodeBundle(keys.map(k=>[k,station(id+tiles.indexOf(k))]))));
 }
 await writeFile(join(dir,'manifest.json'),JSON.stringify(manifest));
 await writeFile(join(dir,'index.json'),JSON.stringify({zoom:3,bundles:['0/0','7/7']}));
 const staged=await stageStationTiles(dir);
 const receipt=bound&&identity?(await identity.stageIdentity(dir)).receipt:null;
 return {site,dir,id,receipt,layout:staged.generation};
}
async function overlay(fetcher){
 const map=await prepareWorldStationOverlay({root,fetcher,createStationTileReader,logger:{warn(){}}});assert.ok(map);
 let f;map.register({addProtocol(_,handler){f=handler}});
 return async(key,controller=new AbortController())=>Buffer.from((await f({url:'stationworldtiles://'+key},controller)).data);
}
const response=async(path,dir)=>{try{return new Response(await readFile(join(dir,path)))}catch(e){if(e.code!=='ENOENT')throw e;return new Response(null,{status:404})}};
test('a genuinely unseen parent after a station generation changes uses selected A, not mutable B',async t=>{
 const A=await fixture(t,100),B=await fixture(t,200);let after=false;const paths=[];
 const fetcher=async url=>{
  const p=String(url).slice(root.href.length);paths.push(p);
  if(!after)return response(p,A.dir);
  if(p.startsWith('members/')||p.startsWith('indexes/'))return response(p,A.dir);
  // Both A per-tile and its table are retired. Normal reader must use
  // pinned immutable bundle, not read B's mutable fallback for same key.
  if(p.startsWith('tiles/'+A.layout+'/'))return new Response(null,{status:404});
  return response(p,B.dir);
 };
 const tile=await overlay(fetcher);assert.deepEqual(await tile(tiles[0]),station(100));
 after=true;const cut=paths.length;
 assert.deepEqual(await tile(tiles[3]),station(103));
 assert.ok(paths.slice(cut).some(p=>p.startsWith('members/')));
 assert.ok(!paths.slice(cut).some(p=>p.startsWith('3/')));
});
test('valid-looking different tile cannot poison a bound generation cache',async t=>{
 const A=await fixture(t,100);let corrupt=true;const paths=[];
 const fetcher=async url=>{
  const p=String(url).slice(root.href.length);paths.push(p);
  if(p.endsWith('/'+tiles[1]+'.pbf.gz')&&corrupt){corrupt=false;return new Response(gzipSync(station(999)))}
  return response(p,A.dir);
 };
 const tile=await overlay(fetcher);
 await assert.rejects(tile(tiles[1]),/selected release/);
 assert.deepEqual(await tile(tiles[1]),station(101));
 assert.equal(paths.filter(p=>p.includes('/digests/')).length,1);
 assert.equal(paths.filter(p=>p.endsWith('/'+tiles[1]+'.pbf.gz')).length,2);
 assert.equal((await tile('7/1/1')).byteLength,0);
});
test('two consumers coalesce one parent digest while concurrent abort leaves retained demand',async t=>{
 if(!identity)return t.skip('requires generation-bound reader');
 const A=await fixture(t,100),calls=[];let resume;
 const fetcher=async (url,{signal}={})=>{
  const p=String(url).slice(root.href.length);calls.push(p);
  if(p.includes('/digests/')){await new Promise(resolve=>{resume=resolve});assert.equal(signal.aborted,false)}
  return response(p,A.dir);
 };
 const tile=await overlay(fetcher);const a=new AbortController(),b=new AbortController();
 const first=assert.rejects(tile(tiles[0],a),{name:'AbortError'});const second=tile(tiles[1],b);
 await new Promise(setImmediate);assert.equal(typeof resume,'function');a.abort();await first;resume();
 assert.deepEqual(await second,station(101));assert.equal(calls.filter(p=>p.includes('/digests/')).length,1);
 assert.equal(calls.filter(p=>p.endsWith('/'+tiles[0]+'.pbf.gz')).length,0);
});
test('invalid staged sidecar bytes are rejected even when valid station MVT',async t=>{
 if(!identity)return t.skip('requires staged identity qualification');
 const A=await fixture(t,100,false);
 await writeFile(join(A.dir,'tiles/'+A.layout+'/'+tiles[1]+'.pbf.gz'),gzipSync(station(201)));
 await assert.rejects(identity.stageIdentity(A.dir),/Decoded member identity mismatch/);
 assert.equal(JSON.parse(await readFile(join(A.dir,'manifest.json'))).memberIdentity,undefined);
});
test('legacy per-tile A preserved through actual first bound B migration and later receipt retention',async t=>{
 if(!identity)return t.skip('requires generation-bound deployment');
 const {verifyLegacyStation}=await import('../scripts/station-legacy-readback.mjs');
 const {prepareStationPublication,certifyStationPublication}=await import('../scripts/station-deployment.mjs');
 const {retain}=await import('../scripts/station-generation.mjs');
 const A=await fixture(t,100,false), B=await fixture(t,200),C=await fixture(t,300);
 const scratch=await mkdtemp(join(tmpdir(),'legacy-sidecar-'));t.after(()=>rm(scratch,{recursive:true,force:true}));
 const pub={runId:1,attempt:1,head:'a'.repeat(40)},workflowBlob='b'.repeat(40),allow=new Set([workflowBlob]);
 let legacyServed=A.dir;
 const fetched=async url=>response(String(url).slice(root.href.length),legacyServed);
 const oldTile=await overlay(fetched);assert.deepEqual(await oldTile(tiles[0]),station(100));
 const proof=await verifyLegacyStation({root,publication:{...pub,complete:true},workflowBlob,allowedLegacyWorkflowBlobs:allow,fetcher:fetched,sidecarRoot:join(scratch,'legacy')});
 assert.equal(proof.sidecarFiles.length,4);
 const prepared=await prepareStationPublication({siteRoot:B.site,runs:[{id:1,run_attempt:1,head_branch:'main',event:'push',head_sha:pub.head}],readJobs:async()=>[{name:'deploy',conclusion:'success',steps:[{name:'Deploy to GitHub Pages',conclusion:'success',started_at:'2026-12-24T00:00:00Z'}]}],legacyProof:async()=>proof,allowedLegacyWorkflowBlobs:allow});
 assert.equal(prepared.previous.legacySidecar,true);legacyServed=B.dir;
 assert.deepEqual(await oldTile(tiles[3]),station(103));
 for(let i=0;i<tiles.length;i++)assert.deepEqual(Buffer.from(await (await response('tiles/'+A.layout+'/'+tiles[i]+'.pbf.gz',B.dir)).arrayBuffer()),gzipSync(station(100+i)));
 let currentServed=B.dir;const live=async url=>response(String(url).slice(root.href.length),currentServed);
 const cert=await certifyStationPublication({siteRoot:B.site,baseURL:root,prepared,publication:{runId:2,attempt:1,head:pub.head},archiveRoot:join(scratch,'receipt'),fetcher:live});
 assert.equal(cert.receipt.current.files.length,9); // index, 2 bundles, 2 digest shards, 4 direct tiles
 assert.equal(cert.receipt.previous.files.length,4);
 const oldB=await overlay(live);assert.deepEqual(await oldB(tiles[0]),station(200));
 const retained=await retain({siteRoot:C.site,previousRoot:join(scratch,'receipt','station'),previousManifest:await readFile(join(scratch,'receipt','station','manifest.json')),previousReceipt:cert.receipt.current,expectedPreviousManifestSHA256:cert.receipt.current.manifestSHA256,limitBytes:900*1024*1024});
 assert.equal(retained.previous.files.length,9);currentServed=C.dir;
 assert.deepEqual(await oldB(tiles[3]),station(203));
 for(let i=0;i<tiles.length;i++)assert.deepEqual(Buffer.from(await (await response('tiles/'+B.layout+'/'+tiles[i]+'.pbf.gz',C.dir)).arrayBuffer()),gzipSync(station(200+i)));
});
