// This reader accepts only a verified Atlas generation. An absent index,
// unavailable tile or corrupt payload is an ERROR, never an empty railway.
import {withAssetDeadline,waitForSignal} from './asset-request.mjs?v=20270101-canvas-range-snapshots';

import {decompressReference} from './reference-decode.mjs?v=20270101-canvas-range-snapshots';
import {createReferenceDecodePool} from './reference-decode-pool.mjs?v=20270101-canvas-range-snapshots';
export {decompressReference};

const MAX_INDEX=5461,MAX_COMPRESSED=2*1024**2,MAX_DECODED=8*1024**2;
const generationRE=/^[a-f0-9]{24}$/;
const hashRE=/^[a-f0-9]{64}$/;
const REFERENCE_RETRY_DELAY=200;
function waitForReferenceRetry(signal){
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
  const abort=()=>{clearTimeout(timer);reject(signal.reason)};
  const timer=setTimeout(()=>{
   signal.removeEventListener('abort',abort);
   resolve();
  },REFERENCE_RETRY_DELAY);
  signal.addEventListener('abort',abort,{once:true});
 });
}
export function referenceTileKey(value){
 if(typeof value!=='string'||! /^(0|[1-6])\/(0|[1-9]\d*)\/(0|[1-9]\d*)$/.test(value))return null;
 const [z,x,y]=value.split('/').map(Number);return x<2**z&&y<2**z?value:null;
}
export function validateReferenceManifest(m){
 if(!m||m.schema!==1||m.complete!==true||!generationRE.test(m.generation)||
   m.minzoom!==0||m.maxzoom!==6||m.license!=='ODbL-1.0'||
   !Number.isSafeInteger(m.wayCount)||m.wayCount<1||!hashRE.test(m.indexSha256)||
   !Number.isFinite(Date.parse(m.oldestSource))||!Number.isFinite(Date.parse(m.newestSource))||
   !Array.isArray(m.sources)||m.sources.length!==8)throw Error('OSM reference snapshot missing or incomplete');
 return m;
}
export function validateReferenceIndex(index,manifest){
 if(!index||index.schema!==1||index.complete!==true||index.generation!==manifest.generation||
   !Array.isArray(index.tiles)||index.tiles.length<1||index.tiles.length>MAX_INDEX)
   throw Error('OSM reference index missing or incomplete');
 const entries=new Map();
 for(const t of index.tiles){
  if(!t||!referenceTileKey(t.key)||entries.has(t.key)||!hashRE.test(t.sha256)||
    !Number.isSafeInteger(t.bytes)||t.bytes<1||t.bytes>MAX_COMPRESSED)throw Error('Invalid OSM reference tile index');
  entries.set(t.key,t);
 }
 if(!entries.has('0/0/0'))throw Error('OSM reference has no world tile');
 return entries;
}
async function digest(bytes){
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
}
export function createReferenceReader({root,fetcher=fetch,decompress,timeout=15000,decodeTimeout=15000,maxActive=6,maxCacheBytes=16*1024**2}){
 if(decompress!==undefined&&typeof decompress!=='function')throw Error('Missing bounded reference decompressor');
 if(!Number.isSafeInteger(maxActive)||maxActive<1||maxActive>16)throw Error('Invalid reference concurrency');
 if(!Number.isFinite(decodeTimeout)||decodeTimeout<=0)throw Error('Invalid reference decode deadline');
 // On browsers with native workers, isolate a nonsettling decoder from the UI and healthy peers.
 const decoder=decompress??(typeof Worker==='function'?createReferenceDecodePool({size:2,maxQueued:maxActive}):decompressReference);
 const base=new URL(root),cache=new Map(),retryCache=new Map(),pending=new Map(),queue=[];let metadata,cachedBytes=0,cachedRetryBytes=0,assetRequests=0,assetBytes=0,decodedTileBytes=0,active=0,peakActive=0;
 // A verified immutable compressed tile is still safe after a decoder-only
 // timeout. Keep it inside the existing combined cache budget, never at the
 // expense of an already usable decoded tile. A reader pins one metadata generation.
 function takeRetry(key){
  const bytes=retryCache.get(key);
  if(bytes){retryCache.delete(key);cachedRetryBytes-=bytes.byteLength;}
  return bytes;
 }
 function trimRetry(limit){while(cachedRetryBytes>limit&&retryCache.size)takeRetry(retryCache.keys().next().value);}
 function retainRetry(key,bytes){
  if(bytes.byteLength>maxCacheBytes-cachedBytes)return;
  takeRetry(key);trimRetry(maxCacheBytes-cachedBytes-bytes.byteLength);
  retryCache.set(key,bytes);cachedRetryBytes+=bytes.byteLength;
 }
 // Physical admission happens only for still-needed work. Once admitted,
 // immutable shared reads remain reusable independently of individual callers.
 const needed=job=>[...job.observers].some(observer=>!observer.signal?.aborted);
 const obsolete=()=>new DOMException('Obsolete reference demand','AbortError');
 function retireIfQueued(job){
  if(!job.admitted&&!needed(job)&&pending.get(job.key)===job){
   const i=queue.indexOf(job);if(i!==-1)queue.splice(i,1);
   pending.delete(job.key);job.reject(obsolete());
  }
 }
 function pump(){
  while(active<maxActive&&queue.length){
   const job=queue.shift();
   if(!needed(job)){pending.delete(job.key);job.reject(obsolete());continue;}
   job.admitted=true;active++;peakActive=Math.max(peakActive,active);
   const finish=()=>{active--;if(pending.get(job.key)===job)pending.delete(job.key);pump();};
   Promise.resolve().then(()=>{
    // A view can retire between reserving a slot and dispatching fetch.
    // Check actual surviving demand at the last synchronous admission edge.
    if(!needed(job))throw obsolete();
    return job.load();
   }).then(value=>{finish();job.resolve(value)},error=>{finish();job.reject(error)});
  }
 }
 function enqueue(key,load){
  const job={key,load,observers:new Set(),admitted:false};job.promise=new Promise((resolve,reject)=>{job.resolve=resolve;job.reject=reject});
  // Always observe internal terminal errors, even when everyone retires.
  job.promise.catch(()=>{});pending.set(key,job);queue.push(job);return job;
 }
 async function observe(job,signal){
  const observer={signal};job.observers.add(observer);
  const retire=()=>{job.observers.delete(observer);retireIfQueued(job);};
  signal?.addEventListener('abort',retire,{once:true});pump();
  try{return await waitForSignal(job.promise,signal);}
  finally{signal?.removeEventListener('abort',retire);retire();}
 }
 const boundedDigest=bytes=>withAssetDeadline(decodeTimeout,()=>digest(bytes),'Reference integrity check timed out');
 const boundedDecode=(bytes)=>withAssetDeadline(decodeTimeout,signal=>decoder(bytes,MAX_DECODED,signal),'Reference decode timed out');
 const read=(path,maxBytes)=>withAssetDeadline(timeout,signal=>readBytes(new URL(path,base),maxBytes,signal));
 async function readBytes(url,maxBytes,signal){
  const attempt=()=>{
   signal.throwIfAborted();
   assetRequests++;
   return fetcher(url,{redirect:'error',signal});
  };
  let response=await attempt();
  // A CDN 503 can otherwise leave a visible immutable tile absent. Replay
  // once within the original deadline; don't retry through a server backoff.
  if(response.status===503&&!response.headers.has('retry-after')){
   response.body?.cancel().catch(()=>{});
   await waitForReferenceRetry(signal);
   response=await attempt();
  }
  if(!response.ok){
   response.body?.cancel().catch(()=>{});
   throw Error(`OSM reference asset unavailable (HTTP ${response.status})`);
  }
  const declared=Number(response.headers.get('content-length'));
  if(declared>maxBytes)throw Error('Oversized OSM reference response');
  const chunks=[];let size=0;
  if(response.body){const reader=response.body.getReader();try{while(true){
   const {done,value:chunk}=await reader.read();if(done)break;
   size+=chunk.byteLength;if(size>maxBytes){await reader.cancel();throw Error('Oversized OSM reference response')}
   chunks.push(chunk);
  }}finally{reader.releaseLock()}}
  else{const bytes=new Uint8Array(await response.arrayBuffer());size=bytes.byteLength;chunks.push(bytes)}
  if(size>maxBytes)throw Error('Oversized OSM reference response');
  signal.throwIfAborted();
  assetBytes+=size;
  const result=new Uint8Array(size);let offset=0;for(const c of chunks){result.set(c,offset);offset+=c.byteLength}return result;
 }
 async function loadMetadata(){
  const m=validateReferenceManifest(JSON.parse(new TextDecoder().decode(await read('manifest.json',256*1024))));
  const bytes=await read(`generations/${m.generation}/index.json`,1024*1024);
  if(await boundedDigest(bytes)!==m.indexSha256)throw Error('Changed OSM reference index');
  return {manifest:m,index:validateReferenceIndex(JSON.parse(new TextDecoder().decode(bytes)),m)};
 }
 return {async tile(key,signal){
  if(!referenceTileKey(key))throw Error('Invalid OSM reference tile coordinate');
  signal?.throwIfAborted();
  metadata ||= loadMetadata().catch(error=>{metadata=undefined;throw error});
  const {manifest,index}=await waitForSignal(metadata,signal);
  signal?.throwIfAborted();
  const entry=index.get(key);
  if(!entry)return new ArrayBuffer(0); // Verified absence in complete generation only.
  if(cache.has(key)){const value=cache.get(key);cache.delete(key);cache.set(key,value);return value.slice(0)}
  const job=pending.get(key)??enqueue(key,async()=>{
   let zipped=takeRetry(key);
   if(!zipped){
    zipped=await read(`generations/${manifest.generation}/${key}.pbf.gz`,MAX_COMPRESSED);
    if(zipped.byteLength!==entry.bytes||await boundedDigest(zipped)!==entry.sha256)throw Error('Changed or truncated OSM reference tile');
   }
   let raw;
   try{
    // The built-in worker pool copies the compressed buffer before transfer;
    // an injected decoder must not be able to mutate the retained input.
    raw=await boundedDecode(decompress===undefined?zipped.buffer:zipped.buffer.slice(0));
   }catch(error){
    if(error?.name==='TimeoutError')retainRetry(key,zipped);
    throw error;
   }
   const data=raw instanceof ArrayBuffer?raw:raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength);
   if(data.byteLength>MAX_DECODED||!data.byteLength)throw Error('Invalid decoded OSM reference tile');
   decodedTileBytes+=data.byteLength;
   cache.set(key,data);cachedBytes+=data.byteLength;
   trimRetry(Math.max(0,maxCacheBytes-cachedBytes));
   while(cachedBytes>maxCacheBytes&&cache.size){const oldest=cache.keys().next().value;cachedBytes-=cache.get(oldest).byteLength;cache.delete(oldest)}
   return data;
  });
  const data=await observe(job,signal);signal?.throwIfAborted();return data.slice(0);
 },statistics(){return {assetRequests,assetBytes,decodedTileBytes,cachedTileBytes:cachedBytes,cachedRetryBytes}},
 demandStatistics(){return {active,peakActive,queued:queue.length,pending:pending.size}},
 async manifest(){metadata ||= loadMetadata().catch(error=>{metadata=undefined;throw error});return (await metadata).manifest}};
}
