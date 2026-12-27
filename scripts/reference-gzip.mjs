// The reference worker decodes one gzip member off the UI thread. WebKit's
// native stream can stall during simultaneous map rendering and worker reuse.
import { Inflate } from 'fflate';
const table = Uint32Array.from({length:256},(_,n)=>{
 for(let i=0;i<8;i++)n=(n&1)?0xedb88320^(n>>>1):n>>>1;
 return n>>>0;
});
function updateCRC(crc,bytes) {
 for(const v of bytes)crc=table[(crc^v)&255]^(crc>>>8);
 return crc>>>0;
}
export async function decompressReference(data,maxBytes=8*1024**2) {
 if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>8*1024**2)throw Error('Invalid reference decoder cap');
 const bytes=ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):new Uint8Array(data);
 if(bytes.length<20||bytes.length>2*1024**2||bytes[0]!==31||bytes[1]!==139||bytes[2]!==8||(bytes[3]&0xe0))throw Error('Invalid gzip header');
 const flags=bytes[3],end=bytes.length-8,view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 let off=10;
 const need=n=>{if(off+n>end)throw Error('Truncated gzip header')};
 if(flags&4){need(2);const extra=view.getUint16(off,true);off+=2;need(extra);off+=extra;}
 for(const bit of [8,16])if(flags&bit){do{need(1);}while(bytes[off++]!==0);}
 if(flags&2){need(2);if(((updateCRC(0xffffffff,bytes.subarray(0,off))^0xffffffff)&65535)!==view.getUint16(off,true))throw Error('Invalid gzip header checksum');off+=2;}
 const expected=view.getUint32(end+4,true),expectedCRC=view.getUint32(end,true);
 if(expected>maxBytes)throw Error('Oversized decoded OSM reference tile');
 if(off>=end)throw Error('Missing deflate data');
 const out=new Uint8Array(expected);let written=0,crc=0xffffffff;
 const decoder=new Inflate((chunk)=>{
  if(chunk.length>expected-written||chunk.length>maxBytes-written)throw Error('Oversized or inconsistent decoded OSM reference tile');
  out.set(chunk,written);written+=chunk.length;crc=updateCRC(crc,chunk);
 });
 // Small compressed input chunks limit transient decoder output even for
 // hostile expansion; stored transfer cap and strict actual count still apply.
 for(let pos=off;pos<end;pos+=1024) {
   const next=Math.min(end,pos+1024);
   decoder.push(bytes.subarray(pos,next),next===end);
 }
 // Inflate accepts trailing input. The pinned 0.8.3 decoder retains any
 // unconsumed bytes in p, including the final partially used byte when
 // s.p is nonzero. Require a final block and no unfinished Huffman table.
 // Recheck this invariant and the member-boundary tests on upgrades.
 // Reject concatenated gzip members, trailing raw deflate bytes, and truncation.
 if(decoder.s?.f!==1||decoder.s.l!=null||decoder.p?.length!==(decoder.s.p?1:0))throw Error('Incomplete or trailing deflate data');
 if(written!==expected||((crc^0xffffffff)>>>0)!==expectedCRC)throw Error('Gzip length/checksum mismatch');
 return out.buffer;
}
