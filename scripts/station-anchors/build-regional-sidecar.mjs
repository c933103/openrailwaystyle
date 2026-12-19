import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {parseLine} from '../extract-elements.mjs';
import {projectStationCandidates,stationElements} from '../build-extract-station-points.mjs';
import {stationRecords} from '../station-acquisition.mjs';
import {regionKey} from '../extract-run.mjs';
import {verifyRegionalInputs,sealRegional} from './anchor-binding.mjs';
import {activeTrack,buildServedTrack} from './served-track.mjs';

// Read selected compact OPL without expanding way geometry or retaining all ways.
async function* opl(args,accept,validExit=[0]) {
 const child=spawn('osmium',args,{stdio:['ignore','pipe','inherit']});
 const done=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
 done.catch(()=>{});
 const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
 try {
  for await(const line of lines) {
   if(!line)continue;
   const e=parseLine(line,accept,{geometry:false});
   if(e)yield e;
  }
  const code=await done;
  if(!validExit.includes(code))throw Error('Unable to read station-anchor input ('+code+')');
 } finally {
  lines.close();
  if(child.exitCode===null&&child.signalCode===null)child.kill();
 }
}

export async function buildRegionalSidecar({raw,reduced,manifest}) {
 const authority=await verifyRegionalInputs(manifest,{raw,reduced});
 const candidates=await projectStationCandidates(reduced);
 let records;
 try {
  records=stationRecords((await stationElements(reduced,{candidates:candidates.file})).elements);
 } finally {
  await candidates.remove();
 }
 const dir=await mkdtemp(join(tmpdir(),'regional-station-anchors-'));
 try {
  const ids=join(dir,'stops.txt');
  const readStops=async function*(stops) {
   if(!stops.size)return;
   if([...stops].some(x=>!Number.isSafeInteger(x)||x<=0))throw Error('Bad regional stop ID');
   await writeFile(ids,[...stops].map(x=>'n'+x).join('\n')+'\n');
   yield* opl(['getid','--id-file',ids,raw,'-f','opl','-o','-'],e=>e.type==='node'&&stops.has(e.id),[0,1]);
  };
  const readWays=async function*(stops) {
   if(!stops.size)return;
   for await(const e of opl(['cat','-t','way',reduced,'-f','opl','-o','-'],activeTrack)){
    if(e.nodes.some(id=>stops.has(id)))yield e;
   }
  };
  const areas=opl(['tags-filter','-R',raw,'r/public_transport=stop_area','-f','opl','-o','-'], e=>e.type==='relation');
  const result=await buildServedTrack(records,areas,readStops,readWays);
  const {bytes,sha256}=sealRegional(authority,result);
  return {bytes,descriptor:{asset:`station-anchors-${regionKey(authority.region)}-${sha256.slice(0,12)}.json`,bytes:bytes.length,sha256},result};
 } finally {await rm(dir,{recursive:true,force:true});}
}
