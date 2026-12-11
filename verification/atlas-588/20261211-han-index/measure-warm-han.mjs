import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const mod=await import(pathToFileURL(resolve(process.argv[2],'han-region.mjs')).href);
let state=0xea195810;
const rand=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/2**32);
const create=(x,y,width,height,n)=>Array.from({length:n},()=>[x+rand()*width,y+rand()*height]);
const tokyo=create(139.75,35.62,.12,.12,800);
const ca=[...create(113.82,22.15,.59,.42,800),...create(120.5,22.4,1.5,2.7,800)];
const pan=create(90,0,65,58,24000);
const workloads=[['local-tokyo-repeat',tokyo],['regional-HK-TW',ca],['high-entropy-pan',pan],['local-tokyo-after-pan',tokyo]];
mod.hanRegion(139.767,35.6802);mod.chineseArea(121.5654,25.033);
let result,count=0;for(let k=0;k<5;k++)for(const [name,points] of workloads){const t=performance.now();for(const [x,y] of points){result=mod.hanRegion(x,y);if(result==='cjkv')count+=mod.chineseArea(x,y).length;else count+=result.length;}const elapsed=performance.now()-t;console.log(JSON.stringify({name,points:points.length,iteration:k,elapsed_ms:+elapsed.toFixed(3),check:count}));}
assert.ok(count>0);
