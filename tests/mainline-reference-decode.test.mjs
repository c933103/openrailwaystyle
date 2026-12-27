import test from 'node:test';import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';import {createHash} from 'node:crypto';
import {createReferenceReader,decompressReference} from '../styles/mainline-reference.mjs';
import {createReferenceDecodePool} from '../styles/reference-decode-pool.mjs';
import {withAssetDeadline} from '../styles/asset-request.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const defer=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve}};
const turn=()=>new Promise(r=>setTimeout(r,0));
const raw=new Uint8Array([26,0]),tile=gzipSync(raw);
function fixture({keys=['0/0/0','1/0/0','1/0/1','1/1/0','1/1/1'],hold,decode,maxActive,decodeTimeout}={}){
 const generation='a'.repeat(24);
 const index=JSON.stringify({schema:1,complete:true,generation,tiles:keys.map(key=>({key,bytes:tile.length,sha256:hash(tile)}))});
 const manifest=JSON.stringify({schema:1,complete:true,generation,license:'ODbL-1.0',minzoom:0,maxzoom:6,
  wayCount:1,oldestSource:'2026-10-09',newestSource:'2026-10-09',sources:Array(8).fill({}),indexSha256:hash(index)});
 const calls=[];let fetching=0,peakFetches=0;const reader=createReferenceReader({root:'https://reference.invalid/',maxActive,decodeTimeout,decompress:decode,fetcher:async url=>{
  const p=url.pathname.slice(1);if(p==='manifest.json')return new Response(manifest);if(p.endsWith('index.json'))return new Response(index);
  const key=p.split('/').slice(-3).join('/').replace('.pbf.gz','');calls.push(key);fetching++;peakFetches=Math.max(peakFetches,fetching);try{if(hold)await hold(key);return new Response(tile)}finally{fetching--;}
 }});
 return {reader,calls,keys,peakFetches:()=>peakFetches};
}
test('stalled shared decode expires, late success cannot contaminate cache, next return retries',async t=>{
 // Drive only the deliberately short test deadline. Native gzip correctness
 // is independently exercised in mainline-gzip-input and mounted browsers.
 t.mock.timers.enable({apis:['setTimeout']});
 const late=defer(),entered=defer();let attempts=0;
 const f=fixture({decodeTimeout:35,decode:async ()=>{
  if(++attempts===1){entered.resolve();await late.promise;return Uint8Array.of(99,98,97).buffer;}
  return raw.slice().buffer;
 }});
 const a=f.reader.tile('0/0/0'),b=f.reader.tile('0/0/0');
 await entered.promise;
 t.mock.timers.tick(34);assert.equal(f.reader.demandStatistics().active,1);
 t.mock.timers.tick(1);
 const settled=await Promise.allSettled([a,b]);assert.ok(settled.every(r=>r.status==='rejected'&&r.reason.name==='TimeoutError'));
 assert.equal(f.reader.statistics().cachedTileBytes,0);assert.equal(f.reader.demandStatistics().active,0);
 assert.deepEqual(new Uint8Array(await f.reader.tile('0/0/0')),raw);
 late.resolve();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(f.reader.statistics().decodedTileBytes,raw.length);assert.equal(attempts,2);
 assert.deepEqual(new Uint8Array(await f.reader.tile('0/0/0')),raw,'late incompatible bytes cannot replace the recovered entry');
});
test('physical admission bounded during rapid pan; obsolete queued unique work never fetches',async()=>{
 const held=defer(),entered=defer();const f=fixture({maxActive:2,hold:async()=>{entered.resolve();await held.promise;}});
 await f.reader.manifest();
 const active=f.keys.slice(0,2).map(k=>f.reader.tile(k));
 await entered.promise;await turn();
 const obsolete=new AbortController(),reason=new Error('pan');
 const retired=f.reader.tile(f.keys[2],obsolete.signal),remaining=f.reader.tile(f.keys[3]);
 const returning=f.reader.tile(f.keys[0]);
 await turn();assert.deepEqual(f.calls,f.keys.slice(0,2),'not-yet-eligible physical reads must not start');assert.deepEqual(f.reader.demandStatistics(),{active:2,peakActive:2,queued:2,pending:4});
 obsolete.abort(reason);await assert.rejects(retired,e=>e===reason);
 assert.equal(f.reader.demandStatistics().queued,1);
 held.resolve();for(const b of await Promise.all([...active,remaining,returning]))assert.deepEqual(new Uint8Array(b),raw);
 assert.deepEqual(f.calls,[f.keys[0],f.keys[1],f.keys[3]]);
 assert.deepEqual(new Uint8Array(await f.reader.tile(f.keys[2])),raw);
 assert.deepEqual(f.reader.demandStatistics(),{active:0,peakActive:2,queued:0,pending:0});
});
test('wide demand under compression cap is queued fairly without rejecting retained keys',async()=>{
 const keys=['0/0/0',...Array.from({length:64},(_,i)=>'3/'+Math.floor(i/8)+'/'+i%8)];
 const f=fixture({keys,maxActive:6,hold:()=>new Promise(r=>setTimeout(r,1))});
 const responses=await Promise.all(keys.map(k=>f.reader.tile(k)));assert.equal(f.calls.length,65);
 assert.ok(responses.every(b=>Buffer.from(b).equals(Buffer.from(raw))));
 assert.ok(f.peakFetches()<=6,'bounded concurrent physical reads');assert.equal(f.reader.demandStatistics().peakActive,6);assert.equal(f.reader.demandStatistics().pending,0);
});
test('worker pool terminates one nonsettling worker, keeps the healthy peer and retries exact bytes',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const workers=[];let calls=0;
 const createWorker=()=>{const worker={terminated:false,terminate(){this.terminated=true;},postMessage(job){calls++;if(calls===1)return;queueMicrotask(()=>this.onmessage({data:{id:job.id,ok:true,value:raw.slice().buffer}}));}};workers.push(worker);return worker;};
 const pool=createReferenceDecodePool({size:2,maxQueued:6,createWorker});
 const bytes=new Uint8Array(tile).buffer,decode=()=>withAssetDeadline(35,s=>pool(bytes,8,s));
 const stalled=decode(),healthy=decode();assert.deepEqual(new Uint8Array(await healthy),raw);
 t.mock.timers.tick(35);await assert.rejects(stalled,e=>e.name==='TimeoutError');assert.equal(workers[0].terminated,true);assert.equal(workers[1].terminated,false);
 assert.deepEqual(new Uint8Array(await decode()),raw);assert.ok(workers.length>=2);assert.equal(bytes.byteLength,tile.length);
});
test('late result from dead worker and wrong job cannot resolve a fresh job',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const workers=[];const pool=createReferenceDecodePool({size:1,maxQueued:2,createWorker:()=>{
  const worker={terminate(){this.dead=true;},postMessage(job){this.job=job;}};workers.push(worker);return worker;
 }});
 const bytes=new Uint8Array(tile).buffer,old=withAssetDeadline(25,s=>pool(bytes,8,s));t.mock.timers.tick(25);await assert.rejects(old,e=>e.name==='TimeoutError');
 const fresh=withAssetDeadline(200,s=>pool(bytes,8,s));const [dead,live]=workers;
 let settled=false;fresh.then(()=>settled=true,()=>settled=true);
 dead.onmessage({data:{id:dead.job.id,ok:true,value:new Uint8Array([99]).buffer}});
 live.onmessage({data:{id:dead.job.id,ok:true,value:new Uint8Array([99]).buffer}});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);
 live.onmessage({data:{id:live.job.id,ok:true,value:raw.slice().buffer}});assert.deepEqual(new Uint8Array(await fresh),raw);
});
test('cancellation between admission reservation and physical request never fetches superseded coordinates',async()=>{
 const f=fixture({maxActive:1}),a=new AbortController(),reason=new Error('view retired between reservation and dispatch');
 await f.reader.manifest();
 const pending=f.reader.tile(f.keys[1],a.signal);
 queueMicrotask(()=>queueMicrotask(()=>a.abort(reason)));
 await assert.rejects(pending,e=>e===reason);
 await turn();
 assert.deepEqual(f.calls,[]); // no physical tile fetch despite reserved next slot
 assert.deepEqual(new Uint8Array(await f.reader.tile(f.keys[1])),raw);
 assert.deepEqual(f.calls,[f.keys[1]]);
});
