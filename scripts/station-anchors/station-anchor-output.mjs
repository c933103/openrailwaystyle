import {createHash} from 'node:crypto';
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync, gzipSync} from 'node:zlib';
import {assembleAnchorIndex} from './assemble-anchor-index.mjs';

const safeName=/^station-anchors-[a-z0-9-]+-[a-f0-9]{12}\.json$/;
const hash=b=>createHash('sha256').update(b).digest('hex');
const cmp=(a,b)=>a<b?-1:a>b?1:0;
const atMost=32*1024*1024;
async function readAsset(dir,name,bound) {
 const fd=await open(join(dir,name),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const s=await fd.stat();
  if(!s.isFile()||s.size!==bound)throw Error('Anchor asset size mismatch');
  const b=Buffer.alloc(bound+1);
  let count=0;
  while(count<b.length){
   const r=await fd.read(b,count,b.length-count,count);
   if(!r.bytesRead)break;
   count+=r.bytesRead;
  }
  if(count!==bound)throw Error('Anchor asset changed during read');
  return b.subarray(0,bound);
 } finally{await fd.close();}
}
// Return an optional data asset tied to the canonical compressed station snapshot.
// Existing station records and default publication are unaffected. A caller must
// pass the final assembled graph verifier; regional confidence alone cannot publish.
export async function buildStationAnchorOutput({index,plan,report,directory,stationSnapshot,assembledPbf,
 proveFinalTracks, loader=readAsset}) {
 if(!index?.generation||index.generation!==report?.index)throw Error('Anchor index does not belong to the rail assembly');
 if(typeof proveFinalTracks!=='function'||!assembledPbf)throw Error('Final rail graph proof is required');
 if(!Buffer.isBuffer(stationSnapshot)||stationSnapshot.length===0)throw Error('Missing canonical station snapshot');
 const records=JSON.parse(gunzipSync(stationSnapshot,{maxOutputLength:96*1024*1024}));
 if(!Array.isArray(records))throw Error('Invalid canonical station snapshot');
 const assets=new Map(), skipped=[];
 let budget=128*1024*1024;
 for(const [id,e] of Object.entries(index.regions??{}).sort(([a],[b])=>cmp(a,b))){
  const a=e.anchors;
  if(!a)continue;
  if(!safeName.test(a.asset??'')||!Number.isInteger(a.bytes)||a.bytes<=0||a.bytes>atMost
    ||typeof a.sha256!=='string'||!/^[a-f0-9]{64}$/.test(a.sha256)||a.bytes>budget) {
    skipped.push(id);continue;
  }
  // Try each bounded local release asset once. Missing/tampered assets may never
  // be replaced with nearest-track guesses.
  budget-=a.bytes;
  try{
   const b=await loader(directory,a.asset,a.bytes);
   if(!Buffer.isBuffer(b)||b.length!==a.bytes||hash(b)!==a.sha256){skipped.push(id);continue;}
   assets.set(id,b);
  }catch{skipped.push(id);}
 }
 const staged=assembleAnchorIndex(index,plan,report,assets,records);
 if(!staged.anchors.size)return {data:null,count:0,skipped,reason:staged.reason??'no-bound-anchors'};
 const verified=await proveFinalTracks(staged,assembledPbf);
 const stations=[];
 for(const [id,a] of [...verified.anchors].sort(([a],[b])=>cmp(a,b))){
  const source=staged.anchors.get(id);
  if(!source||source.sourceVersion!==a.sourceVersion||source.stopId!==a.stopId||source.stopVersion!==a.stopVersion||source.coordinates.some((x,i)=>x!==a.coordinates[i])
   ||!a.railWayIds.length||a.railWayIds.some(w=>!source.railWayIds.includes(w)||source.wayVersions[w]!==a.wayVersions?.[w])) throw Error('Final graph proof changed anchor identity');
  const ways=[...a.railWayIds].sort(cmp);
  stations.push({id,stationVersion:a.sourceVersion,coordinates:a.coordinates,stop:a.stopId,stopVersion:a.stopVersion,
    ways,wayVersions:Object.fromEntries(ways.map(w=>[w,a.wayVersions[w]]))});
 }
 if(!stations.length)return {data:null,count:0,skipped,reason:'no-final-track-proof'};
 const json=JSON.stringify({schema:2,assembly:report.index,stationSha256:hash(stationSnapshot),stations})+'\n';
 return {data:gzipSync(json,{level:6}),count:stations.length,skipped};
}
