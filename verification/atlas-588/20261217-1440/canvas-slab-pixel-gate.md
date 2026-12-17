# Canvas line geometry slab: pixel and query gate

2026-12-17 14:40 UTC, #588. Stock input is GitHub main’s styles/flat-vector.mjs (blob e847c71945a39b3949bc82886872045f49f1d86e, byte-matched locally). The experimental packed consumer is blob 323cfa9c6a092d1ebfbd84606fc68aeca900f629, reproduced by the patch below. The test uses local synthetic geometries only, with native headless Chromium 156.0.8078.79.

- Across six affine views, DPR 1 and 2, and two paints, the stock renderer and line-only slab produced identical RGBA pixels and identical line/platform visibility. 20 arms were nonblank; four intentionally offscreen controls were blank. Cases include multipart lines, buffered endpoints, zero-length segments, an empty part, clipping at tile edges, dashes, an offset/gap, and a polygon left in the stock representation.
- All line parts in the small eligible set share the same 120-byte backing buffer. The coordinate overflow control retains the stock path. No change to the production cache budget is implied.
- Negative control: packing a polygon that fully encloses the viewport throws TypeError in the experimental consumer; stock and the line-only guard return true. The edge test already understands packed coordinates, but the separate containment fallback directly treats each entry as a point object. The in-viewport edge path would miss this problem. Keep non-line features out until every downstream consumer accepts the new representation and an equivalent containment test passes.
- This is not a full-app pan/zoom benchmark; no decode/admission, retained-memory, frame-time, WebGL/Safari, accelerated device, production, or release claim. Next compare full-app paint/query and frame times with equal features, workload, and tile budgets; retain the object fallback.

Replay: save the exact stock module as live-flat-vector.mjs, apply the patch into packed-flat-vector.mjs (`patch -o packed-flat-vector.mjs live-flat-vector.mjs < packed.diff`), extract the scripts, then run `esbuild probe.mjs --bundle --outfile=probe.js; node run.cjs /path/to/chromium-headless-shell` with the project’s dependencies and Playwright. The page uses no upstream requests.

## packed.diff

```diff
--- live-flat-vector.mjs
+++ packed-flat-vector.mjs
@@ -32,23 +32,27 @@
         current=new Set();
         currentUnits=0;
       }
+      const diag=frame!==undefined&&globalThis.cacheDiag;
+      const stats=diag ? (diag[name]??={hit:0,miss:0,oversize:0,protected:0,kept:0,peakUnits:0}) : null;
       const prior = layers.get(name);
       if (prior) {
+        if(stats)stats.hit++;
         lru.delete(prior);
         lru.add(prior);
         if(frame!==undefined)markPaint(prior);
         return prior.features;
       }
+      if(stats)stats.miss++;
       const features = decode();
       let units = 1;
       for (const feature of features) {
         units++;
-        for (const path of feature.paths) units += 1 + path.length;
+        for (const path of feature.paths) units += 1 + flatPathSize(path,feature.packed);
         for (const [key,value] of Object.entries(feature.properties)) {
           units += 1 + Math.ceil(key.length/32);
           if (typeof value === 'string') units += Math.ceil(value.length/32);
         }
-        if (units > maxUnits) return features;
+        if (units > maxUnits) {if(stats)stats.oversize++;return features;}
       }
       if (!features.length || units > maxUnits) return features;
       if(used+units>maxUnits) {
@@ -60,7 +64,7 @@
         // must not evict a cold entry as a side effect.
         // Check fit before iterating, even if there are many warm entries;
         // a bypass cannot evict a fraction of an insufficient cold set.
-        if(currentUnits+previousUnits+units>maxUnits)return features;
+        if(currentUnits+previousUnits+units>maxUnits){if(stats)stats.protected++;return features;}
         for(const entry of lru) {
           if(current.has(entry)||previous.has(entry))continue;
           drop(entry);
@@ -71,6 +75,7 @@
       layers.set(name,entry);
       lru.add(entry);
       used += units;
+      if(stats){stats.kept++;stats.peakUnits=Math.max(stats.peakUnits,used);}
       if(frame!==undefined)markPaint(entry);
       return features;
     },
@@ -83,7 +88,69 @@
 // Keep native source-layer geometry and properties. Rendering filters and
 // hit testing use the same decoded feature objects as long as they are
 // resident. Consumers own their projected paths and must not modify these.
-export function flatVectorTile(data, cache) {
+// Experimental line-only reader; leave point/polygon and nonstandard command
+// streams on the dependency's path. Start compact, not from materialized Points.
+function loadPackedLine(feature) {
+  const pbf=feature._pbf, start=feature._geometry;
+  if(!pbf||!Number.isSafeInteger(start)||start<0||start>=pbf.length)return null;
+  pbf.pos=start;
+  try {
+    const bytes=pbf.readVarint(), end=pbf.pos+bytes, paths=[];
+    if(!Number.isSafeInteger(end)||end>pbf.length)return null;
+    let path, x=0, y=0;
+    while(pbf.pos<end){
+      const header=pbf.readVarint(), op=header&7, n=header>>>3;
+      if(header>0x7fffffff||n===0||n>(end-pbf.pos)/2||
+         (op!==1&&op!==2)||(op===2&&!path))return null;
+      for(let i=0;i<n;i++){
+        x+=pbf.readSVarint(); y+=pbf.readSVarint();
+        if(pbf.pos>end||!Number.isSafeInteger(x)||!Number.isSafeInteger(y))return null;
+        if(op===1){path=[];paths.push(path);}
+        path.push(x,y);
+      }
+    }
+    return paths;
+  } catch {
+    return null;
+  }
+}
+// Exact allocation for typical MVT line (MoveTo(1), LineTo(n));
+// less common geometries fall back to the general scalar decoder.
+function loadPackedInt32Line(feature) {
+  const pbf=feature._pbf, start=feature._geometry;
+  if(!pbf||!Number.isSafeInteger(start)||start<0||start>=pbf.length)return null;
+  pbf.pos=start;
+  try{
+    const bytes=pbf.readVarint(), end=pbf.pos+bytes, paths=[];
+    if(!Number.isSafeInteger(end)||end>pbf.length)return null;
+    let x=0,y=0;
+    while(pbf.pos<end){
+      if(pbf.readVarint()!==9)return null;
+      x+=pbf.readSVarint(); y+=pbf.readSVarint();
+      const header=pbf.readVarint(), n=header>>>3;
+      if((header&7)!==2||header>0x7fffffff||!n||n>(end-pbf.pos)/2||Math.max(x,y)>2147483647||Math.min(x,y)<-2147483648)return null;
+      const path=new Int32Array(2+2*n);
+      path[0]=x;path[1]=y;
+      for(let i=2;i<path.length;i+=2){
+        x+=pbf.readSVarint(); y+=pbf.readSVarint();
+        if(pbf.pos>end||Math.max(x,y)>2147483647||Math.min(x,y)<-2147483648)return null;
+        path[i]=x;path[i+1]=y;
+      }
+      paths.push(path);
+    }
+    return paths;
+  }catch{return null;}
+}
+export const flatPathSize=(path,packed)=>packed?path.length/2:path.length;
+export const flatPathX=(path,i,packed)=>packed?path[2*i]:path[i].x;
+export const flatPathY=(path,i,packed)=>packed?path[2*i+1]:path[i].y;
+export function mapFlatPath(path,packed,project){
+  if(!packed)return path.map(({x,y})=>project(x,y));
+  const result=new Array(path.length/2);
+  for(let i=0;i<result.length;i++)result[i]=project(path[2*i],path[2*i+1]);
+  return result;
+}
+export function flatVectorTile(data, cache, compact=false) {
   const tile = data.byteLength ? new VectorTile(new Pbf(new Uint8Array(data))) : null;
   const cached = new Map();
   let retired = false;
@@ -93,8 +160,9 @@
       if (!layer) return [];
       const decode = () => Array.from({length: layer.length}, (_, index) => {
         const feature = layer.feature(index);
+        const paths=compact&&feature.type===2?(compact==='typed'?loadPackedInt32Line(feature):null)??loadPackedLine(feature):null;
         return {id: feature.id, type: feature.type, properties: feature.properties,
-          extent: feature.extent, paths: feature.loadGeometry()};
+          extent: feature.extent, ...(paths?{paths,packed:true}:{paths:feature.loadGeometry()})};
       });
       return cache && !retired ? cache.read(cached,name,decode,frame) : decode();
     },
@@ -147,9 +215,10 @@
 export function flatLineIntersectsViewport(camera,tile,feature,padding=0) {
   if(feature.type!==2&&feature.type!==3)return false;
   const [a,b,c,d,tx,ty]=camera.tileTransform(tile),extent=feature.extent;
-  for(const path of feature.paths)for(let i=1;i<path.length;i++) {
-    const x=path[i-1].x/extent,y=path[i-1].y/extent;
-    const dx=path[i].x/extent-x,dy=path[i].y/extent-y;
+  const {packed}=feature;
+  for(const path of feature.paths)for(let i=1;i<flatPathSize(path,packed);i++) {
+    const x=flatPathX(path,i-1,packed)/extent,y=flatPathY(path,i-1,packed)/extent;
+    const dx=flatPathX(path,i,packed)/extent-x,dy=flatPathY(path,i,packed)/extent-y;
     if(!dx&&!dy)continue;
     const tileSpan=clipSegment(x,y,dx,dy,0,0,1,1);
     if(!tileSpan)continue;
@@ -244,7 +313,7 @@
     if (feature.type !== expected && !(type === 'line' && feature.type === 3)) return 0;
     const {extent, paths} = feature;
     if (!paths.length) return 0;
-    const points=paths.filter(path=>path.length).map(path=>path.map(p=>px(p.x/extent,p.y/extent)));
+    const points=paths.filter(path=>path.length).map(path=>mapFlatPath(path,feature.packed,(x,y)=>px(x/extent,y/extent)));
     if (!points.length) return 0;
     if(!clipped){
       context.save();
```

## probe.mjs

```js
import {drawFlatVectorLayer,flatLineIntersectsViewport,flatPlatformIntersectsViewport} from './live-flat-vector.mjs';
import * as packed from "./packed-flat-vector.mjs";
const pts=a=>a.map(([x,y])=>({x,y}));
const path=(...a)=>pts(a);
const feature=(id,type,paths)=>({id,type,extent:4096,paths});
const lines=[
 feature('multi',2,[path([-4096,900],[2200,900],[4500,1700]),path([700,1800],[1600,2700],[4000,2100])]),
 feature('outside',2,[path([-2050,2100],[-30,800])]),
 feature('repeated',2,[[],path([500,3400],[500,3400],[4400,3400])]),
 feature('edges',2,[path([0,-40],[0,4200]),path([4096,-20],[4096,4800])]),
];
const polygon=feature('platform',3,[path([-500,-500],[4600,-500],[4600,4700],[-500,4700],[-500,-500]),path([800,800],[800,1400],[1400,1400],[1400,800],[800,800])]);
function adapt(list,force=false){
 const slab=new Int32Array(list.reduce((n,f)=>n+(f.type===2||force?f.paths.reduce((m,p)=>m+2*p.length,0):0),0));
 let i=0;
 const features=list.map(f=>{
  if(f.type!==2&&!force||f.paths.some(p=>p.some(({x,y})=>x!==(x|0)||y!==(y|0))))return f;
  return {...f,packed:true,paths:f.paths.map(p=>{
   const start=i; for(const {x,y} of p){slab[i++]=x;slab[i++]=y;}
   return slab.subarray(start,i);
  })};
 });
 return {slab,features};
}
const paints=[
 {type:'line',color:'#db222a',opacity:.7,width:3,lineCap:'round',lineJoin:'round'},
 {type:'line',color:'#184e77',width:2,dashPixels:[5,3],offset:3,gapWidth:6},
];
const viewports=[
 [344,0,0,256,33,24], [688,0,0,512,-170,-160], [290,125,-85,310,55,-31],
 [165,0,0,135,171,66], [122,0,0,122,480,410], [830,0,0,610,-90,-32],
];
function render(features,camera,dpr,paint,api={drawFlatVectorLayer,flatLineIntersectsViewport,flatPlatformIntersectsViewport}){
 const {drawFlatVectorLayer,flatLineIntersectsViewport,flatPlatformIntersectsViewport}=api;
 const c=document.createElement('canvas'); c.width=camera.width*dpr;c.height=camera.height*dpr;
 const ctx=c.getContext('2d',{willReadFrequently:true});ctx.scale(dpr,dpr);
 const drawn=drawFlatVectorLayer(ctx,camera,{},features,paint);
 const pixels=ctx.getImageData(0,0,c.width,c.height).data;
 const hits=features.map(f=>[flatLineIntersectsViewport(camera,{},f),flatPlatformIntersectsViewport(camera,{},f)]);
 return {pixels,drawn,hits};
}
const all=[...lines,polygon];
const {slab,features:candidate}=adapt(all);
if(!candidate[0].paths.every(p=>p.buffer===slab.buffer)||candidate[4]!==polygon)throw Error('invalid representation');
const overflow=feature('overflow',2,[path([4294967297,4],[9,6])]);
if(adapt([overflow]).features[0]!==overflow)throw Error('overflow did not fall back');
const cases=[];
for(const [j,transform] of viewports.entries())for(const dpr of [1,2])for(const [idx,paint] of paints.entries()){
 const camera={width:390,height:300,tileTransform:()=>transform};
 const base=render(all,camera,dpr,paint), next=render(candidate,camera,dpr,paint,packed);
 if(base.drawn!==next.drawn||JSON.stringify(base.hits)!==JSON.stringify(next.hits))throw Error('query/count mismatch');
 let differences=0,visible=0;
 for(let i=0;i<base.pixels.length;i+=4){
  differences+=+(base.pixels[i]!==next.pixels[i]||base.pixels[i+1]!==next.pixels[i+1]||base.pixels[i+2]!==next.pixels[i+2]||base.pixels[i+3]!==next.pixels[i+3]);
  visible+=+(base.pixels[i+3]!==0);
 }
 if(differences)throw Error('pixel mismatch: '+differences);
 cases.push({view:j,dpr,paint:idx,visible,differences,hits:base.hits});
}
const inside=feature('area',3,[path([-1000,-1000],[5100,-1000],[5100,5100],[-1000,5100],[-1000,-1000])]);
const camera={width:390,height:300,tileTransform:()=>[1250,0,0,1120,-400,-405]};
const raw=flatPlatformIntersectsViewport(camera,{},inside);
const guarded=packed.flatPlatformIntersectsViewport(camera,{},adapt([inside]).features[0]);
let forced;
try {forced=packed.flatPlatformIntersectsViewport(camera,{},adapt([inside],true).features[0]);}
catch(error){forced=error.name+': '+error.message;}
if(!raw||!guarded||!String(forced).startsWith('TypeError'))throw Error('unexpected polygon control');
window.result={cases,polygonControl:{raw,guarded,forced},slabBytes:slab.byteLength};
```

## run.cjs

```js
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({executablePath:process.argv[2]||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const p=await browser.newPage();
  p.on("pageerror", e=>console.error(e));
  await p.setContent('<!doctype html>');
  await p.addScriptTag({path:'probe.js'});
  const r=await p.evaluate(()=>window.result);
  if(!r)throw Error('probe did not complete');
  console.log(JSON.stringify({browser:browser.version(),...r},null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
```

## result.json

```json
{
  "browser": "156.0.8078.79",
  "cases": [
    {
      "view": 0,
      "dpr": 1,
      "paint": 0,
      "visible": 5215,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 0,
      "dpr": 1,
      "paint": 1,
      "visible": 5439,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 0,
      "dpr": 2,
      "paint": 0,
      "visible": 18148,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 0,
      "dpr": 2,
      "paint": 1,
      "visible": 16931,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 1,
      "dpr": 1,
      "paint": 0,
      "visible": 3637,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 1,
      "dpr": 1,
      "paint": 1,
      "visible": 3359,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 1,
      "dpr": 2,
      "paint": 0,
      "visible": 11839,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 1,
      "dpr": 2,
      "paint": 1,
      "visible": 11236,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 2,
      "dpr": 1,
      "paint": 0,
      "visible": 4765,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 2,
      "dpr": 1,
      "paint": 1,
      "visible": 5236,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 2,
      "dpr": 2,
      "paint": 0,
      "visible": 16387,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 2,
      "dpr": 2,
      "paint": 1,
      "visible": 16172,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 3,
      "dpr": 1,
      "paint": 0,
      "visible": 2721,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 3,
      "dpr": 1,
      "paint": 1,
      "visible": 2588,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 3,
      "dpr": 2,
      "paint": 0,
      "visible": 8919,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 3,
      "dpr": 2,
      "paint": 1,
      "visible": 8695,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 4,
      "dpr": 1,
      "paint": 0,
      "visible": 0,
      "differences": 0,
      "hits": [
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ]
      ]
    },
    {
      "view": 4,
      "dpr": 1,
      "paint": 1,
      "visible": 0,
      "differences": 0,
      "hits": [
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ]
      ]
    },
    {
      "view": 4,
      "dpr": 2,
      "paint": 0,
      "visible": 0,
      "differences": 0,
      "hits": [
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ]
      ]
    },
    {
      "view": 4,
      "dpr": 2,
      "paint": 1,
      "visible": 0,
      "differences": 0,
      "hits": [
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ]
      ]
    },
    {
      "view": 5,
      "dpr": 1,
      "paint": 0,
      "visible": 3568,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 5,
      "dpr": 1,
      "paint": 1,
      "visible": 3398,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 5,
      "dpr": 2,
      "paint": 0,
      "visible": 11916,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ]
      ]
    },
    {
      "view": 5,
      "dpr": 2,
      "paint": 1,
      "visible": 11177,
      "differences": 0,
      "hits": [
        [
          true,
          true
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          false,
          false
        ],
        [
          true,
          true
        ]
      ]
    }
  ],
  "polygonControl": {
    "raw": true,
    "guarded": true,
    "forced": "TypeError: number 0 is not iterable (cannot read property Symbol(Symbol.iterator))"
  },
  "slabBytes": 120
}
```
