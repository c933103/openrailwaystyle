import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {compileFunction} from 'node:vm';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {dirname,join} from 'node:path';
const source=await readFile(new URL('../scripts/build-extract-station-points.mjs',import.meta.url),'utf8');
async function run(settings,src=source){
 const body=src.split('export async function buildExtractStationPoints')[1].split('\nif (import.meta.url')[0];
 const files=new Map(),calls=[];
 const bindings={checkAssembly:()=>{},readElements:()=>{},osmiumSubset:()=>{},projectStationCandidates:async()=>({file:'temp',remove:async()=>{}}),
   stationElements:async()=>({elements:[{id:42}],counts:{count:1}}),stationRecords:()=>[{id:'node-42'}],
   stationOverviewData:()=>({archives:new Map(),index:{same:true},manifest:{}}),
   rm:async()=>{},mkdir:async()=>{},writeFile:async(p,b)=>files.set(p,b),dirname,join,gzipSync,
   stationSearchSource:()=>({}),createHash,STATION_SEARCH_SOURCE_FILE:'search-source.json.gz',coversWorld:()=>true,
   requireFinalTrackMembership:()=>{},installStationAnchorOutput:async(...args)=>calls.push(args)};
 const fn=compileFunction('return (async function buildExtractStationPoints'+body+')',Object.keys(bindings))(...Object.values(bindings));
 const report={index:'exact-rail-release'};
 await fn('assembly.osm.pbf',report,'stage',{anchors:settings,now:()=>new Date(0)});
 return {files,calls,report};
}
test('disabled path produces byte-identical canonical station and search output',async()=>{
 const b=await run(undefined);
 assert.equal(b.calls.length,0);
 assert.deepEqual(b.files.get('stage/stations.json.gz'),gzipSync(JSON.stringify([{id:'node-42'}])));
 assert.equal(b.files.has('stage/search-source.json.gz'),true);
});
test('opt-in existing builder passes exact snapshot and assembly to new independent output',async()=>{
 const cfg={indexPath:'release-index.json',planPath:'release-plan.json',directory:'assets'};
 const a=await run(cfg);
 assert.equal(a.calls.length,1);
 const args=a.calls[0];
 assert.deepEqual(args.slice(0,3),['assembly.osm.pbf',a.report,'stage']);
 assert.equal(args[3],a.files.get('stage/stations.json.gz'));
 assert.equal(args[4],cfg);
 assert.equal(typeof args[5].proveFinalTracks,'function');
});
