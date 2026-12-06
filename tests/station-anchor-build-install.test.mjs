import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {installStationAnchorOutput,STATION_TRACK_ANCHOR_FILE} from '../scripts/station-anchors/install-station-anchor-output.mjs';
test('assembler hook is opt-in, uses named inputs and does not mutate canonical files',async()=>{
 const root=await mkdtemp(join(tmpdir(),'station-anchor-output-'));
 const p=join(root,'pbf'),indexPath=join(root,'index'),planPath=join(root,'plan'),stationSnapshot=Buffer.from('canonical');
 const filename=join(root,STATION_TRACK_ANCHOR_FILE),canonical=join(root,'stations.json.gz'),report={index:'r'};
 const proveFinalTracks=()=>{};
 const makeData=async x=>{
  assert.deepEqual(x.index,{generation:'r'});assert.deepEqual(x.plan,{valid:true});assert.equal(x.directory,root);
  assert.equal(x.stationSnapshot,stationSnapshot);assert.equal(x.assembledPbf,p);assert.equal(x.proveFinalTracks,proveFinalTracks);
  return {data:Buffer.from('optional data'),count:1};
 };
 try{
  await Promise.all([writeFile(indexPath,'{"generation":"r"}'),writeFile(planPath,'{"valid":true}'),writeFile(canonical,stationSnapshot)]);
  assert.deepEqual(await installStationAnchorOutput(p,report,root,stationSnapshot),{enabled:false,count:0});
  await assert.rejects(readFile(filename),/ENOENT/);
  const settings={indexPath,planPath,directory:root};
  assert.deepEqual(await installStationAnchorOutput(p,report,root,stationSnapshot,settings,{proveFinalTracks,makeData}),{enabled:true,count:1});
  assert.equal(await readFile(filename,'utf8'),'optional data');
  assert.deepEqual(await readFile(canonical),stationSnapshot);
  await installStationAnchorOutput(p,report,root,stationSnapshot,settings,{proveFinalTracks,makeData:async()=>({data:null,reason:'no-final-track-proof'})});
  await assert.rejects(readFile(filename),/ENOENT/);
  assert.deepEqual(await readFile(canonical),stationSnapshot);
 }finally{await rm(root,{recursive:true,force:true});}
});
