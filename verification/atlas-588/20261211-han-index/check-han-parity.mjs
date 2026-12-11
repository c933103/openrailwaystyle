import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
const a=await import(pathToFileURL(resolve(process.argv[2], 'han-region.mjs')).href);
const b=await import(pathToFileURL(resolve(process.argv[3], 'han-region.mjs')).href);
const {INLAND,CJKV,CHINESE,AREAS}=await import(pathToFileURL(resolve(process.argv[2], 'han-region-data.mjs')).href);
let seed=0xb8a624f,count=0;const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
const hash=createHash('sha256');const histogram={};
function check(x,y){for(const key of ['hanRegion','chineseArea']) {
 const av=a[key](x,y),bv=b[key](x,y);assert.equal(bv,av,JSON.stringify({key,x,y}));
 histogram[key+':'+av]=(histogram[key+':'+av]??0)+1;hash.update(av+'\n');
 } count++;
}
for(let i=0;i<15000;i++){check(random()*1080-540,random()*180-90);check(85+random()*75,-5+random()*60);}
for(let i=0;i<3200;i++) {
 const x=70+random()*100,y=-5+random()*90,l=Math.round(x*4)/4,b=Math.round(y*4)/4;
 check(l-1e-7,b-1e-7);check(l+1e-7,b+1e-7);check(l,b);check(l+360,b);
}
function edges(shapes, divisor) {
 for(const line of shapes){let x=0,y=0;for(let j=0;j<line.length;j+=2){x+=line[j];y+=line[j+1];
 if(j%14===0){check(x/divisor,y/divisor);check(x/divisor+.0001,y/divisor-.0001);}}}
}
for(const [polygons,other] of [CJKV,CHINESE,INLAND])edges([...polygons.map(([p])=>p),...other],1000);
for(const shapes of Object.values(AREAS))edges(shapes.map(([p])=>p),10000);
for(const [x,y] of [[139.767,35.6802],[113.5439,22.1987],[114.17,22.32],[121.5654,25.033],[126.98,37.56],[101.69,3.139],[103.82,1.3521],[106.91,47.92],[0,51.5],[180,55],[-180,55],[179.95,52],[-179.95,52],[0,-5],[75,85],[NaN,0],[0,Infinity]])check(x,y);
console.log(JSON.stringify({points:count,comparisons:2*count,result_digest:hash.digest('hex'),histogram},null,2));
