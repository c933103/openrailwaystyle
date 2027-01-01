// The producer reads the already verified Atlas release, never public map tiles.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {realpathSync} from 'node:fs';
import {createReadStream,existsSync} from 'node:fs';
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {extractReadiness} from '../extract-rollout.mjs';

const run=(command,...args)=>execFileSync(command,args,{stdio:'inherit'});
const digest=async path=>{
  const hash=createHash('sha256');
  for await(const bytes of createReadStream(path))hash.update(bytes);
  return hash.digest('hex');
};

export function verifiedRegions(index,readiness=extractReadiness) {
  const {ready,reasons}=readiness(index);
  if(!ready)throw Error(reasons.join(', '));
  if(!/^\d{8}T\d{6}Z-[1-9]\d*$/.test(index.generation))throw Error('Invalid generation');
  const seen=new Set();
  const entries=Object.values(index.regions);
  if(!entries.length)throw Error('No regional inputs');
  for(const {asset,sha256} of entries) {
    if(!/^region-[a-z0-9_-]+\.osm\.pbf$/.test(asset)||seen.has(asset)||!/^[a-f0-9]{64}$/.test(sha256))
      throw Error('Invalid regional input');
    seen.add(asset);
  }
  return entries;
}

async function main() {
  const {INDEX_SHA,FILE_SHA,GITHUB_EVENT_NAME}=process.env;
  const bootstrap=GITHUB_EVENT_NAME==='push';
  if(bootstrap) {
    await mkdir('source');
    run(process.execPath,'scripts/extract-release.mjs','load','source/index.json');
  } else if(!/^[a-f0-9]{64}$/.test(INDEX_SHA)||!/^[a-f0-9]{64}$/.test(FILE_SHA)) {
    throw Error('Missing parent assembly hashes');
  }
  const indexSha=await digest('source/index.json');
  if(!bootstrap&&indexSha!==INDEX_SHA)throw Error('Wrong assembly index');
  const index=JSON.parse(await readFile('source/index.json'));
  const entries=verifiedRegions(index);
  // Release these working copies before building the database on a hosted runner.
  const regions=await mkdtemp('rail-regions-');
  try {
    for(const {asset,sha256} of entries) {
      run('gh','release','download','osm-extract','--pattern',asset,'--dir',regions);
      if(await digest(regions+'/'+asset)!==sha256)throw Error('Regional digest mismatch: '+asset);
    }
    delete process.env.GH_TOKEN;
    run(process.execPath,'scripts/assemble-extracts.mjs','source/index.json',regions,'assembled.osm.pbf');
  } finally {
    await rm(regions,{recursive:true,force:true});
  }
  const fileSha=await digest('assembled.osm.pbf');
  if(!bootstrap&&fileSha!==FILE_SHA)throw Error('Wrong assembled extract');
  const report=JSON.parse(await readFile('assembled.osm.pbf.json'));
  if(report.index!==index.generation||report.regions!==entries.length||
     report.missingNodeRefs!==0||report.missingRegions?.length!==0)throw Error('Incomplete assembled extract');
  await writeFile('rail-input.json',JSON.stringify({source:index.generation,regionCount:entries.length,indexSha,fileSha})+'\n');
}

if(process.argv[1]&&existsSync(process.argv[1])&&pathToFileURL(realpathSync(process.argv[1])).href===import.meta.url)await main();
