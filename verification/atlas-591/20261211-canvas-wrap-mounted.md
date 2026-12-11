# Mounted Canvas regression replay, 2026-12-11 00:40 UTC lane

Firefox 157, WebGL disabled, DPR 1, 900 × 420 map. The fixture uses unmodified production mount, queue, decoder and style reapplication, with exact main `3a73dd1deac5516beed11f6abc8421d0607b091e` as baseline. The other arm changes only the Canvas label logic in the previously archived candidate patch. No `app.mjs` navigation, user-settings persistence, WebGL, production data or live deployment is claimed. Requests intercepted and fulfilled by Playwright with encoded local MVT; no upstream requests. Github blobs for original mount, labels and queue: `516ddd5478343a40fd9814bad4a1fb7fb4ab4542`, `d2da05bb42422149d944854426a2572f46e0c706`, `e9851458fba413067de8d3ef9851f02d5f9c5f40`.

Matched typed provider label ink baseline→candidate: first frame after source readiness 90→0; keyboard pan 90→0; zoom 94→0; hide curated layer 94→94; restore curated layer 94→0. Other-typed label ink is identical at each checkpoint. The provider source remains ready with four unique local tile reads in each arm and no off-origin requests. The case is at the antimeridian and does not explain the Ulaanbaatar observation.

## Reproduce

On a scratch folder containing dependencies installed at the exact base, copy the exact `styles` directory to `main/styles` and `candidate/styles`. Apply the previous archive's `candidate.patch` to the candidate directory only. Save the HTML below in both `main/index.html` and `candidate/index.html`. Bundle each `styles/flat-mount.mjs` via the repository's installed esbuild: `node_modules/.bin/esbuild <arm>/styles/flat-mount.mjs --bundle --format=esm --outfile=<arm>/mount.bundle.js`. Serve that folder on loopback with `python -m http.server 19541 --bind 127.0.0.1`. Save the JavaScript as `run.mjs` and run `ATLAS_FIREFOX_PATH=/path/to/playwright/firefox node run.mjs`.

## Fixture HTML

```html
<!doctype html><meta charset="UTF-8"><div id="map" style="width:900px;height:420px"></div>
<script type="module">
import {mountFlatMap} from './mount.bundle.js';
const mount=document.getElementById('map'), center=[-179.8,0];
const cfg=(id,source,color)=>({id,type:'symbol',source,'source-layer':'stations',minzoom:6,maxzoom:9,
layout:{'text-field':['get','name'],'text-size':14,'text-allow-overlap':true,
'text-offset':source==='stationMed'?['match',['get','id'],'way-8',['literal',[0,3]],['literal',[0,1.5]]]:[0,0]},
paint:{'text-color':source==='stationMed'?['match',['get','id'],'way-8','#800080','#0000ff']:color}});
const style={version:8,sources:{stationMajor:{type:'geojson'},stationMed:{type:'vector',maxzoom:5,tiles:[location.origin+'/fixture-vector/{z}/{x}/{y}']}},layers:[
cfg('station-stationMed-normal-names','stationMed','#0000ff'),cfg('station-major-3-names','stationMajor','#ff0000')]};
const points=(lang)=>({type:'FeatureCollection',features:[{type:'Feature',id:7,geometry:{type:'Point',coordinates:[179.9,0]},properties:{id:'node-7',name:'Curated',atlas_name:'Curated',atlas_language:lang,osm_ids:'node-7;node-8'}}]});
let st;
const map=mountFlatMap({mount,style,styleURL:location.href,requestedView:{center,zoom:6.7,bearing:0},onNavigate:()=>{},onStatus:s=>st=s,curatedStationData:points('mn'),getOverviewLanguage:()=> 'mn',interactiveLayer:()=>true});
window.mapFixture=map;
window.sample=()=>{const c=mount.querySelector('canvas'),p=c.getContext('2d').getImageData(0,0,c.width,c.height).data,colors=[0,0,0];
for(let i=0;i<p.length;i+=4){const [r,g,b,a]=p.subarray(i,i+4);if(a<190)continue;
if(r>245&&g<8&&b<8)colors[0]++;if(r<8&&g<8&&b>245)colors[1]++;if(r>116&&r<140&&g<8&&b>116&&b<140)colors[2]++;}
return {st,colors,source:map.readSourcePoints('stationMed',['stations'],()=>true).state,center:mount.dataset.flatCenter};};
window.change=(op)=>{if(op==='hide')map.setStyle({...style,layers:style.layers.slice(0,1)});
if(op==='show')map.setStyle(style);};
</script>
```

## Playwright runner

```js
import assert from 'node:assert/strict';import {firefox} from 'playwright';import vtpbf from 'vt-pbf';
const b=await firefox.launch({executablePath:process.env.ATLAS_FIREFOX_PATH,headless:true,firefoxUserPrefs:{'webgl.disabled':true}});
const base='http://127.0.0.1:19541';
try {
const out={};
for(const key of ['main','candidate']){
const p=await b.newPage({viewport:{width:920,height:440}}),outside=[],errors=[],tiles=[];
p.on('pageerror',error=>{errors.push(error.message);console.log('pageerror',error.message)});
await p.route('**/*',async r=>{
const url=new URL(r.request().url());if(url.origin!==base){outside.push(url.href);return r.abort();}
const m=/^\/fixture-vector\/(\d+)\/(\d+)\/(\d+)$/.exec(url.pathname);if(!m)return r.continue();
const [z,x,y]=m.slice(1).map(Number);tiles.push([z,x,y]);const n=2**z;
const fs=y===n/2?[[-179.9,'node-8','Provider'],[-179.7,'way-8','Same name']].flatMap(([lon,id,name],i)=>{const xx=(lon+180)/360*n;return x===Math.floor(xx)?[{id:8+i,type:1,tags:{id,name},geometry:[[Math.floor((xx-x)*4096),0]]}]:[]}):[];
const body=Buffer.from(vtpbf.fromGeojsonVt({stations:{features:fs}},{version:2}));
await r.fulfill({contentType:'application/x-protobuf',body});
});
await p.goto(base+'/'+key+'/',{waitUntil:'domcontentloaded'});
const read=async()=>{await p.waitForFunction(()=>{const m=window.sample?.();return m?.source==='ready'&&m.colors[2]>0;},null,{timeout:11000});await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));return p.evaluate(()=>sample());};
const initial=await read().catch(async e=>{ console.log(await p.evaluate(()=>window.sample?.()),tiles);throw e; });
const c=p.locator('canvas.atlas-flat-preview');
await c.press('ArrowRight');await p.waitForFunction(x=>sample().center!==x,initial.center);
const pan=await read();
await c.press('+');
const zoom=await read();
await p.evaluate(()=>change('hide'));const hidden=await read();
await p.evaluate(()=>change('show'));const recovered=await read();
out[key]={initial,pan,zoom,hidden,recovered,errors,outside,tileReads:tiles.length};
console.log(JSON.stringify({key,...out[key]}));
await p.close();
}
for(const k of ['initial','pan','zoom','recovered']){
  assert.ok(out.main[k].colors[1]>0,k+' main duplicate');
  assert.equal(out.candidate[k].colors[1],0,k+' candidate duplicates');
  assert.ok(out.candidate[k].colors[0]>0);
  assert.equal(out.main[k].colors[2],out.candidate[k].colors[2],k+' unrelated paint');
}
for(const key of Object.keys(out)){assert.ok(out[key].hidden.colors[1]>0);assert.deepEqual(out[key].errors,[]);assert.deepEqual(out[key].outside,[]);}
assert.equal(out.main.tileReads,out.candidate.tileReads);
console.log('mounted Canvas differential passed');
}finally{await b.close();}
```

## Actual output

```text
{"key":"main","initial":{"st":{"errors":[],"painting":true,"loading":false,"railFallback":false,"clamped":false},"colors":[100,90,141],"source":"ready","center":"-179.8,0"},"pan":{"st":{"errors":[],"painting":true,"loading":false,"railFallback":false,"clamped":false},"colors":[100,90,141],"source":"ready","center":"-179.1237121752866,0"},"zoom":{"st":{"errors":[],"painting":true,"loading":false,"railFallback":false,"clamped":false},"colors":[102,94,130],"source":"ready","center":"-179.1237121752866,0"},"hidden":{"st":{"errors":[],"painting":true,"loading":false,"railFallback":false,"clamped":false},"colors":[0,94,130],"source":"ready","center":"-179.1237121752866,0"},"recovered":{"st":{"errors":[],"painting":true,"loading":false,"railFallback":false,"clamped":false},"colors":[102,94,130],"source":"ready","center":"-179.1237121752866,0"},"errors":[],"outside":[],"tileReads":4}
{"key":"candidate","initial":{"st":{"errors":[],"painting":true,"loading":false,"railFallback":false,"clamped":false},"colors":[100,0,141],"source":"ready","center":"-179.8,0"},"pan":{"st":{"errors":[],"painting":true,"loading":false,"railFallback":false,"clamped":false},"colors":[100,0,141],"source":"ready","center":"-179.1237121752866,0"},"zoom":{"st":{"errors":[],"painting":true,"loading":false,"railFallback":false,"clamped":false},"colors":[102,0,130],"source":"ready","center":"-179.1237121752866,0"},"hidden":{"st":{"errors":[],"painting":true,"loading":false,"railFallback":false,"clamped":false},"colors":[0,94,130],"source":"ready","center":"-179.1237121752866,0"},"recovered":{"st":{"errors":[],"painting":true,"loading":false,"railFallback":false,"clamped":false},"colors":[102,0,130],"source":"ready","center":"-179.1237121752866,0"},"errors":[],"outside":[],"tileReads":4}
mounted Canvas differential passed
```
