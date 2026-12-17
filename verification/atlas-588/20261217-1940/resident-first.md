# #588: preserve reusable decoded chunks across Canvas frames

Evidence only, Dec 17 19:40 UTC Atlas slot. The fixture is the same 44 archived payloads as the [18:40 demand-plan replay](../20261217-1840/demand-plan.md); repository main was checked at `0689d079c27b7d13c1b61e8f09c55327e0f439f9`. The shared cap is 65,536 modeled content units, not measured heap bytes.

The former ranking could evict decoded chunks that the next frame still needed to reserve space for chunks it had already evicted. Prioritizing currently demanded, already decoded chunks before nonresident chunks improved the measured trade-off. Retired tiles still release their decoded entries. Prioritizing residents only when footprint membership changed did not do as well. Persisting cost descriptors across retirement without resident preference improved one return, but increased rapid reversal decodes to 18,918 / 18,944. The best arm uses no cross-retirement metadata and does not need to hash payloads. It leaves render order unchanged.

Combined rail + station feature decodes, rail-first / stations-first:

| Scenario | Stock | Earlier bounded plan | Resident-first, no retained cost descriptors |
|---|---:|---:|---:|
| Steady z13.1 | 40,518 / 40,518 | 36,696 / 36,644 | 33,810 / 32,874 |
| Steady z12.95 | 120,920 / 120,920 | 95,328 / 95,176 | 91,904 / 89,720 |
| Unseen east and return | 6,908 / 6,908 | 7,711 / 7,654 | 6,466 / 6,486 |
| Twelve rapid reversals | 15,257 / 15,257 | 15,036 / 15,062 | 15,036 / 15,062 |
| Fractional zoom and detail | 4,942 / 4,942 | 5,300 / 5,248 | 4,770 / 4,746 |
| Simulated staggered detail readiness | 3,948 / 3,948 | 3,948 / 3,948 | 3,948 / 3,948 |

9,646 ordered geometry, ID, type, extent and property outputs (4,823 per traversal order, including each stock reference). Controls exercise payload retirement, replacing bytes at the same logical tile key and the retained content budget. The staggered case varies when payloads are available to the decoder; it does not simulate network requests or measure timings.

Next: test whether resident-first crowds out a newly visible, frequently redrawn tile while older tiles remain in view; then measure mounted Canvas pixels, inspection, actual frame time and heap, including planning cost. No deployment, application change, measurement of actual frame speed, or result for WebGL or provider cancellation.

Rebuild the 18:40 probe first, then apply the embedded patch with `patch -p1 < transition.diff`. Run with Node 24.24.0: `node mixed.mjs release railway,stations > final-railway.json` and `node mixed.mjs release stations,railway > final-stations.json`.

```text
0ac9bdf80630062be23d2b00469ff95c08c47429b2de7d9e82b3b3d8184f9cf3  transition.diff
d8958d384392abd219fa2655eee4f3d7b92b23c3703b383a8da12947d44f1a16  final-railway.json
7cba8f753dbf56d69acd0c51816afdc5494807b8edd091f6104d6f7aa5f217e2  final-stations.json
```

```diff
--- a/flat-vector.mjs
+++ b/flat-vector.mjs
@@ -10,10 +10,12 @@
   const lru = new Set();
   let used=0, frameIdentity;
   const plannedMode = globalThis.admissionPlan === true;
-  let planned = new Set(), unfilled = 0;
+  let planned = new Set(), unfilled = 0, lastVisible = new Set();
   function prepare(demand) {
     if (!plannedMode) return;
     const visible = new Set(demand);
+    const transition=visible.size!==lastVisible.size||demand.some(v=>!lastVisible.has(v));
+    lastVisible=visible;
     // Use actual measured unit costs from the prior appearance. No source quota
     // and no dependence on paint order. Keep high reuse per unit first.
     const eligible = [...perTile.values()].flatMap(m=>[...m.values()]).filter(e => visible.has(e.layers) && e.units <= maxUnits);
@@ -21,7 +23,8 @@
     const groupKey = e => e.tileKey+" "+e.diagnosticName;
     for(const e of eligible) totals.set(groupKey(e),(totals.get(groupKey(e))??0)+e.units);
     const cheap=e=>totals.get(groupKey(e))<=globalThis.wholeThreshold;
-    eligible.sort((a,b)=> (Number(cheap(b))-Number(cheap(a))) || b.featureCount/a.units - a.featureCount/b.units ||
+    const resident = (a,b) => Number(b.layers.has(b.name))-Number(a.layers.has(a.name));
+    eligible.sort((a,b)=> ((globalThis.residentFirst==="always" || globalThis.residentFirst==="transition"&&transition) ? resident(a,b):0) || (Number(cheap(b))-Number(cheap(a))) || b.featureCount/a.units - a.featureCount/b.units ||
       Number(b.layers.has(b.name)) - Number(a.layers.has(a.name)) ||
       a.key.localeCompare(b.key));
     planned = new Set();
@@ -37,6 +40,20 @@
     unfilled = [...planned].reduce((n,e)=>n+(e.layers.has(e.name)?0:e.units),0);
   }
   const perTile = new Map();
+  const learned = new Map();
+  const remember = (key, value) => {
+    if(!globalThis.keepMeta || !key) return;
+    learned.delete(key); learned.set(key,value);
+    while(learned.size>globalThis.keepMeta) learned.delete(learned.keys().next().value);
+  };
+  function register(layers,name,diagnosticName,tileKey,byteKey,ordinal) {
+    if(!plannedMode || !byteKey) return;
+    const previous=learned.get(JSON.stringify([byteKey,diagnosticName,ordinal]));
+    if(!previous) return;
+    let rows=perTile.get(layers);
+    if(!rows) perTile.set(layers,rows=new Map());
+    if(!rows.has(name)) rows.set(name,{...previous,layers,name,diagnosticName,tileKey,key:tileKey+":"+diagnosticName+":"+ordinal});
+  }
   let current=new Set(), previous=new Set(), currentUnits=0, previousUnits=0;
   const markPaint = entry => {
     if(current.has(entry))return;
@@ -52,8 +69,8 @@
     if(previous.delete(entry))previousUnits-=entry.units;
   };
   return {
-    prepare,
-    read(layers, name, decode, frame, diagnosticName=name, tileKey="") {
+    prepare, register,
+    read(layers, name, decode, frame, diagnosticName=name, tileKey="", byteKey="", ordinal=0) {
       if(frame!==undefined&&frame!==frameIdentity) {
         frameIdentity=frame;
         previous=current;
@@ -92,7 +109,9 @@
         if (!meta) {
           meta = {layers,name,units,featureCount:features.length,tileKey,diagnosticName,key:tileKey+":"+diagnosticName+":"+seen.size};
           seen.set(name,meta);
+          remember(byteKey && JSON.stringify([byteKey,diagnosticName,ordinal]),{units,featureCount:features.length});
         }
+        if(meta.units!==units || meta.featureCount!==features.length) throw new Error("wrong metadata identity");
         if (!planned.has(meta) && !(globalThis.coldSlack && unknown && used+unfilled+units<=maxUnits)) return features;
         if (used+units>maxUnits) throw new Error("planned unit budget exceeded");
         if(planned.has(meta))unfilled-=units;
@@ -131,13 +150,22 @@
 // Keep native source-layer geometry and properties. Rendering filters and
 // hit testing use the same decoded feature objects as long as they are
 // resident. Consumers own their projected paths and must not modify these.
-export function flatVectorTile(data, cache, tileKey="") {
+export function flatVectorTile(data, cache, tileKey="", byteKey="") {
   const tile = data.byteLength ? new VectorTile(new Pbf(new Uint8Array(data))) : null;
   const cached = new Map(), chunkKeys=new Map();
   const chunkSize=Number(new URLSearchParams(location.search).get('chunk'))||0;
   let retired = false;
   return {
     cacheDemand:cached,
+    prime(name) {
+      if(!byteKey || !globalThis.keepMeta) return;
+      const layer = Object.hasOwn(tile?.layers ?? {}, name) ? tile.layers[name] : null;
+      if(!layer) return;
+      if(!chunkSize || layer.length<=chunkSize) return cache.register(cached,name,name,tileKey,byteKey,0);
+      let keys=chunkKeys.get(name);
+      if(!keys) { keys=Array.from({length:Math.ceil(layer.length/chunkSize)},()=>Symbol(name)); chunkKeys.set(name,keys); }
+      for(let i=0;i<keys.length;i++) cache.register(cached,keys[i],name,tileKey,byteKey,i);
+    },
     layer(name,frame) {
       const layer = Object.hasOwn(tile?.layers ?? {}, name) ? tile.layers[name] : null;
       if (!layer) return [];
@@ -154,13 +182,13 @@
       }
       if (!cache || retired) return decode(0,layer.length);
       if (!chunkSize || layer.length<=chunkSize)
-        return cache.read(cached,name,()=>decode(0,layer.length),frame,name,tileKey);
+        return cache.read(cached,name,()=>decode(0,layer.length),frame,name,tileKey,byteKey,0);
       let names=chunkKeys.get(name);
       if(!names){names=Array.from({length:Math.ceil(layer.length/chunkSize)},()=>Symbol(name));chunkKeys.set(name,names);}
       const output=new Array(layer.length);
       for(let i=0;i<names.length;i++){
         const from=i*chunkSize,count=Math.min(chunkSize,layer.length-from);
-        const features=cache.read(cached,names[i],()=>decode(from,count),frame,name,tileKey);
+        const features=cache.read(cached,names[i],()=>decode(from,count),frame,name,tileKey,byteKey,i);
         for(let j=0;j<features.length;j++)output[from+j]=features[j];
       }
       return output;
--- a/mixed.mjs
+++ b/mixed.mjs
@@ -11,21 +11,26 @@
  ['steady z13.1',Array.from({length:40},(_,i)=>[[center[0]+(i%2?.00075:-.00075),center[1]],13.1])],
  ['steady z12.95',Array.from({length:40},(_,i)=>[[center[0]+(i%2?.00075:-.00075),center[1]],12.95])],
  ['unseen-east and return',[[center,13.1],[east,13.1],[east,13.1],[center,13.1],[center,13.1]]],
+ ['late detail arrivals',[[center,13.1],[center,15.1],[center,15.1],[center,15.1],[center,13.1]]],
  ['rapid reversal',Array.from({length:12},(_,i)=>[i%2?east:center,13.1])],
  ['fractional and detail',[[center,13.1],[center,13.55],[center,15.1],[center,15.1],[center,13.1]]],
 ];
 const buffer=p=>Uint8Array.from(Buffer.from(bytes[p].b64,'base64'));
 const hash=u=>createHash('sha256').update(JSON.stringify(u)).digest('hex');
+const identities=Object.fromEntries(Object.keys(bytes).map(p=>[p,createHash("sha256").update(buffer(p)).digest("hex")]));
 const arms={};
 const mode=process.argv[2] ?? "keep";
 const order=process.argv[3]?.split(",") ?? ["railway","stations"];
 const layers={railway:n,stations:"standard_railway_text_stations"};
 let leases=0;
 let independent=new Map();
-for(const [scene,frames] of scenes)for(const arm of ["stock","batch","plan","whole1024","whole4096","whole8192","slack8192"]){
+for(const [scene,frames] of scenes)for(const arm of ["stock","slack8192","meta512","stable512","resident512","resident0","protect0"]){
   globalThis.admissionPlan=arm!=='stock'&&arm!=='batch';
-  globalThis.coldSlack=arm.startsWith("slack");
-  globalThis.wholeThreshold=Number(arm.slice(5))||0;
+  globalThis.keepMeta=arm.startsWith("meta") ? Number(arm.slice(4)) : 0;
+  if(arm==="stable512"||arm==="resident512") globalThis.keepMeta=512;
+  globalThis.residentFirst=(arm==="resident512"||arm==="resident0")?"always":arm==="stable512"||arm==="protect0"?"transition":"";
+  globalThis.coldSlack=arm!=="stock";
+  globalThis.wholeThreshold=8192;
   const chunk=arm==='stock'?0:16;
   globalThis.location={search:'?chunk='+chunk};
   const cache=createFlatVectorLayerCache();
@@ -33,12 +38,20 @@
   for(const [idx,[c,z]] of frames.entries()){
     const camera=flatCamera({center:c,zoom:z,width:390,height:660});
     const footprint=camera.visibleTiles(Math.floor(z));
-    const paths=order.flatMap(type=>footprint.map(({x,y,z})=>'/tile/'+type+'/'+z+'/'+x+'/'+y));
+    const required=order.flatMap(type=>footprint.map(({x,y,z})=>'/tile/'+type+'/'+z+'/'+x+'/'+y));
+    // Simulate ready payloads reaching the decoder asynchronously, not network timing.
+    const arrivalRank = new Map([...required].sort().map((p,i)=>[p,i]));
+    const paths=scene==="late detail arrivals"&&idx===1 ? required.filter(p=>arrivalRank.get(p)%3===0) :
+      scene==="late detail arrivals"&&idx===2 ? required.filter(p=>arrivalRank.get(p)%3!==2) : required;
     if(mode==='release')for(const [p,tile] of vectors)if(!paths.includes(p)){tile.release();vectors.delete(p);leases++;}
     assert(paths.every(p=>bytes[p]), paths.filter(p=>!bytes[p]).join(','));
     const d={};
     const frame=Symbol();
-    for(const p of paths)if(!vectors.has(p))vectors.set(p,flatVectorTile(buffer(p),cache,p));
+    for(const p of paths)if(!vectors.has(p)){
+      const v=flatVectorTile(buffer(p),cache,p,identities[p]);
+      v.prime(layers[p.split("/")[2]]);
+      vectors.set(p,v);
+    }
     cache.prepare(paths.map(p=>vectors.get(p).cacheDemand));
     for(const p of paths){
       globalThis.cacheDiag={};
@@ -69,4 +82,15 @@
  assert.deepEqual(globalThis.cacheDiag,{featureDecodes:{[n]:1552}});
  assert.equal(hash(b.layer(n,Symbol())),want);
 }
+const p='/tile/railway/12/3637/1612',q='/tile/railway/12/3638/1612';
+assert.notEqual(identities[p],identities[q]);
+globalThis.admissionPlan=true; globalThis.keepMeta=512; globalThis.coldSlack=true;
+globalThis.location={search:'?chunk=16'};
+const cache=createFlatVectorLayerCache();
+const old=flatVectorTile(buffer(p),cache,p,identities[p]);
+old.prime(n); cache.prepare([old.cacheDemand]); const before=hash(old.layer(n,Symbol())); old.release();
+const next=flatVectorTile(buffer(q),cache,p,identities[q]); // same URL, replaced bytes
+next.prime(n); cache.prepare([next.cacheDemand]); const after=hash(next.layer(n,Symbol()));
+assert.notEqual(before,after);
+assert.equal(after,hash(flatVectorTile(buffer(q)).layer(n)));
 console.log(JSON.stringify({node:process.version,mode,order,leases,orderedOutputsVerified:independent.size*7,arms},null,2));
```
