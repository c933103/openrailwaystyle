import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {readFile} from 'node:fs/promises';
const path=resolve(process.argv[2]);
const dataUrl=pathToFileURL(resolve(path,'han-region-data.mjs')).href;
const {CJKV,CHINESE,INLAND,AREAS}=await import(dataUrl);
const src=await readFile(resolve(path,'han-region.mjs'),'utf8');
const {cellKey}=await import('data:text/javascript;base64,'+Buffer.from(src.replace('./han-region-data.mjs',dataUrl)+'\nexport {cellKey};').toString('base64'));
const lo=[-720,-20], hi=[719,340]; // union of documented wrapped queries, including both latitude endpoints
const CELL=4, PAD=.21, STRIDE=2**20;
let segments=0;
function consider(line,scale) {
 let x=0,y=0,a;
 for(let i=0;i<line.length;i+=2){
   x+=line[i];y+=line[i+1];
   const b=[x/scale,y/scale];
   if(a){
     const south=Math.min(a[1],b[1]),north=Math.max(a[1],b[1]);
     const pad=PAD/Math.cos(Math.min(85,Math.max(Math.abs(south),Math.abs(north))+PAD)*Math.PI/180);
     lo[0]=Math.min(lo[0],Math.floor((Math.min(a[0],b[0])-pad)*CELL));
     hi[0]=Math.max(hi[0],Math.floor((Math.max(a[0],b[0])+pad)*CELL));
     lo[1]=Math.min(lo[1],Math.floor((south-PAD)*CELL));
     hi[1]=Math.max(hi[1],Math.floor((north+PAD)*CELL));
     segments++;
   }
   a=b;
 }
}
for(const [polys,others] of [CJKV,CHINESE,INLAND])
 for(const line of [...polys.map(x=>x[0]),...others]) consider(line,1000);
for(const polys of Object.values(AREAS))
 for(const [line] of polys) consider(line,10000);
assert.ok(hi[1]-lo[1]<STRIDE);
const seen=new Set();
for(let x=lo[0];x<=hi[0];x++)
 for(let y=lo[1];y<=hi[1];y++){
  const key=cellKey(x,y);
  assert.equal(key,x*STRIDE+y);
  assert.ok(Number.isSafeInteger(key)); assert.ok(!seen.has(key)); seen.add(key);
 }
console.log(JSON.stringify({segments,lo,hi,row_span:hi[1]-lo[1],stride:STRIDE,unique_keys:seen.size},null,2));
