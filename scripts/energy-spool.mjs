// Temporary records for the worldwide candidate. Keep only a sort run
// while writing and one compressed block per run while merging. Equal
// keys follow input order, including across run boundaries.
import {openSync,closeSync,readSync,writeSync,unlinkSync} from 'node:fs';
import {constants,zstdCompressSync,zstdDecompressSync} from 'node:zlib';

function write(fd,bytes) {
  for (let i=0;i<bytes.length;) {
    const n=writeSync(fd,bytes,i,bytes.length-i);
    if (!n) throw new Error('Short write in energy staging file');
    i+=n;
  }
}
function read(fd,cursor,length) {
  if (cursor.pos+length>cursor.end) throw new Error('Invalid energy staging block');
  const data=Buffer.allocUnsafe(length);
  for (let i=0;i<length;) {
    const n=readSync(fd,data,i,length-i,cursor.pos);
    if (!n) throw new Error('Truncated energy staging file');
    cursor.pos+=n;
    i+=n;
  }
  return data;
}
function earlier(a,b) {
  return a.key<b.key || (a.key===b.key && a.ordinal<b.ordinal);
}
function sift(heap,i) {
  for (;;) {
    let child=2*i+1;
    if (child>=heap.length) return;
    if (child+1<heap.length && earlier(heap[child+1],heap[child])) child++;
    if (!earlier(heap[child],heap[i])) return;
    [heap[i],heap[child]]=[heap[child],heap[i]];
    i=child;
  }
}

export class EnergySpool {
  constructor(path,{sort=true,runBytes=16*1024*1024,blockBytes=96*1024}={}) {
    if (![runBytes,blockBytes].every(n=>Number.isSafeInteger(n)&&n>0)) throw new Error('Invalid energy block size');
    this.fd=openSync(path,'wx+',0o600);
    this.path=path;
    this.sort=sort;
    this.runBytes=sort?runBytes:blockBytes;
    this.blockBytes=blockBytes;
    this.runs=[];
    this.buffer=[];
    this.pending=0;
    this.bytes=0;
    this.count=0;
  }
  add(key,value) {
    if (this.sealed || this.fd===undefined) throw new Error('Energy staging file is sealed');
    if (typeof key!=='string'||typeof value!=='string'||/[\n\t]/.test(key)||value.includes('\n'))
      throw new Error('Invalid energy staging record');
    this.buffer.push({key,value});
    this.pending+=key.length+value.length+2;
    this.count++;
    if (this.pending>=this.runBytes || this.buffer.length>=150000) this.flush();
  }
  flush() {
    if (!this.buffer.length) return;
    const start=this.bytes;
    if (this.sort) this.buffer.sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
    let parts=[],length=0;
    const commit=()=>{
      const raw=Buffer.from(parts.join('\n'));
      const packed=zstdCompressSync(raw,{params:{[constants.ZSTD_c_checksumFlag]:1,[constants.ZSTD_c_compressionLevel]:2}});
      const header=Buffer.alloc(8);
      header.writeUInt32LE(packed.length);
      header.writeUInt32LE(raw.length,4);
      write(this.fd,header);
      write(this.fd,packed);
      this.bytes+=8+packed.length;
      parts=[];length=0;
    };
    for (const {key,value} of this.buffer) {
      parts.push(key+'\t'+value);
      length+=key.length+value.length+2;
      if (length>=this.blockBytes) commit();
    }
    if (parts.length) commit();
    if (!this.sort && this.runs.length) this.runs[0].end=this.bytes;
    else this.runs.push({pos:start,end:this.bytes});
    this.pending=0;
    this.buffer=[];
  }
  *rows() {
    if (this.fd===undefined) throw new Error('Closed energy staging file');
    this.flush();
    this.sealed=true;
    const advance=c=>{
      if (c.index===c.lines.length) {
        if (c.pos===c.end) return false;
        const header=read(this.fd,c,8);
        const data=zstdDecompressSync(read(this.fd,c,header.readUInt32LE()),{maxOutputLength:header.readUInt32LE(4)});
        if (data.length!==header.readUInt32LE(4)) throw new Error('Invalid energy block length');
        c.lines=data.toString('utf8').split('\n');c.index=0;
      }
      const line=c.lines[c.index++],cut=line.indexOf('\t');
      if (cut<0) throw new Error('Invalid energy staging record');
      c.key=line.slice(0,cut);c.value=line.slice(cut+1);
      return true;
    };
    const heap=this.runs.map((r,ordinal)=>({...r,ordinal,lines:[],index:0})).filter(advance);
    for (let i=Math.floor(heap.length/2)-1;i>=0;i--) sift(heap,i);
    let count=0;
    while (heap.length) {
      const top=heap[0];
      yield [top.key,top.value];
      count++;
      if (!advance(top)) {
        const last=heap.pop();
        if (heap.length) heap[0]=last;
      }
      sift(heap,0);
    }
    if (count!==this.count) throw new Error('Energy staging record count mismatch');
  }
  close() {
    if (this.fd===undefined) return;
    closeSync(this.fd);
    this.fd=undefined;
    this.buffer=[];this.runs=[];
    unlinkSync(this.path);
  }
}
