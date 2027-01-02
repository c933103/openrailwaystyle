import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {encodeBundle} from './styles/tile-bundles.mjs';
import {stationAnchorIdentity} from './scripts/extract-pages-handoff.mjs';
import {qualifyStationSite} from './scripts/station-deployment.mjs';
import {prepareWorldStationOverlay} from './styles/station-world.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const snapshot=gzipSync(JSON.stringify([{id:'node-1',station:'station',lat:0,lon:0}]));
const generation='synthetic-A';
const data={schema:1,assembly:generation,stationSha256:sha(snapshot),stations:[{id:'node-1',coordinates:[0.01,0.01],stop:'node-2',ways:['way-3']}]};
const valid=gzipSync(JSON.stringify(data));
const mismatched=gzipSync(JSON.stringify({...data,assembly:'synthetic-B'}));
assert.ok(stationAnchorIdentity(valid,{generation,snapshot}));
assert.throws(()=>stationAnchorIdentity(mismatched,{generation,snapshot}),/assembly mismatch/);
assert.throws(()=>stationAnchorIdentity(valid,{generation,snapshot:gzipSync('[]')}),/snapshot mismatch/);
const parent=await mkdtemp(join(tmpdir(),'atlas-608-staging-probe-'));
try{
 const rows=[];
 for(const [name,sidecar] of [['absent',null],['validated',valid],['mismatched',mismatched]]) {
  const site=join(parent,name),root=join(site,'data/station-points');
  await mkdir(join(root,'3','0'),{recursive:true});
  await writeFile(join(root,'manifest.json'),JSON.stringify({complete:true,schema:1,license:'ODbL-1.0',minzoom:3,maxzoom:7,polar:0,pendingRegions:0,completedRegions:32,stations:1,tiles:2,bundles:1}));
  await writeFile(join(root,'index.json'),JSON.stringify({zoom:3,bundles:['0/0']}));
  // Byte-level tile fixture from candidate test station-release-identity.test.mjs; not a rendered MVT.
  await writeFile(join(root,'3/0/0.bundle.gz'),gzipSync(encodeBundle(new Map([['3/0/0',Uint8Array.of(1)],['4/0/0',Uint8Array.of(2)]]))));
  if(sidecar)await writeFile(join(root,'station-track-anchors.json.gz'),sidecar);
  const receipt=await qualifyStationSite(site);
  const requests=[];
  const overlay=await prepareWorldStationOverlay({root:new URL('https://fixture.invalid/'),fetcher:async url=>{
    const p=new URL(url).pathname.slice(1);requests.push(p);
    try{return new Response(await readFile(join(root,p)))}catch{return new Response(null,{status:404})}
  }});
  assert.ok(overlay?.memberIdentityVerifiedOnRead);
  let handler;overlay.register({addProtocol(_,h){handler=h}});
  const tile=Buffer.from((await handler({url:'stationworldtiles://3/0/0'},new AbortController())).data);
  assert.deepEqual(tile,Buffer.from([1]));
  rows.push({name,sourceAnchorPresent:Boolean(sidecar),sidecarSHA256:sidecar&&sha(sidecar),manifestSHA256:receipt.manifestSHA256,indexSHA256:receipt.indexSHA256,receiptPaths:receipt.files.map(f=>f.path),requests,tileSHA256:sha(tile)});
 }
 assert.equal(new Set(rows.map(r=>r.manifestSHA256)).size,1);
 assert.equal(new Set(rows.map(r=>r.indexSHA256)).size,1);
 assert.equal(new Set(rows.map(r=>JSON.stringify(r.receiptPaths))).size,1);
 assert.equal(new Set(rows.map(r=>r.tileSHA256)).size,1);
 for(const r of rows) {
  assert(!r.receiptPaths.some(p=>p.includes('station-track-anchors')));
  assert(!r.requests.some(p=>p.includes('station-track-anchors')));
 }
 console.log(JSON.stringify({candidate:'69207b39ae3bcd5d5071f625bb57013d13ebe1fe',fixture:'synthetic byte-level, no provider calls, no visual acceptance',inputBinding:{valid:'pass',mismatchedAssembly:'rejected',mismatchedSnapshot:'rejected'},cases:rows},null,2));
}finally{await rm(parent,{recursive:true,force:true})}
