import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeWithFallback} from '../styles/dem-decode-recovery.mjs';
import {createRetryingAssetLoad} from '../styles/viewport-settle.mjs';
test('local decoded bytes are used unchanged, no RPC',async()=>{
 const controller=new AbortController(),blob=new Blob([1]),value={width:1,height:1,data:new Float32Array([123.5])};
 assert.equal(await decodeWithFallback(blob,'terrarium',controller,async(...args)=>{assert.deepEqual(args,[blob,'terrarium',controller]);return value},()=>assert.fail()),value);
});
test('one alternative after local decode failure, same original blob, encoding and controller',async()=>{
 const controller=new AbortController(),blob=new Blob([1]),value={width:1,height:1,data:new Float32Array([123.5])};
 let calls=0;
 assert.equal(await decodeWithFallback(blob,'terrarium',controller,async()=>{throw Error('decode')},async(...args)=>{calls++;assert.deepEqual(args,[blob,'terrarium',controller]);return value}),value);assert.equal(calls,1);
});
test('cancellation before or during local decoding never starts alternate',async()=>{
 const blob=new Blob([1]);
 for(const early of [true,false]){
  const c=new AbortController();if(early)c.abort();
  await assert.rejects(decodeWithFallback(blob,'terrarium',c,async()=>{c.abort();throw Error('decode')},()=>assert.fail()),{name:'AbortError'});
 }
});
test('double decoder failure is not replaced by elevations',async()=>{
 const a=Error('local'),b=Error('remote');
 await assert.rejects(decodeWithFallback(new Blob([1]),'terrarium',new AbortController(),async()=>{throw a},async()=>{throw b}),error=>{assert.deepEqual(error.errors,[a,b]);return true});
});
test('script retry shares active attempt, retries distinct version-preserving URL, then caches success',async()=>{
 const seen=[],load=createRetryingAssetLoad('https://maps.invalid/vendor/maplibre-contour.js?v=ABC',async url=>{seen.push(url);if(seen.length===1)throw Error('503')});
 const a=load(),b=load();assert.equal(a,b);await assert.rejects(a,/503/);
 await Promise.all([load(),load()]);await load();
 assert.deepEqual(seen,['https://maps.invalid/vendor/maplibre-contour.js?v=ABC','https://maps.invalid/vendor/maplibre-contour.js?v=ABC&retry=1']);
});
