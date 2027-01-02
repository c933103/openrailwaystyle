import {execFile} from 'node:child_process';
import {mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {promisify} from 'node:util';
import {anchorCoverageDigest} from './coverage.mjs';

const hash=/^[a-f0-9]{64}$/;
const regionId=/^[a-z0-9]+(?:[-/][a-z0-9]+)*$/;
const maxAsset=32*1024*1024;
const maxTotal=128*1024*1024;
const maxAssets=64;
const run=promisify(execFile);
// This runs on the same Ubuntu workflow as Osmium; prlimit caps the
// actual asset written, not just the claimed size in its descriptor.
const download=async (asset,directory,bytes,ms) =>
  run('prlimit',[`--fsize=${bytes}`,'--','gh','release','download','osm-extract','--pattern',asset,'--dir',directory],{timeout:ms,killSignal:'SIGKILL'});

export async function stageAssemblyInputs(index,directory,{fetch=download,now=()=>performance.now()}={}) {
  const planPath=join(directory,'coverage.json');
  await mkdir(directory,{recursive:true});
  await rm(planPath,{force:true});
  const plan=index?.stationAnchorCoveragePlan, digest=anchorCoverageDigest(plan);
  if(!digest || index.stationAnchorCoverageSha256!==digest || index.planSourceDate!==plan.sourceDate)
    return {enabled:false,reason:'no-exact-coverage'};
  let budget=maxTotal, fetched=0, attempted=0;
  const started=now();
  for(const [id,entry] of Object.entries(index.regions??{}).sort(([a],[b])=>a.localeCompare(b))){
    const remaining=Math.floor(90_000-(now()-started));
    if(attempted>=maxAssets||remaining<1000)break;
    const a=entry.anchors;
    if(!a||entry.region!==id||!regionId.test(id)||!hash.test(a.sha256??'')||
      a.asset!==`station-anchors-${id.replaceAll('/','--')}-${a.sha256.slice(0,12)}.json`||
      !Number.isSafeInteger(a.bytes)||a.bytes<1||a.bytes>maxAsset||a.bytes>budget)continue;
    attempted++;
    budget-=a.bytes;
    // Missing sidecars degrade confidence, not the normal rail assembly.
    // The station builder itself checks both bytes and regional binding.
    try{await fetch(a.asset,directory,a.bytes,Math.min(20_000,remaining));fetched++;}
    catch{await rm(join(directory,a.asset),{force:true});}
  }
  if(!fetched)return {enabled:false,reason:'no-staged-assets',attempted};
  await writeFile(planPath,JSON.stringify(plan),{flag:'wx'});
  return {enabled:true,attempted,fetched};
}

if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
  const [indexPath,directory]=process.argv.slice(2);
  if(!indexPath||!directory)throw Error('Expected exact assembly index and output directory');
  console.log(JSON.stringify(await stageAssemblyInputs(JSON.parse(await readFile(indexPath,'utf8')),directory)));
}
