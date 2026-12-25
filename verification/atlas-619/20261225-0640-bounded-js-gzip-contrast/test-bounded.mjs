import assert from 'node:assert/strict';
let seed=0x6203beef;function randomBytes(n){return Buffer.from(Array.from({length:n},()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed&255;}));}
import { gzipSync, gunzipSync } from 'node:zlib';
import { decompressReference } from './bounded-js-gzip.mjs';
let passed=0;
for(const plain of [Buffer.alloc(0),Buffer.from('a'),Buffer.from('a repeated string '.repeat(1200)),Buffer.alloc(8*1024**2,17),randomBytes(382173),Buffer.from(Array.from({length:100000},(_,i)=>i%251))]){
 for(const level of [0,1,9]){
  const encoded=gzipSync(plain,{level});if(encoded.length>2*1024**2)continue;
  const actual=Buffer.from(await decompressReference(encoded));
  assert.deepEqual(actual,gunzipSync(encoded));passed++;
 }
}
const a=gzipSync(Buffer.from('strict integrity expected'));
const change=(x,i)=>{const y=Buffer.from(x);y[i]^=1;return y};
const trailer=Buffer.concat([a.subarray(0,-8),Buffer.from([0,0,0]),a.subarray(-8)]);
for(const bytes of [change(a,0),change(a,2),change(a,-8+a.length),change(a,a.length-4),a.subarray(0,-1),trailer,Buffer.concat([a,a]),Buffer.concat([a.subarray(0,10),a.subarray(11)]),Buffer.from([31,139,8,0xe0,...a.subarray(4)])]){
 await assert.rejects(decompressReference(bytes));passed++;
}
await assert.rejects(decompressReference(a,1));passed++;
await assert.rejects(decompressReference(gzipSync(Buffer.alloc(8*1024**2+1))));passed++;
// Deliberately lie about uncompressed size; cap must reject actual output, not just trailer.
const liar=gzipSync(Buffer.alloc(8*1024**2+1));liar.writeUInt32LE(8,liar.length-4);
await assert.rejects(decompressReference(liar,8));passed++;
const named=Buffer.concat([a.subarray(0,3),Buffer.from([8]),a.subarray(4,10),Buffer.from('name\0'),a.subarray(10)]);
assert.deepEqual(Buffer.from(await decompressReference(named)),gunzipSync(named));passed++;
console.log('bounded JS gzip controls passed',passed);
