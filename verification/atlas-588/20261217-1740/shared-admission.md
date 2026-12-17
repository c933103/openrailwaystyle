# Atlas #588: rail and stations compete for the decoded Canvas cache

Evidence only, Dec 17 17:40 UTC slot. From [the exact 16:40 probe and verified restore](../20261217-1640/README.md), rebuilt all 44 tiles under Node 24.24.0. The rebuilt fixture gzip matched the original byte-for-byte (SHA-256 `4364792a04cb04415a103a4103414f47283a220182a78d7ffd3558787aa57c3f`); the original rail-only replay output also matched byte-for-byte (raw JSON `a74023d94ebc7b9f834389f8f77351ec6772734659344ae3042afe7ff1ca14e7`).

The follow-up admits the exact rail and station layer reads under one unchanged 65,536-unit cache; it tests rail-first and station-first order, retaining tile objects or retiring objects exactly when they leave the simulated camera footprint. Ordered geometries, IDs and properties matched the whole-layer baseline in all 10,496 comparisons across arms, sequences and controls. The existing probe's stale-tile read and accepted payload replacement checks also passed. This models completed tile payloads; it does not mount the app, run network arrivals, measure label paint, or establish a frame/heap result.

| Replay, with retirement | Whole layer: rail / station decodes | 16-feature batches: rail / station decodes |
|---|---:|---:|
| z12.95 steady, rail first | 120,720 / 200 | 83,904 / 8,000 |
| z12.95 steady, stations first | 120,720 / 200 | 89,520 / 200 |
| z13.1 steady, rail first | 40,418 / 100 | 29,810 / 4,000 |
| 12 rapid reversals, rail first | 14,384 / 873 | 17,132 / 1,434 |
| 12 rapid reversals, stations first | 14,384 / 873 | 17,209 / 873 |

At the dense near-threshold view, the apparent rail-only gain comes partly at the cost of repeating station decodes. Changing access order illustrates the mechanism, not a proposal to reorder rendering. With rail first, 256-feature batches preserved stations at z12.95 but still elevated station reads at z13.1 (100 → 3,181), and still increased reversal total (15,257 → 18,282). Do not ship chunk size alone or assume retention across a retired view. Next validate demand-aware budget allocation that protects concurrently reused layers and handles tile retirement, then measure exact visual/inspection output and frame/heap in a mounted browser. Standalone Chromium could not start in this executor (process socket denied even with a writable browser config on retry), so no visual or browser speed claims are made.

Save the code below as `mixed.mjs` alongside the 16:40 probe and rebuilt fixture, then run:
```sh
for mode in keep release; do
  for order in railway,stations stations,railway; do
    node mixed.mjs "$mode" "$order" > "$mode-${order%%,*}.json"
  done
done
sha256sum mixed.mjs {keep,release}-{railway,stations}.json
```

Recorded hashes (the browser bundle wasn't executed):
```text
v24.24.0
1a6ec228ecdd1fa3a15a43b200116a43d3dd5df006b705280a13cea942d2921b  check.js
c22b10a00d7d226e54e5b61b177c6f29be9760292dbdc33ca607914a0f1c9e5b  mixed.mjs
1ff2c56fa86c52816d1d980dedad522aafb1bd4a557e839c592b18c85717bfd3  keep-railway.json
2bca92085f17d65dd2f2619d8a3f4dde8a9d50b3693658f4c961d40c053c5986  keep-stations.json
193be29bdcaff6b6876a4b7ac15258fdce924a18493f81fdf2e6104dccc69b17  release-railway.json
b584e6e4f5822ba8475728267a3baa6c77f35ebc0f3ae1c5ff4a8448de35a1e0  release-stations.json
```

```js
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {flatCamera} from './flat-camera.mjs';
import {createFlatVectorLayerCache,flatVectorTile} from './flat-vector.mjs';
const bytes=JSON.parse(gunzipSync(fs.readFileSync('views.json.gz'))).received;
const n='railway_line_high';
const center=[139.703,35.684], east=[139.756,35.684];
const scenes=[
 ['steady z13.1',Array.from({length:40},(_,i)=>[[center[0]+(i%2?.00075:-.00075),center[1]],13.1])],
 ['steady z12.95',Array.from({length:40},(_,i)=>[[center[0]+(i%2?.00075:-.00075),center[1]],12.95])],
 ['unseen-east and return',[[center,13.1],[east,13.1],[east,13.1],[center,13.1],[center,13.1]]],
 ['rapid reversal',Array.from({length:12},(_,i)=>[i%2?east:center,13.1])],
 ['fractional and detail',[[center,13.1],[center,13.55],[center,15.1],[center,15.1],[center,13.1]]],
];
const buffer=p=>Uint8Array.from(Buffer.from(bytes[p].b64,'base64'));
const hash=u=>createHash('sha256').update(JSON.stringify(u)).digest('hex');
const arms={};
const mode=process.argv[2] ?? "keep";
const order=process.argv[3]?.split(",") ?? ["railway","stations"];
const layers={railway:n,stations:"standard_railway_text_stations"};
let leases=0;
let independent=new Map();
for(const [scene,frames] of scenes)for(const chunk of [0,256,64,16]){
  globalThis.location={search:'?chunk='+chunk};
  const cache=createFlatVectorLayerCache();
  const vectors=new Map(), allFrames=[];
  for(const [idx,[c,z]] of frames.entries()){
    const camera=flatCamera({center:c,zoom:z,width:390,height:660});
    const footprint=camera.visibleTiles(Math.floor(z));
    const paths=order.flatMap(type=>footprint.map(({x,y,z})=>'/tile/'+type+'/'+z+'/'+x+'/'+y));
    if(mode==='release')for(const [p,tile] of vectors)if(!paths.includes(p)){tile.release();vectors.delete(p);leases++;}
    assert(paths.every(p=>bytes[p]), paths.filter(p=>!bytes[p]).join(','));
    const d={};
    const frame=Symbol();
    for(const p of paths){
      if(!vectors.has(p)) vectors.set(p,flatVectorTile(buffer(p),cache));
      globalThis.cacheDiag={};
      const layer=layers[p.split("/")[2]];
      const out=vectors.get(p).layer(layer,frame);
      const eligible=out.map(f=>[f.id,f.type,f.extent,f.properties,f.paths]);
      const key=scene+' '+idx+' '+p;
      if(!chunk)independent.set(key,hash(eligible));
      else assert.equal(hash(eligible),independent.get(key),key);
      d[p]={n:out.length,decoded:cacheDiag.featureDecodes?.[layer]??0,...cacheDiag[layer]};
    }
    allFrames.push(d);
  }
  (arms[scene]??={})[chunk]=allFrames;
}
for(const size of [0,256,64,16]){
 globalThis.location={search:'?chunk='+size};
 const cache=createFlatVectorLayerCache();
 const p='/tile/railway/12/3637/1612',q='/tile/railway/12/3638/1612';
 const a=flatVectorTile(buffer(p),cache), initial=hash(a.layer(n,Symbol()));
 a.release(); 
 const b=flatVectorTile(buffer(q),cache), want=hash(flatVectorTile(buffer(q)).layer(n));
 assert.notEqual(initial,want);
 assert.equal(hash(b.layer(n,Symbol())),want);
 globalThis.cacheDiag={}; assert.equal(hash(a.layer(n,Symbol())),initial);
 assert.deepEqual(globalThis.cacheDiag,{featureDecodes:{[n]:1552}});
 assert.equal(hash(b.layer(n,Symbol())),want);
}
console.log(JSON.stringify({node:process.version,mode,order,leases,orderedOutputsVerified:independent.size*4,arms},null,2));
```
