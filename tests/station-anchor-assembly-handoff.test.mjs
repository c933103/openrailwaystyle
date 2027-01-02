import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,mkdtemp,rm,copyFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {gzipSync,gunzipSync} from 'node:zlib';
import {expressionsFile} from '../scripts/extract-filter.mjs';
import {FILTER_HASH} from '../scripts/acquire-region-extract.mjs';
import {nextIndex,usableIndex} from '../scripts/extract-release.mjs';
import {stageAssemblyInputs} from '../scripts/station-anchors/stage-assembly-inputs.mjs';
import {buildRegionalSidecar} from '../scripts/station-anchors/build-regional-sidecar.mjs';
import {mergeRegionalAnchors} from '../scripts/station-anchors/anchor-binding.mjs';
import {assemble} from '../scripts/assemble-extracts.mjs';
import {buildExtractStationPoints} from '../scripts/build-extract-station-points.mjs';
import {buildStationAnchorOutput} from '../scripts/station-anchors/station-anchor-output.mjs';
import {requireFinalTrackMembership} from '../scripts/station-anchors/assembled-stop-ways.mjs';
import {stationAnchorIdentity,inputIdentity} from '../scripts/extract-pages-handoff.mjs';

test('generation-bound PBF staging and station publication',async t=>{
 try { execFileSync('osmium',['--version'],{stdio:'ignore'}); } catch(e) { if(e.code !== 'ENOENT'||process.env.REQUIRE_OSMIUM==='1')throw e; return t.skip('Osmium is required for the offline PBF job'); }
const sha=b=>createHash('sha256').update(b).digest('hex');
const dir=await mkdtemp(join(tmpdir(),'station-source-to-graph-'));
const region='fixture',sourceDate='2026-01-01',generation='20260101T000000Z-1';
const plan={valid:true,sourceDate,regions:[{id:region,polygon:[[[[4,4],[6,4],[6,6],[4,6],[4,4]]]]}]};
const stationSnapshot=gzipSync(JSON.stringify([{id:'node-44',osm_version:3,lon:5,lat:5.0002,station:'train'}]));
async function specimen(mode) {
 const w=join(dir,mode),raw=join(w,'raw.osm.pbf'),reduced=join(w,'filtered.osm.pbf'),filter=join(w,'filter.txt'),fixture=join(w,'fixture.osm');
 await mkdir(w,{recursive:true});
 let xml=await readFile(fileURLToPath(new URL('./fixtures/station-anchors/served-siding.osm',import.meta.url)),'utf8');
 if(mode==='ambiguous')xml=xml.replace('<tag k="type" v="public_transport"/>','<member type="node" ref="56" role="stop"/><tag k="type" v="public_transport"/>');
 if(mode==='missing')xml=xml.replace('ref="55" role="stop"','ref="59" role="stop"');
 await writeFile(fixture,xml);await writeFile(filter,expressionsFile());
 execFileSync('osmium',['cat',fixture,'-o',raw]);execFileSync('osmium',['tags-filter',raw,'-e',filter,'-o',reduced]);
 const [a,b]=await Promise.all([readFile(raw),readFile(reduced)]);
 const m={schema:1,region,sourceDate,sourceTimestamp:'2026-01-01T00:00:00Z',url:'https://example.invalid/local-only-fixture',sourceMd5:'fixture',pbfBytes:a.length,pbfSha256:sha(a),filteredBytes:b.length,filteredSha256:sha(b),filter:FILTER_HASH,counts:{nodes:7,ways:2,relations:0}};
 const sidecar=await buildRegionalSidecar({raw,reduced,manifest:m});
 await writeFile(join(w,sidecar.descriptor.asset),sidecar.bytes);
 const release=nextIndex(plan,null,[{dir:w,manifest:{...m,anchors:sidecar.descriptor},failed:null}],generation);
 assert.equal(release.uploads.length,2);
 for(const {file,asset} of release.uploads)if(file!==join(w,asset))await copyFile(file,join(w,asset));
 const pbf=join(w,'assembled.osm.pbf'), report=await assemble(release.index,w,pbf);
 const out=join(w,'output'), indexPath=join(w,'index.json'),directory=join(w,'anchor-stage'),planPath=join(directory,'coverage.json');
 const indexName='index-'+release.index.generation+'.json';
 assert.equal(usableIndex([indexName,...release.uploads.map(x=>x.asset).filter(a=>a.startsWith('region-'))],()=>release.index).index,release.index);
 await writeFile(indexPath,JSON.stringify(release.index));
 const mismatched=structuredClone(release.index);
 mismatched.stationAnchorCoveragePlan.regions[0].polygon=null;
 assert.deepEqual(await stageAssemblyInputs(mismatched,join(w,'tampered'),{fetch:()=>assert.fail('tampered plan triggered request')}),{enabled:false,reason:'no-exact-coverage'});
 assert.equal((await stageAssemblyInputs(release.index,join(w,'missing'),{fetch:()=>{throw Error('offline');}})).enabled,false);
 const staged=await stageAssemblyInputs(release.index,directory,{fetch:(asset,dir)=>copyFile(join(w,asset),join(dir,asset))});
 assert.equal(staged.enabled,true);
 await buildExtractStationPoints(pbf,report,out,{anchors:{indexPath,planPath,directory}});
 const snapshot=await readFile(join(out,'stations.json.gz'));
 assert.deepEqual(JSON.parse(gunzipSync(snapshot)).map(x=>[x.id,x.osm_version,x.lon,x.lat]),[['node-44',3,5,5.0002]]);
 const anchorsPath=join(out,'station-track-anchors.json.gz');
 const output=await readFile(anchorsPath).then(data=>({count:JSON.parse(gunzipSync(data)).stations.length,data}),err=>{if(err.code!=='ENOENT')throw err;return {count:0};});
 if(output.count)assert.equal(JSON.parse(gunzipSync(output.data)).stationSha256,sha(snapshot));
 return {output,sidecar,raw,reduced,m,w,release,pbf,report,snapshot};
}
try {
 const pos=await specimen('explicit');
 assert.equal(pos.output.count,1);
 const doc=JSON.parse(gunzipSync(pos.output.data));
 const sameWithAnotherGeneration=gzipSync(JSON.stringify({...doc,assembly:'20260102T000000Z-2'}));
 const anchorIdentity=stationAnchorIdentity(pos.output.data);
 assert.equal(anchorIdentity,stationAnchorIdentity(sameWithAnotherGeneration));
 const releaseIndex=pos.release.index,builder='a'.repeat(64);
 assert.notEqual(inputIdentity(releaseIndex,builder,null),inputIdentity(releaseIndex,builder,null,anchorIdentity));
 const expected={id:'node-44',coordinates:[5,5.0001],stop:'node-55',ways:['way-66']};
 assert.deepEqual(JSON.parse(gunzipSync(pos.output.data)).stations,[expected]);
 const rawOpl=execFileSync('osmium',['cat',pos.raw,'-f','opl']).toString();assert.match(rawOpl,/^r70 /m);
 const reducedOpl=execFileSync('osmium',['cat',pos.reduced,'-f','opl']).toString();assert.doesNotMatch(reducedOpl,/^r70 /m);assert.match(reducedOpl,/^w67 /m);
 // A newer raw relation remains authoritative even when the station node is
 // clipped out of its inventory. Exercise the production raw OPL receipt path
 // for both lifecycle change and complete removal of the stop-area tag.
 for(const mode of ['inactive','retagged','unchanged']){
  const w=join(dir,'clipped-'+mode),raw=join(w,'raw.osm.pbf'),reduced=join(w,'filtered.osm.pbf'),filter=join(w,'filter.txt'),fixture=join(w,'fixture.osm');
  await mkdir(w,{recursive:true});
  let xml=await readFile(fileURLToPath(new URL('./fixtures/station-anchors/served-siding.osm',import.meta.url)),'utf8');
  xml=xml.replace(/  <node id="44"[^\n]*\n/,'').replace('<relation id="70" version="1">','<relation id="70" version="2">');
  if(mode==='inactive')xml=xml.replace('<tag k="public_transport" v="stop_area"/>','<tag k="public_transport" v="stop_area"/><tag k="disused" v="yes"/>');
  if(mode==='retagged')xml=xml.replace('<tag k="public_transport" v="stop_area"/>','<tag k="route" v="train"/>');
  await writeFile(fixture,xml);await writeFile(filter,expressionsFile());
  execFileSync('osmium',['cat',fixture,'-o',raw]);execFileSync('osmium',['tags-filter',raw,'-e',filter,'-o',reduced]);
  const [a,b]=await Promise.all([readFile(raw),readFile(reduced)]);
  const newer={...pos.m,region:'clipped',pbfSha256:sha(a),filteredSha256:sha(b)};
  const sidecar=await buildRegionalSidecar({raw,reduced,manifest:newer});
  assert.equal(sidecar.result.inventory.length,0);
  const entries=[{...pos.m,anchors:pos.sidecar.descriptor},{...newer,anchors:sidecar.descriptor}];
  const merged=mergeRegionalAnchors(entries,new Map([[region,pos.sidecar.bytes],['clipped',sidecar.bytes]]),
    new Map([['node-44',{sourceVersion:3,sourceCoordinates:[5,5.0002],possibleRegions:[region,'clipped']}]]));
  if(mode==='unchanged')assert.equal(merged.anchors.size,1);
  else assert.equal(merged.withheld.get('node-44'),'relation-revision-conflict');
 }
 const wrong=await specimen('ambiguous');assert.equal(wrong.sidecar.result.results[0].state,'ambiguous');assert.equal(wrong.output.count,0);
 const missing=await specimen('missing');assert.equal(missing.sidecar.result.results[0].state,'incomplete');assert.equal(missing.output.count,0);
 const omitted=join(dir,'no-siding.osm.pbf');execFileSync('osmium',['removeid',pos.pbf,'w66','-o',omitted]);
 const noSiding=await buildStationAnchorOutput({index:pos.release.index,plan,report:pos.report,directory:pos.w,assembledPbf:omitted,stationSnapshot:pos.snapshot,proveFinalTracks:requireFinalTrackMembership});
 assert.equal(noSiding.reason,'no-final-track-proof');
 await assert.rejects(buildRegionalSidecar({raw:pos.raw,reduced:pos.reduced,manifest:{...pos.m,pbfSha256:'0'.repeat(64)}}),/hashes disagree/);
 console.log(JSON.stringify({oldFilterLosesStopArea:true,explicitServedSiding:expected,parallelMainNotUsed:true,ambiguousWithheld:true,missingWithheld:true,wrongRawHashRejected:true,missingFinalSidingWithheld:true,proof: 'actual local raw and filtered PBF, official osmium, release-index candidate, real assembly and production station build, exact station snapshot, independent final graph validator'},null,2));
} finally {await rm(dir,{recursive:true,force:true});}

});
