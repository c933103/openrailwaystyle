import assert from 'node:assert/strict';
import {test} from 'node:test';
import {gzipSync, crc32} from 'node:zlib';
import {createHash} from 'node:crypto';
function sample(size){
 const out=Buffer.alloc(size);
 for(let i=0;i<size;i+=32)createHash('sha256').update(String(i)).digest().copy(out,i);
 return out;
}
import {decompressReference as decode} from '../scripts/reference-gzip.mjs';

test('worker handles stored, fixed and dynamic blocks, view offsets and the output limit',async()=>{
 for(const plain of [Buffer.alloc(0),Buffer.of(97),Buffer.alloc(8*1024**2,17),sample(131101)]){
  for(const level of [0,1,9]){
   const gzip=gzipSync(plain,{level});
   if(gzip.length>2*1024**2)continue;
   const frame=Buffer.concat([Buffer.alloc(17),gzip,Buffer.alloc(5)]);
   const bytes=new DataView(frame.buffer,frame.byteOffset+17,gzip.length);
   assert.deepEqual(Buffer.from(await decode(bytes)),plain);
  }
 }
});

test('validates optional header fields including FHCRC and bounds',async()=>{
 const plain=Buffer.from('Atlas'), raw=gzipSync(plain);
 const head=Buffer.concat([raw.subarray(0,10),Buffer.from([2,0,10,20,65,0,66,0])]);
 head[3]=30;
 const crc=Buffer.alloc(2);
 crc.writeUInt16LE(crc32(head)&65535);
 const gzip=Buffer.concat([head,crc,raw.subarray(10)]);
 assert.deepEqual(Buffer.from(await decode(gzip)),plain);
 gzip[head.length]^=1;
 await assert.rejects(decode(gzip),/header checksum/);
 gzip.writeUInt16LE(65535,10);
 await assert.rejects(decode(gzip),/Truncated/);
});

test('rejects incorrect checksums, sizes, truncation, trailing bytes and multiple members',async()=>{
 const gzip=gzipSync(Buffer.alloc(60000,12));
 const corrupt=i=>{const x=Buffer.from(gzip);x[i]^=1;return x;};
 const join=(...blocks)=>Buffer.concat(blocks);
 const body=gzip.subarray(0,-8), footer=gzip.subarray(-8);
 for(const bad of [corrupt(0),corrupt(2),corrupt(gzip.length-8),corrupt(gzip.length-4),
   gzip.subarray(0,-1),join(body.subarray(0,-1),footer),join(body,Buffer.of(0),footer),
   join(gzip,gzip),join(gzip,gzipSync(Buffer.alloc(0))),Buffer.alloc(2*1024**2+1)]){
  await assert.rejects(decode(bad));
 }
 await assert.rejects(decode(gzip,59999),/Oversized/);
 const forged=Buffer.from(gzip);
 forged.writeUInt32LE(1,forged.length-4);
 await assert.rejects(decode(forged),/Oversized/);
 for(const cap of [0,-1,NaN,1.5,8*1024**2+1])await assert.rejects(decode(gzip,cap),/cap/);
});
