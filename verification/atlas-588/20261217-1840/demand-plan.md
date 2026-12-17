# #588: plan admission before traversing the Canvas layers

Evidence only; December 17, 18:40 UTC slot. Node 24.24.0, 390×660 camera, original 44 benchmark inputs (gzip SHA-256 `4364792a04cb04415a103a4103414f47283a220182a78d7ffd3558787aa57c3f`). Use the restored [16:40 inputs](../20261217-1640/README.md) and the [17:40 mixed-source replay](../20261217-1740/shared-admission.md). A constant 65,536 modeled units bounds retained decoded content; it is not a byte or heap measure.

The probe ranks previously seen, currently demanded chunks by feature count per unit, with a sweep of source-neutral complete-layer cost thresholds. Demand is enumerated before draw order mutates the shared cache. Under cold-slack admission, new chunks may fill only capacity not already occupied **or promised** to selected chunks. The uncapped-slack negative control threw the budget assertion in both draw orders: admitting unknown chunks against occupancy alone can use space promised to pending reads. The variant with explicit reservations completed both orders. It does not reserve a fixed percentage for stations or change the drawing order.

| Tiles are retired when leaving the footprint | Existing whole-layer, rail / station decodes | 16-feature batches, rail-first | Plan + 8,192-unit small-layer preference + unpromised cold slack, rail-first |
|---|---:|---:|---:|
| Steady z13.1 | 40,418 / 100 | 29,810 / 4,000 | 36,496 / 200 |
| Steady z12.95 | 120,720 / 200 | 83,904 / 8,000 | 94,928 / 400 |
| New east pan and return | 6,671 / 237 | 6,207 / 574 | 7,290 / 421 |
| 12 rapid reversals | 14,384 / 873 | 17,132 / 1,434 | 14,112 / 924 |
| Fractional zoom and detail | 4,723 / 219 | 4,451 / 319 | 4,981 / 319 |

Stations-first with the slack arm: 36,544/100, 94,976/200, 7,417/237, 14,189/873 and 5,029/219 respectively. Without opportunistic cold slack, the corresponding planned decode counts are identical for each tile/frame in both traversal orders. The cheap-layer ordering removes the repeated station churn after the first two steady frames; the slack arm then slightly improves mixed rapid reversals against stock. A wholly new pan/return still costs 11.6% more combined decodes rail-first and the fractional/detail case 7.2% more. Do not deploy this policy or tune the threshold against a single scene. Next measure the per-transition misses and metadata/sort overhead, then mount a renderer with a mixed fixture and verify actual pixels, hit identity, frame/heap and current-demand cancellation. The Node replay models ready tiles, not arrival order, worker code or browser movement.

Each execution checks ordered ID, type, extent, properties and exact paths for 656 frame/tile observations against stock across seven policies (4,592 outputs per order including baseline). The stale-retired payload and new live payload controls remain. No live map, runtime, deployment or WebGL behavior changed.

Apply this exact unified diff to the two files in the prior replay directory (`patch -p1 < probe.diff`); keep the original Camera and dependencies. Then run:
```sh
node mixed.mjs release railway,stations > cold-slack-railway.json
node mixed.mjs release stations,railway > cold-slack-stations.json
sha256sum probe.diff cold-slack-*.json
```

```text
0075075e09ee7d59217c7eb3663d7709ff63f78adfa75ccde10eb4951affaf9b  probe.diff
fed33784c0808c76695e1e4f6c1f9262eaf7fab12371da49775f784faa22b3f2  cold-slack-railway.json
6a531d83f1450f65390f8a1c80f6c767b008ade95a6ecda21835fc806366ee6d  cold-slack-stations.json
```

```diff
--- a/flat-vector.mjs
+++ b/flat-vector.mjs
@@ -9,6 +9,34 @@
     throw new RangeError('Invalid Canvas vector cache budget');
   const lru = new Set();
   let used=0, frameIdentity;
+  const plannedMode = globalThis.admissionPlan === true;
+  let planned = new Set(), unfilled = 0;
+  function prepare(demand) {
+    if (!plannedMode) return;
+    const visible = new Set(demand);
+    // Use actual measured unit costs from the prior appearance. No source quota
+    // and no dependence on paint order. Keep high reuse per unit first.
+    const eligible = [...perTile.values()].flatMap(m=>[...m.values()]).filter(e => visible.has(e.layers) && e.units <= maxUnits);
+    const totals = new Map();
+    const groupKey = e => e.tileKey+" "+e.diagnosticName;
+    for(const e of eligible) totals.set(groupKey(e),(totals.get(groupKey(e))??0)+e.units);
+    const cheap=e=>totals.get(groupKey(e))<=globalThis.wholeThreshold;
+    eligible.sort((a,b)=> (Number(cheap(b))-Number(cheap(a))) || b.featureCount/a.units - a.featureCount/b.units ||
+      Number(b.layers.has(b.name)) - Number(a.layers.has(a.name)) ||
+      a.key.localeCompare(b.key));
+    planned = new Set();
+    let free = maxUnits;
+    for (const e of eligible) if(e.units <= free) {
+      free -= e.units; planned.add(e);
+    }
+    for(const e of lru) {
+      // Metadata lookup below is by tile then layer/chunk.
+      const info = perTile.get(e.layers)?.get(e.name);
+      if(!planned.has(info))drop(e);
+    }
+    unfilled = [...planned].reduce((n,e)=>n+(e.layers.has(e.name)?0:e.units),0);
+  }
+  const perTile = new Map();
   let current=new Set(), previous=new Set(), currentUnits=0, previousUnits=0;
   const markPaint = entry => {
     if(current.has(entry))return;
@@ -24,7 +52,8 @@
     if(previous.delete(entry))previousUnits-=entry.units;
   };
   return {
-    read(layers, name, decode, frame, diagnosticName=name) {
+    prepare,
+    read(layers, name, decode, frame, diagnosticName=name, tileKey="") {
       if(frame!==undefined&&frame!==frameIdentity) {
         frameIdentity=frame;
         previous=current;
@@ -52,9 +81,22 @@
           units += 1 + Math.ceil(key.length/32);
           if (typeof value === 'string') units += Math.ceil(value.length/32);
         }
-        if (units > maxUnits) {if(stats)stats.oversize++;return features;}
+        if (!plannedMode && units > maxUnits) {if(stats)stats.oversize++;return features;}
       }
       if (!features.length || units > maxUnits) return features;
+      if (plannedMode) {
+        let seen = perTile.get(layers);
+        if (!seen) perTile.set(layers,seen = new Map());
+        let meta = seen.get(name);
+        const unknown = !meta;
+        if (!meta) {
+          meta = {layers,name,units,featureCount:features.length,tileKey,diagnosticName,key:tileKey+":"+diagnosticName+":"+seen.size};
+          seen.set(name,meta);
+        }
+        if (!planned.has(meta) && !(globalThis.coldSlack && unknown && used+unfilled+units<=maxUnits)) return features;
+        if (used+units>maxUnits) throw new Error("planned unit budget exceeded");
+        if(planned.has(meta))unfilled-=units;
+      }
       if(used+units>maxUnits) {
         // A repeating draw is an ordered scan, not a series of independent
         // reads. In an over-budget view, strict LRU can evict every resident
@@ -80,6 +122,7 @@
       return features;
     },
     clear(layers) {
+      perTile.delete(layers);
       for (const entry of layers.values()) drop(entry);
     },
   };
@@ -88,12 +131,13 @@
 // Keep native source-layer geometry and properties. Rendering filters and
 // hit testing use the same decoded feature objects as long as they are
 // resident. Consumers own their projected paths and must not modify these.
-export function flatVectorTile(data, cache) {
+export function flatVectorTile(data, cache, tileKey="") {
   const tile = data.byteLength ? new VectorTile(new Pbf(new Uint8Array(data))) : null;
   const cached = new Map(), chunkKeys=new Map();
   const chunkSize=Number(new URLSearchParams(location.search).get('chunk'))||0;
   let retired = false;
   return {
+    cacheDemand:cached,
     layer(name,frame) {
       const layer = Object.hasOwn(tile?.layers ?? {}, name) ? tile.layers[name] : null;
       if (!layer) return [];
@@ -110,13 +154,13 @@
       }
       if (!cache || retired) return decode(0,layer.length);
       if (!chunkSize || layer.length<=chunkSize)
-        return cache.read(cached,name,()=>decode(0,layer.length),frame);
+        return cache.read(cached,name,()=>decode(0,layer.length),frame,name,tileKey);
       let names=chunkKeys.get(name);
       if(!names){names=Array.from({length:Math.ceil(layer.length/chunkSize)},()=>Symbol(name));chunkKeys.set(name,names);}
       const output=new Array(layer.length);
       for(let i=0;i<names.length;i++){
         const from=i*chunkSize,count=Math.min(chunkSize,layer.length-from);
-        const features=cache.read(cached,names[i],()=>decode(from,count),frame,name);
+        const features=cache.read(cached,names[i],()=>decode(from,count),frame,name,tileKey);
         for(let j=0;j<features.length;j++)output[from+j]=features[j];
       }
       return output;
--- a/mixed.mjs
+++ b/mixed.mjs
@@ -22,7 +22,11 @@
 const layers={railway:n,stations:"standard_railway_text_stations"};
 let leases=0;
 let independent=new Map();
-for(const [scene,frames] of scenes)for(const chunk of [0,256,64,16]){
+for(const [scene,frames] of scenes)for(const arm of ["stock","batch","plan","whole1024","whole4096","whole8192","slack8192"]){
+  globalThis.admissionPlan=arm!=='stock'&&arm!=='batch';
+  globalThis.coldSlack=arm.startsWith("slack");
+  globalThis.wholeThreshold=Number(arm.slice(5))||0;
+  const chunk=arm==='stock'?0:16;
   globalThis.location={search:'?chunk='+chunk};
   const cache=createFlatVectorLayerCache();
   const vectors=new Map(), allFrames=[];
@@ -34,8 +38,9 @@
     assert(paths.every(p=>bytes[p]), paths.filter(p=>!bytes[p]).join(','));
     const d={};
     const frame=Symbol();
+    for(const p of paths)if(!vectors.has(p))vectors.set(p,flatVectorTile(buffer(p),cache,p));
+    cache.prepare(paths.map(p=>vectors.get(p).cacheDemand));
     for(const p of paths){
-      if(!vectors.has(p)) vectors.set(p,flatVectorTile(buffer(p),cache));
       globalThis.cacheDiag={};
       const layer=layers[p.split("/")[2]];
       const out=vectors.get(p).layer(layer,frame);
@@ -47,13 +52,15 @@
     }
     allFrames.push(d);
   }
-  (arms[scene]??={})[chunk]=allFrames;
+  (arms[scene]??={})[arm]=allFrames;
 }
-for(const size of [0,256,64,16]){
+for(const [size,planned] of [[0,false],[16,false],[16,true]]){
+ globalThis.admissionPlan=planned;
  globalThis.location={search:'?chunk='+size};
  const cache=createFlatVectorLayerCache();
  const p='/tile/railway/12/3637/1612',q='/tile/railway/12/3638/1612';
- const a=flatVectorTile(buffer(p),cache), initial=hash(a.layer(n,Symbol()));
+ const a=flatVectorTile(buffer(p),cache,p), initial=hash(a.layer(n,Symbol()));
+ if(planned){cache.prepare([a.cacheDemand]); assert.equal(hash(a.layer(n,Symbol())),initial);}
  a.release(); 
  const b=flatVectorTile(buffer(q),cache), want=hash(flatVectorTile(buffer(q)).layer(n));
  assert.notEqual(initial,want);
@@ -62,4 +69,4 @@
  assert.deepEqual(globalThis.cacheDiag,{featureDecodes:{[n]:1552}});
  assert.equal(hash(b.layer(n,Symbol())),want);
 }
-console.log(JSON.stringify({node:process.version,mode,order,leases,orderedOutputsVerified:independent.size*4,arms},null,2));
+console.log(JSON.stringify({node:process.version,mode,order,leases,orderedOutputsVerified:independent.size*7,arms},null,2));
```
