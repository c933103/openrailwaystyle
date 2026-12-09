import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {launchBrowser} from '../../../scripts/browser.mjs';
import {rendererFixture} from '../../../scripts/browser-renderer-fixture.mjs';
import {readPackagedMapLibreAssets} from '../../../scripts/packaged-maplibre-fixture.mjs';
import {localizeTile} from '../../../styles/tile-labels.mjs';
import {stationPlacementPrototype} from './prototype.mjs';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
const mode=process.argv[2]??'stock', engine=process.env.ATLAS_ENGINE||'chromium', opts={atomic:true,canonical:true,viewportCopy:true,nearest:mode==='nearest'};
const server=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><div id="map" style="position:absolute;inset:0"></div>');});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/',assets=await rendererFixture(base);
const lib=new URL((await readPackagedMapLibreAssets()).script,base).href;
const file=await readFile('tests/fixtures/browser-glyphs/0-255.pbf');
const props={osm_type:'node',osm_id:'566997277',atlas_language:'en',name:'Atlas',atlas_name:'Atlas',station:'train',feature:'station',station_size:'normal',state:'present'};
const point=(x,id)=>({type:'Feature',geometry:{type:'Point',coordinates:[x,0]},properties:{...props,id}});
const fc=(...features)=>({type:'FeatureCollection',features});
const curated=point(167,'node-566997277'), provider=point(-167,'node-566997277-train-station');
const tiles=geojsonvt(fc(provider),{maxZoom:1,indexMaxZoom:1,indexMaxPoints:0,extent:4096,buffer:16});
const requests=[];
let b;
try {
 const executablePath=engine==='chromium'&&process.env.CHROMIUM_EXECUTABLE;
 b=await launchBrowser({engine,...(executablePath?{executablePath,args:['--no-zygote','--single-process','--in-process-gpu']}: {})});
 const context=await b.newContext({viewport:{width:1400,height:330},deviceScaleFactor:1});
 const p=await context.newPage();
 if(engine==='webkit') {
  await context.addInitScript(()=>{
   const create=URL.createObjectURL.bind(URL),objects=new Map();
   window.fixtureRendererBlobs=objects;
   URL.createObjectURL=function(value){
    const url=create(value);
    if(value instanceof Blob&&value.size>0&&value.size<=2*1024*1024)objects.set(url,value);
    return url;
   };
  });
  await context.route(url=>url.protocol==='blob:'&&url.origin===new URL(base).origin,async route=>{
   const body=await p.evaluate(url=>window.fixtureRendererBlobs?.get(url)?.text()??null,route.request().url());
   if(typeof body!=='string'||!body.startsWith('var sharedModule = {}; ('))return route.abort('blockedbyclient');
   return route.fulfill({body,contentType:'text/javascript'});
  });
 }
 p.on('pageerror',e=>console.error(String(e)));
 await p.route(lib,r=>{const a=assets.get(lib);return r.fulfill(mode!=='stock'?{...a,body:stationPlacementPrototype(a.body.toString('utf8'),'270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038',opts)}:a);});
 await p.route('https://glyph-fixture.invalid/**',r=>r.fulfill({contentType:'application/x-protobuf',body:file}));
 await p.route('https://station-fixture.invalid/**',r=>{const [z,x,y]=new URL(r.request().url()).pathname.slice(1).split('/').map(Number);requests.push([z,x,y]);const t=tiles.getTile(z,x,y);const bytes=t?.features.length?vtpbf.fromGeojsonVt({standard_railway_text_stations_low:t}):new Uint8Array();return r.fulfill({contentType:'application/x-protobuf',body:Buffer.from(localizeTile(bytes,'en',{z,x,y}))});});
 await p.goto(base);await p.addScriptTag({url:lib});
 await p.evaluate(({curated})=>{
  let layout={'text-field':['get','atlas_name'],'text-size':17,'text-font':['Noto Sans Bold'],'text-allow-overlap':true};
  window.m=new maplibregl.Map({container:'map',minZoom:0,center:[0,0],zoom:0.2,fadeDuration:0,renderWorldCopies:true,attributionControl:false,canvasContextAttributes:{preserveDrawingBuffer:true},style:{version:8,glyphs:'https://glyph-fixture.invalid/{fontstack}/{range}.pbf',sources:{
   stationMajor:{type:'geojson',data:{type:'FeatureCollection',features:[curated]}},
   stationLow:{type:'vector',tiles:['https://station-fixture.invalid/{z}/{x}/{y}'],minzoom:0,maxzoom:1},
  },layers:[{id:'bg',type:'background',paint:{'background-color':'#fff'}},
   {id:'station-stationLow-normal-names',type:'symbol',source:'stationLow','source-layer':'standard_railway_text_stations_low',layout,paint:{'text-color':'#007fff'}},
   {id:'station-major-3-names',type:'symbol',source:'stationMajor',layout,paint:{'text-color':'#ff00ff'}},
 ]}});
 },{curated});
 async function sample(lng){
  await p.evaluate(lng=>m.jumpTo({center:[lng,0]}),lng);
  await p.waitForFunction(()=>m.loaded()&&m.isSourceLoaded('stationLow')&&m.isSourceLoaded('stationMajor'));
  return p.evaluate(()=>new Promise(resolve=>{m.once('render',()=>{
   const canvas=m.getCanvas(),gl=canvas.getContext('webgl2')||canvas.getContext('webgl'),a=new Uint8Array(canvas.width*40*4);
   gl.readPixels(0,canvas.height/2-20,canvas.width,40,gl.RGBA,gl.UNSIGNED_BYTE,a);
   const cluster=(kind)=>{const cols=[];for(let x=0;x<canvas.width;x++){let s=0;for(let y=0;y<40;y++){let j=(y*canvas.width+x)*4;if(kind==='curated'?(a[j]>195&&a[j+1]<95&&a[j+2]>195):(a[j]<95&&a[j+1]>75&&a[j+1]<180&&a[j+2]>195))s++;}if(s)cols.push([x,s]);}
   const out=[];for(const [x,s] of cols){const c=out.at(-1);if(!c||x-c.right>10)out.push({left:x,right:x,ink:s});else{c.right=x;c.ink+=s;}}return out;};
   resolve({centre:m.getCenter().lng,zoom:m.getZoom(),worldWidth:m.transform.worldSize,curated:cluster('curated'),provider:cluster('provider'),providers:[...m.style.placement?.atlasVisibleProviderStationLabels?.keys()??[]],claims:[...m.style.placement?.atlasPlacedStationClaims?.keys()??[]],handoffs:[...m.style.placement?.atlasStationHandoffs?.keys()??[]]});
   });m.triggerRepaint();}));
 }
 const poses=[40,0,-40,180,40],samples=[];
 for(const lng of poses)samples.push(await sample(lng));
 await p.evaluate(()=>m.getSource('stationMajor').setData({type:'FeatureCollection',features:[]}));
 const fallback=await sample(0);
 await p.evaluate(feature=>m.getSource('stationMajor').setData({type:'FeatureCollection',features:[feature]}),curated);
 const restored=await sample(0);
 const out={mode,engine,samples,fallback,restored,requests};
 console.log(JSON.stringify(out));
 assert.ok(samples.every(x=>x.curated.filter(c=>c.left>50&&c.right<1350).length>=2),'at least two full curated copies must actually paint');
 assert.ok(fallback.provider.filter(c=>c.left>50&&c.right<1350).length>=2,'multiple provider copies must paint with curated removed');
 assert.equal(fallback.curated.length,0);
 assert.deepEqual(restored.curated,samples[1].curated);
 assert.deepEqual(samples[0].curated,samples.at(-1).curated);
 if(mode==='stock')assert.ok(samples.every(s=>s.provider.length===s.curated.length));
 if(mode==='viewport')assert.ok(samples[1].provider.length>0, 'prior prototype must reproduce the painted centre seam duplicate');
 if(mode==='nearest')assert.ok([...samples,restored].every(s=>s.provider.length===0), 'never paint both copies of the same typed station within one visible cohort');
}finally{await b?.close();await new Promise(r=>server.close(r));}
