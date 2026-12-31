import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createReferenceReader} from '../styles/mainline-reference.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const never=()=>new Promise(()=>{});
const decode=bytes=>Uint8Array.from(gunzipSync(Buffer.from(bytes)));
const ROOT='https://atlas.invalid/';
const timeout=200;
function fixture(values={'0/0/0':Buffer.from('track-a'),'1/0/0':Buffer.from('track-b'),'1/0/1':Buffer.from('track-c')},generation='a'.repeat(24)){
 const tiles=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,gzipSync(v)]));
 const index=JSON.stringify({schema:1,complete:true,generation,tiles:Object.entries(tiles).map(([key,b])=>({key,bytes:b.length,sha256:sha(b)}))});
 const manifest=JSON.stringify({schema:1,complete:true,generation,minzoom:0,maxzoom:6,license:'ODbL-1.0',wayCount:1,indexSha256:sha(index),oldestSource:'2026-12-01',newestSource:'2026-12-02',sources:new Array(8).fill('fixture')});
 const data=new Map([['manifest.json',manifest],[`generations/${generation}/index.json`,index],...Object.entries(tiles).map(([k,b])=>[`generations/${generation}/${k}.pbf.gz`,b])]);
 const requests=[];return {tiles,values,data,requests,key:k=>`generations/${generation}/${k}.pbf.gz`,fetcher:async url=>{const k=new URL(url).pathname.slice(1);requests.push(k);return data.has(k)?new Response(data.get(k)):new Response('',{status:404})}};
}
const reader=(f,extra)=>createReferenceReader({root:ROOT,fetcher:f.fetcher,decodeTimeout:timeout,...extra});
const times=(f,key)=>f.requests.filter(x=>x===f.key(key)).length;
const isTimeout=e=>e.name==='TimeoutError'&&e.message==='Reference decode timed out';
const assertValue=(v,f,k)=>assert.deepEqual(Buffer.from(v),f.values[k]);
test('a decoder timeout leaves the verified compressed bytes reusable, without weakening the first deadline',async()=>{
 const f=fixture();let calls=0;const r=reader(f,{decompress:b=>++calls===1?never():decode(b)});
 await assert.rejects(r.tile('0/0/0'),isTimeout);assert.equal(times(f,'0/0/0'),1);
 const retained=r.statistics().cachedRetryBytes;
 const [a,b]=await Promise.all([r.tile('0/0/0'),r.tile('0/0/0')]);assertValue(a,f,'0/0/0');assertValue(b,f,'0/0/0');assert.notEqual(a,b);assert.equal(calls,2);assert.equal(times(f,'0/0/0'),1);
 assert.equal(retained,f.tiles['0/0/0'].length);assert.equal(r.statistics().cachedRetryBytes,0);
});
test('a custom timed-out decoder that mutates its input cannot poison a verified retry',async()=>{
 const f=fixture();let calls=0;const r=reader(f,{decompress:b=>{if(++calls===1){new Uint8Array(b).fill(255);return never()}return decode(b)}});
 await assert.rejects(r.tile('0/0/0'),isTimeout);assertValue(await r.tile('0/0/0'),f,'0/0/0');assert.equal(times(f,'0/0/0'),1);
});
test('corrupt response and deterministic decode failure do not populate the timeout cache',async()=>{
 const f=fixture();const k='0/0/0',p=f.key(k);const correct=f.data.get(p);f.data.set(p,Buffer.alloc(correct.length,0));let calls=0;
 const r=reader(f,{decompress:b=>{if(++calls===1)throw Error('bad gzip');return decode(b)}});
 await assert.rejects(r.tile(k),/Changed or truncated/);assert.equal(calls,0);f.data.set(p,correct);
 await assert.rejects(r.tile(k),/bad gzip/);assert.equal(r.statistics().cachedRetryBytes??0,0);assertValue(await r.tile(k),f,k);assert.equal(times(f,k),3);
});
test('oversized retry entries are not retained and zero capacity disables retry storage',async()=>{
 for(const capacity of [0,10]){const f=fixture();let calls=0;const r=reader(f,{maxCacheBytes:capacity,decompress:b=>++calls===1?never():decode(b)});
 await assert.rejects(r.tile('0/0/0'),isTimeout);assert.equal(r.statistics().cachedRetryBytes??0,0);assertValue(await r.tile('0/0/0'),f,'0/0/0');assert.equal(times(f,'0/0/0'),2)}
});
test('timeout cache evicts oldest retry before usable decoded tile, within shared byte cap',async()=>{
 const f=fixture();let first=new Set();const k0='0/0/0',k1='1/0/0',k2='1/0/1';const cap=f.values[k0].length+f.tiles[k1].length;
 const r=reader(f,{maxCacheBytes:cap,decompress:b=>{const a=decode(b),k=Buffer.from(a).toString();if(k!=='track-a'&&!first.has(k)){first.add(k);return never()}return a}});
 assertValue(await r.tile(k0),f,k0);await assert.rejects(r.tile(k1),isTimeout);await assert.rejects(r.tile(k2),isTimeout);
 assert.equal(r.statistics().cachedTileBytes,f.values[k0].length);const retained=r.statistics().cachedRetryBytes??0;
 assert.ok(r.statistics().cachedTileBytes+retained<=cap);assertValue(await r.tile(k0),f,k0);assert.equal(times(f,k0),1);
 assertValue(await r.tile(k2),f,k2);assert.equal(times(f,k2),1);assertValue(await r.tile(k1),f,k1);assert.equal(times(f,k1),2);assert.equal(retained,f.tiles[k2].length);
});
test('successful decoded growth evicts retry bytes before decoded entries',async()=>{
 const f=fixture({'0/0/0':Buffer.alloc(200,1),'1/0/0':Buffer.from('b'),'1/0/1':Buffer.from('c')});let calls=0;const cap=200;
 const r=reader(f,{maxCacheBytes:cap,decompress:b=>{let a=decode(b);if(a.length===1&&++calls===1)return never();return a}});
 await assert.rejects(r.tile('1/0/0'),isTimeout);const retained=r.statistics().cachedRetryBytes??0;assertValue(await r.tile('0/0/0'),f,'0/0/0');
 assert.equal(r.statistics().cachedRetryBytes??0,0);assert.equal(r.statistics().cachedTileBytes,200);assertValue(await r.tile('1/0/0'),f,'1/0/0');assert.equal(times(f,'1/0/0'),2);assert.ok(retained>0);
});
test('separate readers and generation identities never share verified compressed data',async()=>{
 const f=fixture();const a=reader(f,{decompress:never});await assert.rejects(a.tile('0/0/0'),isTimeout);
 const g=fixture({'0/0/0':Buffer.from('different generation')},'b'.repeat(24));const b=reader(g,{decompress:decode});assertValue(await b.tile('0/0/0'),g,'0/0/0');assert.equal(times(g,'0/0/0'),1);
});
