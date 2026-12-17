# Atlas #588: retained line-geometry layouts

The delayed 13:40 UTC replay compares the geometry layout only, on Node v24.24.0. No production file changed. Baseline main: 0689d079c27b7d13c1b61e8f09c55327e0f439f9. This follows the negative browser result for one typed array per path, not a replacement for that measurement.

| Fixture | Point objects, bytes / ms | Typed array per path, bytes / ms | Layer slab, bytes / ms |
|---|---:|---:|---:|
| 144 × 252 vertices | 4,693,526 / 27.353 | 819,834 / 5.542 | 746,466 / 5.378 |
| 1,536 × 7 vertices | 1,892,595 / 9.157 | 1,263,688 / 2.848 | 417,430 / 1.814 |

Bytes = estimated retained V8 heap plus ArrayBuffer bytes per pair, after forced GC, median across five fresh processes; ms = median of per-process median time for 96 checksums. Buffer backing stores may be in the V8 heap or counted separately. The checksum is not map rendering. All modes agree on coordinates, headers (slab), and checksums, including negative/overextent coordinates; the slab rejects Int32 overflow. Only single-path LineStrings are represented; no multipart/polygons, general feature properties, indexing, decode/convert time, browser paint, projection, or order semantics are measured. The dense pair still costs 73,154 logical units against a cap of 65,536; changing layout alone does not restore admission. Next: extend to multipart without copies and compare actual equal-output Chromium pan/return and fallback alongside retained bytes, against unchanged caps and pending/retry behavior.

```js
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
const mode=process.argv[2], shape=process.argv[3]??'dense';
assert.ok(['objects','packed','slab'].includes(mode));
const cap=65536, n=shape==='dense'?144:1536, length=shape==='dense'?252:7;
const make=(displacement)=>Array.from({length:n},(_,i)=>{
  const path=Array.from({length},(_,j)=>({x:j===0?-4096:((i*37+j*13)%4096)+displacement,y:j===length-1?8192:((i*47+j*17)%4096)}));
  return {id:i+1,extent:4096,type:2,paths:[path]};
});
function pack(tile) {
  return tile.map(f=>({...f,paths:f.paths.map(path=>{
    const pairs=new Int32Array(path.length*2);
    for(let j=0;j<path.length;j++){
      const {x,y}=path[j];
      assert.equal(x,x|0);assert.equal(y,y|0);
      pairs[j*2]=x;pairs[j*2+1]=y;
    }
    return pairs;
  })}));
}
function slab(tile) {
  const offsets=new Uint32Array(tile.length+1);
  let size=0;
  for(let i=0;i<tile.length;i++) {
    assert.equal(tile[i].paths.length,1);
    offsets[i]=size;
    size+=tile[i].paths[0].length;
  }
  offsets[tile.length]=size;
  const xys=new Int32Array(size*2);
  for(let i=0;i<tile.length;i++) {
    const p=tile[i].paths[0], base=offsets[i];
    for(let j=0;j<p.length;j++){
      const {x,y}=p[j];
      if(x!==(x|0)||y!==(y|0))return null;
      const k=(base+j)*2;
      xys[k]=x;xys[k+1]=y;
    }
  }
  return {offsets,xys,headers:tile.map(({id,type,extent})=>({id,type,extent}))};
}
const maybePack=mode==='slab'?slab:mode==='packed'?pack:x=>x;
const ordinary=make(5), candidate=slab(ordinary);
assert.deepEqual(candidate.headers,ordinary.map(({id,type,extent})=>({id,type,extent})));
for(let i=0;i<ordinary.length;i++){
 const p=ordinary[i].paths[0];
 const base=candidate.offsets[i];
 assert.equal(candidate.offsets[i+1]-base,p.length);
 for(let j=0;j<p.length;j++){
   assert.equal(candidate.xys[(base+j)*2],p[j].x);
   assert.equal(candidate.xys[(base+j)*2+1],p[j].y);
 }
}
assert.equal(slab([{id:1,type:2,extent:4096,paths:[[{x:2**32+1,y:-1}]]}]),null);
function checksum(tiles){
  let h=0;
  if(mode==='slab'){
    const {xys:p,offsets}=tiles;
    for(let k=1;k<offsets.length;k++) for(let i=offsets[k-1]*2;i<offsets[k]*2;i+=2)h=(h*33+p[i]*7+p[i+1])|0;
    return h;
  }
  for(const f of tiles)for(const p of f.paths) {
    if(mode==='packed') for(let i=0;i<p.length;i+=2)h=(h*33+p[i]*7+p[i+1])|0;
    else for(const {x,y} of p)h=(h*33+x*7+y)|0;
  }
  return h;
}
function memory(){
  global.gc();global.gc();
  const m=process.memoryUsage();
  return {heap:m.heapUsed,buffers:m.arrayBuffers};
}
// Hold 16 repeated pairs; each replica retains distinct geometries.
const start=memory(), records=[];
for(let i=0;i<16;i++)records.push([maybePack(make(0)),maybePack(make(7))]);
const after=memory();
const logicalPerLayer=1+n*(1+1+length);
assert.ok(logicalPerLayer<cap);
const sums=records[0].map(checksum);
for(const pair of records)assert.deepEqual(pair.map(checksum),sums);
let accumulator=0;
for(let i=0;i<80;i++)accumulator^=checksum(records[i%16][i%2]);
const elapsed=[];
for(let j=0;j<25;j++) {
  const t=performance.now();
  for(let i=0;i<96;i++)accumulator^=checksum(records[(i+j)%16][i%2]);
  elapsed.push(performance.now()-t);
}
elapsed.sort((a,b)=>a-b);
const heap=(after.heap-start.heap)/16,buffers=(after.buffers-start.buffers)/16;
console.log(JSON.stringify({mode,shape,cases:records.length,coordinatesPerLayer:n*length,logicalPerLayer,pairExceedsWorkCap:logicalPerLayer*2>cap,sums,accumulator,heap,buffers,combined:heap+buffers,median96ScansMs:elapsed[12],p95_96ScansMs:elapsed[23],node:process.version}));
```

Run all three modes for each shape in fresh Node processes with `node --expose-gc geometry.mjs MODE SHAPE`, rotating order across five repetitions.

```jsonl
{"mode":"objects","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":4693525.5,"buffers":0,"combined":4693525.5,"median96ScansMs":28.176629999999932,"p95_96ScansMs":30.664770999999973,"node":"v24.24.0"}
{"mode":"packed","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":239226,"buffers":580608,"combined":819834,"median96ScansMs":5.948225999999977,"p95_96ScansMs":6.820933000000025,"node":"v24.24.0"}
{"mode":"slab","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":164698,"buffers":581768,"combined":746466,"median96ScansMs":5.378404999999987,"p95_96ScansMs":7.419335999999987,"node":"v24.24.0"}
{"mode":"slab","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":164698,"buffers":581768,"combined":746466,"median96ScansMs":5.601053000000036,"p95_96ScansMs":6.220828999999981,"node":"v24.24.0"}
{"mode":"packed","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":239226,"buffers":580608,"combined":819834,"median96ScansMs":5.249083999999982,"p95_96ScansMs":5.834538000000009,"node":"v24.24.0"}
{"mode":"objects","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":4693525.5,"buffers":0,"combined":4693525.5,"median96ScansMs":28.412067999999977,"p95_96ScansMs":35.78784500000006,"node":"v24.24.0"}
{"mode":"packed","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":239228,"buffers":580608,"combined":819836,"median96ScansMs":5.769852000000014,"p95_96ScansMs":7.563959000000011,"node":"v24.24.0"}
{"mode":"objects","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":4692834.5,"buffers":0,"combined":4692834.5,"median96ScansMs":26.188104000000067,"p95_96ScansMs":28.17513800000006,"node":"v24.24.0"}
{"mode":"slab","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":164698,"buffers":581768,"combined":746466,"median96ScansMs":5.073585000000037,"p95_96ScansMs":6.356427999999994,"node":"v24.24.0"}
{"mode":"slab","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":164606,"buffers":581768,"combined":746374,"median96ScansMs":5.123639000000026,"p95_96ScansMs":5.775318999999968,"node":"v24.24.0"}
{"mode":"objects","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":4693525.5,"buffers":0,"combined":4693525.5,"median96ScansMs":27.286834999999996,"p95_96ScansMs":29.21186399999999,"node":"v24.24.0"}
{"mode":"packed","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":239226,"buffers":580608,"combined":819834,"median96ScansMs":5.542194999999992,"p95_96ScansMs":5.94997699999999,"node":"v24.24.0"}
{"mode":"objects","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":4693525.5,"buffers":0,"combined":4693525.5,"median96ScansMs":27.35272199999997,"p95_96ScansMs":35.613608,"node":"v24.24.0"}
{"mode":"slab","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":164698,"buffers":581768,"combined":746466,"median96ScansMs":5.446253999999982,"p95_96ScansMs":6.264542000000006,"node":"v24.24.0"}
{"mode":"packed","shape":"dense","cases":16,"coordinatesPerLayer":36288,"logicalPerLayer":36577,"pairExceedsWorkCap":true,"sums":[958495136,-1470498352],"accumulator":0,"heap":239226,"buffers":580608,"combined":819834,"median96ScansMs":5.360949000000005,"p95_96ScansMs":5.833335999999974,"node":"v24.24.0"}
{"mode":"objects","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":1892594.5,"buffers":0,"combined":1892594.5,"median96ScansMs":8.435073999999986,"p95_96ScansMs":12.240808000000015,"node":"v24.24.0"}
{"mode":"packed","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":1263108,"buffers":0,"combined":1263108,"median96ScansMs":2.8480120000000113,"p95_96ScansMs":3.4778209999999774,"node":"v24.24.0"}
{"mode":"slab","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":233200.5,"buffers":184328,"combined":417528.5,"median96ScansMs":2.1580629999999985,"p95_96ScansMs":3.019073999999989,"node":"v24.24.0"}
{"mode":"slab","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":233167.5,"buffers":184328,"combined":417495.5,"median96ScansMs":1.8144770000000108,"p95_96ScansMs":1.9593910000000108,"node":"v24.24.0"}
{"mode":"packed","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":1263744.5,"buffers":0,"combined":1263744.5,"median96ScansMs":2.646184000000005,"p95_96ScansMs":2.9895899999999926,"node":"v24.24.0"}
{"mode":"objects","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":1892475.5,"buffers":0,"combined":1892475.5,"median96ScansMs":8.607367999999951,"p95_96ScansMs":9.945302000000027,"node":"v24.24.0"}
{"mode":"packed","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":1263117,"buffers":0,"combined":1263117,"median96ScansMs":2.800801999999976,"p95_96ScansMs":3.3968909999999823,"node":"v24.24.0"}
{"mode":"objects","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":1892629,"buffers":0,"combined":1892629,"median96ScansMs":9.157359000000042,"p95_96ScansMs":11.18480999999997,"node":"v24.24.0"}
{"mode":"slab","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":232508.5,"buffers":184328,"combined":416836.5,"median96ScansMs":1.7517839999999865,"p95_96ScansMs":1.8907799999999781,"node":"v24.24.0"}
{"mode":"slab","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":232515,"buffers":184328,"combined":416843,"median96ScansMs":1.7578929999999957,"p95_96ScansMs":2.1890999999999963,"node":"v24.24.0"}
{"mode":"objects","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":1892480,"buffers":0,"combined":1892480,"median96ScansMs":9.859395000000006,"p95_96ScansMs":11.68238500000001,"node":"v24.24.0"}
{"mode":"packed","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":1263688,"buffers":0,"combined":1263688,"median96ScansMs":2.8851370000000145,"p95_96ScansMs":3.3407479999999907,"node":"v24.24.0"}
{"mode":"objects","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":1892624,"buffers":0,"combined":1892624,"median96ScansMs":9.753648999999996,"p95_96ScansMs":12.03926100000001,"node":"v24.24.0"}
{"mode":"slab","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":233101.5,"buffers":184328,"combined":417429.5,"median96ScansMs":2.075511000000006,"p95_96ScansMs":2.5769420000000025,"node":"v24.24.0"}
{"mode":"packed","shape":"short","cases":16,"coordinatesPerLayer":10752,"logicalPerLayer":13825,"pairExceedsWorkCap":false,"sums":[1132523520,933712896],"accumulator":0,"heap":1263729,"buffers":0,"combined":1263729,"median96ScansMs":8.150833999999918,"p95_96ScansMs":23.644030999999984,"node":"v24.24.0"}
```
