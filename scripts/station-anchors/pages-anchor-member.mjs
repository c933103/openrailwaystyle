// Optional served-track evidence. Keep the canonical station snapshot out of
// Pages, but bind the exact compressed input and output to the chosen generation.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
export const ANCHOR_ENCODED_LIMIT=20*1024*1024;
export const ANCHOR_DECODED_LIMIT=96*1024*1024;
const hex=/^[a-f0-9]{64}$/;
const sha=b=>createHash('sha256').update(b).digest('hex');
export const ANCHOR_FILE='station-track-anchors.json.gz';
export function anchorDescriptor(bytes,{generation,snapshot}={}){
  assert(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=ANCHOR_ENCODED_LIMIT,'Invalid station anchor member size');
  const decoded=gunzipSync(bytes,{maxOutputLength:ANCHOR_DECODED_LIMIT});
  const data=JSON.parse(decoded);
  assert(data.schema===1&&typeof data.assembly==='string'&&data.assembly.length>0&&data.assembly.length<=256
    &&hex.test(data.stationSha256)&&Array.isArray(data.stations)&&data.stations.length>0,'Invalid station anchor member');
  if(generation!==undefined)assert.equal(data.assembly,generation,'Station anchor assembly mismatch');
  if(snapshot!==undefined)assert.equal(data.stationSha256,sha(snapshot),'Station anchor snapshot mismatch');
  return {schema:1,assembly:data.assembly,stationSha256:data.stationSha256,
    sha256:sha(bytes),decodedSHA256:sha(decoded),bytes:bytes.length};
}
export function anchorMemberPath(descriptor){
 assert(descriptor&&Object.keys(descriptor).sort().join(',')==='assembly,bytes,decodedSHA256,schema,sha256,stationSha256'
   &&descriptor.schema===1&&typeof descriptor.assembly==='string'&&descriptor.assembly.length>0&&descriptor.assembly.length<=256
   &&hex.test(descriptor.stationSha256)&&hex.test(descriptor.sha256)&&hex.test(descriptor.decodedSHA256)
   &&Number.isSafeInteger(descriptor.bytes)&&descriptor.bytes>0&&descriptor.bytes<=ANCHOR_ENCODED_LIMIT,'Invalid station anchor descriptor');
 return 'anchors/'+descriptor.sha256+'.json.gz';
}
