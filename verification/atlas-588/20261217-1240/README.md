# Atlas #588: decoded cache fit, overlap, and tile replacement

Dec 17, 2026 12:40 UTC. Evidence only. Exact main:
[0689d079c27b](https://github.com/c933103/openrailwaystyle/commit/0689d079c27b7d13c1b61e8f09c55327e0f439f9).
Main blobs: vector cache `e847c71945a39b3949bc82886872045f49f1d86e`,
request planner `54b51cc5726d5ffecf80fee19d9a4e150a2102fc`,
recovery `4c031b17331dceb3b6bc529db53363c1c6ed7028`; the actual mount's
tile disposal calls vector release (main blob `d76679f47087be7591b600ccba345cd888466713`).
Tests use the exact vector/cache and request modules, manually generated MVT
point payloads for lifecycle controls, and a synchronous per-layer demand
oracle for the scratch policy. Not a browser benchmark or a production fix.

| Controlled demand sequence (both layers fit independently; only one fits together) | Stock decodes | Scratch exact-demand decodes |
|---|---|---|
| A, B, B, B (A remains resident but no longer drawn) | A B B | A B |
| A, B+A, A, A (B reads first while A is still demanded) | A B | A B |
| A, B, A, B, A (rapid reversal) | A B B | A B A B A |
| A, A+B, B+A, A+B, B+A (steady overlap) | A B B B B | A B B B B |
| A, B, A, A, A (one-frame excursion) | A B | A B A |
| A, B, B, A, A, A (both poses settle) | A B B A A | A B A |

The scratch policy removes previous-frame protection only from entries absent
from that frame's exact paint plan. It makes the first draw of a sustained new
pose reusable, but adds **two decodes in the rapid reversal** and hurts the
one-frame return. Current/previous protection is not an accidental inefficiency:
the first B in a sustained switch and a brief excursion has the same
observed history. The scratch policy leaves a too-large layer unadmitted and
does not raise the memory cap. **Do not ship it or use a timer alone.** Test
a bounded reuse strategy that does not displace the only warm path (for
example, a representation that fits the two real heavy working sets), with
explicit heap accounting, settled and alternating controls, and actual
frame measurements. Do not prioritize Wasm based on this test.

Independent lifecycle replay retains overlapping canonical requests and
shares immutable vector identity across world copies. A same-coordinate
retry updates ID, name and position even within one source generation; a
later unneeded reply is disposed without a redraw or overwriting the new
payload. A second incomplete result cannot displace the first partial
render; a valid empty result clears the map-side vector data and a new
generation can paint again. The deliberately wrong coordinate-only negative
control returns the old decoded ID/name/position despite the new response.
Any cache retained across wrappers must distinguish accepted payload
identity, not just XYZ or source generation. No WebGL, physical presentation,
native frame timing or deployment result is implied.

## Replay

From the pinned checkout, run these two scripts in a scratch directory
with `styles/flat-vector.mjs` copied as `live-flat-vector.mjs`, sibling
`flat-tile-requests.mjs`, `flat-recovery.mjs`, `rail-provider-recovery.mjs`
and `retry-after.mjs`. Apply the candidate diff using
`patch -o candidate-flat-vector.mjs live-flat-vector.mjs candidate.diff`.
Then run `node admission-replay.mjs` and `node lifecycle-replay.mjs`.
This run used Node 24.24.0, `@mapbox/vector-tile@1.3.1` and `pbf@3.3.0`.
The scripts make no network connections and do not access ORM.

### `candidate.diff`

```diff
--- live-flat-vector.mjs	2026-12-17 21:42:11.038923105 +0900
+++ candidate-flat-vector.mjs	2026-12-17 21:42:11.075550923 +0900
@@ -29,6 +29,14 @@
         frameIdentity=frame;
         previous=current;
         previousUnits=currentUnits;
+        // Scratch only: the renderer must provide an exact, stable demand set.
+        // Do not evict here; only remove protection from provably unused entries.
+        if(typeof frame?.needs === 'function')for(const entry of previous) {
+          if(!frame.needs(entry.layers,entry.name)){
+            previous.delete(entry);
+            previousUnits-=entry.units;
+          }
+        }
         current=new Set();
         currentUnits=0;
       }
```

### `admission-replay.mjs`

```js
import assert from 'node:assert/strict';
import {createFlatVectorLayerCache} from './live-flat-vector.mjs';
import {createFlatVectorLayerCache as createCandidate} from './candidate-flat-vector.mjs';

function candidateAdmissionProbe(create, explicitDemand) {
  const cache = create(20), a = new Map(), b = new Map();
  const reads = [];
  function frame(seq, planned=seq, inspect=false) {
    const token = {needs:(layers,name)=>name==='rail' && planned.includes(layers===a?'A':'B')};
    for(const id of seq){
      const layers=id==='A'?a:b;
      const result=cache.read(layers,'rail',()=>{
        reads.push(id);
        return [{paths:[Array.from({length:9},()=>({x:id==='A'?1:2,y:1}))],properties:{}}];
      },explicitDemand?token:Symbol.for(String(frame.index)));
      assert.equal(result.length,1);
      assert.equal(result[0].paths[0][0].x,id==='A'?1:2);
    }
    if(inspect)cache.read(a,'rail',()=>[{paths:[Array(9).fill({x:0,y:0})],properties:{}}]);
    assert.ok(a.size+b.size<=1,'budget exceeded');
    frame.index++;
  }
  frame.index=0;
  return {frame,reads,cache,a,b};
}

const cases = [
  {seq:['A','B','B','B'],stock:'ABB',next:'AB',kind:'old tile remains loaded but drops out of paint demand'},
  {seq:['A','BA','A','A'],stock:'AB',next:'AB',kind:'B ordered before still-needed A; protect overlap'},
  {seq:['A','B','A','B','A'],stock:'ABB',next:'ABABA',kind:'adversarial single-layer rapid reversal'},
  {seq:['A','AB','BA','AB','BA'],stock:'ABBBB',next:'ABBBB',kind:'steady over-cap overlap; no cache churn'},
  {seq:['A','B','A','A','A'],stock:'AB',next:'ABA',kind:'immediate return then hold'},
  {seq:['A','B','B','A','A','A'],stock:'ABBAA',next:'ABA',kind:'return after both poses settle'},
];
for(const {seq,stock,next,kind} of cases) {
  const s=candidateAdmissionProbe(createFlatVectorLayerCache,false);
  const n=candidateAdmissionProbe(createCandidate,true);
  for(const x of seq){s.frame(x);n.frame(x);}
  console.log(JSON.stringify({kind,seq,stock:s.reads.join(''),demand:n.reads.join('')}));
  assert.equal(s.reads.join(''),stock,kind);
  assert.equal(n.reads.join(''),next,kind);
}
// No background inspector call may retire or push out current paint.
const n=candidateAdmissionProbe(createCandidate,true);
n.frame('A');n.frame('B','B',true);n.frame('B');
assert.deepEqual(n.reads,['A','B']);
assert.equal(n.a.size,0);assert.equal(n.b.size,1);
console.log('Inspector did not evict current B');
for(const create of [createFlatVectorLayerCache,createCandidate]) {
  const cache=create(20), layers=new Map();
  let decodes=0;
  for(let i=0;i<3;i++)cache.read(layers,'big',()=>{
    decodes++;return [{paths:[Array(24).fill({x:1,y:1})],properties:{}}];
  },{needs:()=>true});
  assert.equal(decodes,3);assert.equal(layers.size,0);
}
console.log('Oversized layer still bypasses both policies on all three frames');
```

### `lifecycle-replay.mjs`

```js
import assert from 'node:assert/strict';
import Pbf from 'pbf';
import {createFlatVectorLayerCache, flatVectorTile} from './live-flat-vector.mjs';
import {createFlatTileRequests} from './flat-tile-requests.mjs';

const makeBytes=(id,position)=>{
  const pbf=new Pbf();
  pbf.writeMessage(3,(_layer,p)=>{
    p.writeStringField(1,'rail');
    p.writeMessage(2,(_feature,n)=>{
      n.writeVarintField(1,id);n.writePackedVarint(2,[0,0]);n.writeVarintField(3,1);
      n.writePackedVarint(4,[9,2*position,2*position]);
    },null);
    p.writeStringField(3,'name');
    p.writeMessage(4,(_value,n)=>n.writeStringField(1,'Station '+id),null);
    p.writeVarintField(5,4096);p.writeVarintField(15,2);
  },null);
  return pbf.finish();
};
const settle=()=>new Promise(r=>setImmediate(r));
const rev1={serial:1},rev2={serial:2},rev3={serial:3},rev4={serial:4};
const coord=(key,wrapped=false)=>{
  const canonical={z:13,x:key==='A'?7190:7191,y:3220};
  return {key,canonical,copies:wrapped?[canonical,{...canonical,worldX:canonical.x+8192}]:[canonical]};
};

for(const implement of ['exact','coordinate-only negative control']){
  let now=0;
  const cache=createFlatVectorLayerCache(20), inflight=[], disposed=[], transitions=[];
  const improper=new Map();
  const q=createFlatTileRequests({
    now:()=>now,
    load:req=>new Promise((resolve,reject)=>inflight.push({...req,resolve,reject})),
    dispose:val=>{val.vector.release();disposed.push(val.version);},
    changed:()=>transitions.push('changed'),
  });
  const set=(revision,...tiles)=>q.update(new Map([['s',{revision,tiles}]]));
  const finish=async(idx,id,x,coverage='complete')=>{
    const normal=flatVectorTile(makeBytes(id,x),cache);
    const key=inflight[idx].canonical.x;
    if(!improper.has(key))improper.set(key,normal);
    const vector=implement==='exact'?normal:improper.get(key);
    inflight[idx].resolve({vector,atlasCoverage:coverage,version:id});
    await settle();
  };
  const view=()=>q.snapshot().frame.get('s')??[];
  const identify=(v,token=Symbol())=>v.vector.layer('rail',token).map(f=>[f.id,f.properties.name,f.paths[0][0].x]);
  const expectFeature=(v,id,position)=>assert.deepEqual(identify(v),[[id,'Station '+id,position]]);
  set(rev1,coord('A',true));await settle();await finish(0,11,50,'retryable-partial');
  const first=view()[0];
  assert.strictEqual(first.vector,view()[1].vector);expectFeature(first,11,50);
  set(rev1,coord('A'),coord('B'));await settle();
  assert.strictEqual(inflight.length,2);assert.strictEqual(view()[0].vector,first.vector);
  expectFeature(view()[0],11,50);await finish(1,21,115);
  assert.deepEqual(view().map(v=>v.version),[11,21]);expectFeature(view()[1],21,115);
  // Recheck the same source generation, coordinate and provider identity.
  now=5000;q.retryFailed();await settle();assert.equal(inflight.length,3);
  assert.strictEqual(view()[0].vector,first.vector);
  await finish(2,12,65,'complete');
  assert.deepEqual(view().map(v=>v.version),[12,21]);assert.deepEqual(disposed,[11]);
  if(implement!=='exact'){
    assert.deepEqual(identify(view()[0]),[[11,'Station 11',50]]);
    console.log('Negative control: publishing new tile wrapper with coordinate-only vector retention exposes old ID/name/geometry');
    q.close();continue;
  }
  assert.notStrictEqual(view()[0].vector,first.vector);
  expectFeature(view()[0],12,65);
  // Rapid A/B return keeps overlap and does not let a retired payload revive.
  set(rev1,coord('B'));await settle();assert.deepEqual(view().map(v=>v.version),[21]);
  set(rev1,coord('B'),coord('A'));await settle();assert.equal(inflight.length,4);
  assert.deepEqual(view().map(v=>v.version),[21]);assert.equal(inflight[3].controller.signal.aborted,false);
  set(rev2,coord('A'));await settle();assert.equal(inflight.length,5);
  assert.equal(inflight[3].controller.signal.aborted,true);assert.deepEqual(view(),[]);
  await finish(4,13,70,'retryable-partial');
  const actualThirteen=view()[0];expectFeature(actualThirteen,13,70);
  const changes=transitions.length;await finish(3,99,99);
  assert.equal(transitions.length,changes);assert.strictEqual(view()[0].vector,actualThirteen.vector);
  expectFeature(view()[0],13,70);
  // A retryable response is not promoted over the existing partial.
  now=10000;q.retryFailed();await settle();assert.equal(inflight.length,6);
  await finish(5,14,80,'retryable-partial');expectFeature(view()[0],13,70);
  assert.ok(disposed.includes(14));
  // A valid empty complete replacement must remove old ink, not retain it.
  set(rev3,coord('A'));await settle();assert.deepEqual(view(),[]);
  inflight[6].resolve({vector:flatVectorTile(new Uint8Array(),cache),atlasCoverage:'complete',version:15});
  await settle();assert.deepEqual(identify(view()[0]),[]);
  // Even an empty coordinate cannot keep masking a new generation.
  set(rev4,coord('A'));await settle();await finish(7,16,90);
  expectFeature(view()[0],16,90);q.close();assert.deepEqual(view(),[]);
  assert.deepEqual(disposed,[11,12,21,99,14,13,15,16]);
  console.log('Exact old Canvas: eight MVT responses across four revisions; overlap, wrap, retry acceptance, stale reply, second partial, complete empty, refill and disposal passed.');
}
```

### `results.txt`

```text
{"kind":"old tile remains loaded but drops out of paint demand","seq":["A","B","B","B"],"stock":"ABB","demand":"AB"}
{"kind":"B ordered before still-needed A; protect overlap","seq":["A","BA","A","A"],"stock":"AB","demand":"AB"}
{"kind":"adversarial single-layer rapid reversal","seq":["A","B","A","B","A"],"stock":"ABB","demand":"ABABA"}
{"kind":"steady over-cap overlap; no cache churn","seq":["A","AB","BA","AB","BA"],"stock":"ABBBB","demand":"ABBBB"}
{"kind":"immediate return then hold","seq":["A","B","A","A","A"],"stock":"AB","demand":"ABA"}
{"kind":"return after both poses settle","seq":["A","B","B","A","A","A"],"stock":"ABBAA","demand":"ABA"}
Inspector did not evict current B
Oversized layer still bypasses both policies on all three frames
Exact old Canvas: eight MVT responses across four revisions; overlap, wrap, retry acceptance, stale reply, second partial, complete empty, refill and disposal passed.
Negative control: publishing new tile wrapper with coordinate-only vector retention exposes old ID/name/geometry
```
