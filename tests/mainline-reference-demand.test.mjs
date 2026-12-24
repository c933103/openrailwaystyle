import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {createReferenceReader,decompressReference} from '../styles/mainline-reference.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
function fixture({holdManifest,holdTile,decompress}={}){
 const generation='a'.repeat(24),raw=new Uint8Array([26,0]),tile=gzipSync(raw),key0='0/0/0',key1='1/0/0';
 const index=JSON.stringify({schema:1,complete:true,generation,tiles:[key0,key1].map(key=>({key,bytes:tile.length,sha256:hash(tile)}))});
 const manifest=JSON.stringify({schema:1,complete:true,generation,minzoom:0,maxzoom:6,wayCount:1,license:'ODbL-1.0',
  oldestSource:'2026-10-09T20:00:00Z',newestSource:'2026-10-09T20:00:00Z',sources:Array(8).fill({source:'fixture'}),indexSha256:hash(index)});
 const calls=[],enteredManifest=deferred(),enteredTile=deferred(),root='https://reference.invalid/';
 const reader=createReferenceReader({root,decompress,fetcher:async url=>{
  const path=url.pathname.slice(1);calls.push(path);
  if(path==='manifest.json'){enteredManifest.resolve();if(holdManifest)await holdManifest.promise;return new Response(manifest)}
  if(path.endsWith('index.json'))return new Response(index);
  enteredTile.resolve();if(holdTile)await holdTile.promise;return new Response(tile);
 }});
 return {reader,calls,enteredManifest,enteredTile,raw};
}
// Deterministic bounded negative tests: the held operation is not released
// until the caller must already have settled. The timer is only a test bound.
async function expectAbort(promise,reason){
 let timer;
 try{
  await assert.rejects(Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('obsolete consumer kept waiting')),250)})]),error=>error===reason);
 }finally{clearTimeout(timer)}
}
test('obsolete demand while shared metadata is pending never admits a tile',async()=>{
 const hold=deferred(),f=fixture({holdManifest:hold}),a=new AbortController(),reason=new Error('obsolete camera');
 const obsolete=f.reader.tile('1/0/0',a.signal),retained=f.reader.tile('0/0/0');
 try{
  await f.enteredManifest.promise;
  a.abort(reason);await expectAbort(obsolete,reason);
  assert.deepEqual(f.calls,['manifest.json']);
 }finally{hold.resolve();await Promise.allSettled([obsolete,retained])}
 assert.deepEqual(new Uint8Array(await retained),f.raw);
 assert.equal(f.calls.filter(x=>x.endsWith('/1/0/0.pbf.gz')).length,0,'stale viewport cannot start its physical request after metadata');
 assert.equal(f.calls.filter(x=>x.endsWith('/0/0/0.pbf.gz')).length,1);
});
test('aborted missing coordinate cannot report verified absence from a later metadata generation',async()=>{
 const hold=deferred(),f=fixture({holdManifest:hold}),a=new AbortController(),reason=new Error('retired absence query');
 const obsolete=f.reader.tile('6/31/31',a.signal);
 try{await f.enteredManifest.promise;a.abort(reason);await expectAbort(obsolete,reason)}
 finally{hold.resolve();await Promise.allSettled([obsolete])}
 assert.equal((await f.reader.tile('6/31/31')).byteLength,0);
 assert.equal(f.calls.length,2,'absence remains verified without tile request');
});
test('retained readers and a successor return share one admitted held tile after rapid reversal',async()=>{
 const hold=deferred(),f=fixture({holdTile:hold}),a=new AbortController(),b=new AbortController(),reason=new Error('left camera');
 const obsolete=f.reader.tile('1/0/0',a.signal),retained=f.reader.tile('1/0/0',b.signal);
 let successor;
 try{
  await f.enteredTile.promise;a.abort(reason);await expectAbort(obsolete,reason);
  successor=f.reader.tile('1/0/0');
  assert.equal(f.calls.filter(x=>x.endsWith('.pbf.gz')).length,1);
 }finally{hold.resolve();await Promise.allSettled([obsolete,retained,successor])}
 for(const p of [retained,successor])assert.deepEqual(new Uint8Array(await p),f.raw);
 assert.equal(f.calls.filter(x=>x.endsWith('.pbf.gz')).length,1);
 const aBytes=await retained,bBytes=await successor;assert.notEqual(aBytes,bBytes);
});
test('aborted consumer releases during a stalled decode while a retained read can succeed',async()=>{
 const hold=deferred(),entered=deferred(),f=fixture({decompress:async(data,max)=>{entered.resolve();await hold.promise;return decompressReference(data,max)}});
 const a=new AbortController(),reason=new Error('zoom changed'),obsolete=f.reader.tile('0/0/0',a.signal),retained=f.reader.tile('0/0/0');
 try{await entered.promise;a.abort(reason);await expectAbort(obsolete,reason)}
 finally{hold.resolve();await Promise.allSettled([obsolete,retained])}
 assert.deepEqual(new Uint8Array(await retained),f.raw);assert.equal(f.calls.filter(x=>x.endsWith('.pbf.gz')).length,1);
 assert.deepEqual(new Uint8Array(await f.reader.tile('0/0/0')),f.raw);
});
test('already aborted, cached and absent requests never claim success after cancellation',async()=>{
 const f=fixture(),a=new AbortController(),reason=new Error('already left');a.abort(reason);
 await assert.rejects(f.reader.tile('0/0/0',a.signal),error=>error===reason);assert.equal(f.calls.length,0);
 await f.reader.tile('0/0/0');
 for(const key of ['0/0/0','6/31/31']){
  const b=new AbortController(),pending=f.reader.tile(key,b.signal);b.abort(reason);
  await assert.rejects(pending,error=>error===reason);
 }
 assert.equal(f.calls.length,3);
});

test('all consumers can retire without cancelling a valid admitted read needed by a new zoom return',async()=>{
 const hold=deferred(),entered=deferred(),f=fixture({decompress:async(data,max)=>{entered.resolve();await hold.promise;return decompressReference(data,max)}});
 const controllers=Array.from({length:8},()=>new AbortController()),reason=new Error('all old demand retired');
 const observers=controllers.map(c=>f.reader.tile('1/0/0',c.signal));
 let successor;
 try{
  await entered.promise;controllers.forEach(c=>c.abort(reason));
  await Promise.all(observers.map(p=>expectAbort(p,reason)));
  successor=f.reader.tile('1/0/0');assert.equal(f.calls.filter(x=>x.endsWith('.pbf.gz')).length,1);
 }finally{hold.resolve();await Promise.allSettled([...observers,successor])}
 assert.deepEqual(new Uint8Array(await successor),f.raw);
 assert.equal(f.calls.filter(x=>x.endsWith('.pbf.gz')).length,1);
});
test('a delayed shared decode failure is not swallowed or cached when its obsolete observer has left',async()=>{
 const entered=deferred(),hold=deferred(),failure=new Error('decoder refused corrupt data');
 let attempts=0;
 const f=fixture({decompress:async(data,max)=>{if(++attempts===1){entered.resolve();await hold.promise;throw failure}return decompressReference(data,max)}});
 const a=new AbortController(),reason=new Error('retired'),obsolete=f.reader.tile('0/0/0',a.signal),retained=f.reader.tile('0/0/0');
 try{
  await entered.promise;a.abort(reason);await expectAbort(obsolete,reason);
 }finally{hold.resolve();await Promise.allSettled([obsolete,retained])}
 await assert.rejects(retained,error=>error===failure);
 assert.deepEqual(new Uint8Array(await f.reader.tile('0/0/0')),f.raw);assert.equal(attempts,2);
});
