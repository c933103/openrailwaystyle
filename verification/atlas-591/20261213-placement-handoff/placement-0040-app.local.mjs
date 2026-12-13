import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readFile,writeFile} from 'node:fs/promises';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {encodeBundle} from '../styles/tile-bundles.mjs';
import {launchBrowser} from './browser.mjs'; 
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {serveAtlasAppFixture} from './atlas-app-browser-fixture.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {instrument} from './placement-0040-lib.local.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex'), baseCode=await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.10.js');
const arm=process.env.ATLAS_VARIANT??'base', patch=arm==='base'?baseCode:Buffer.from(instrument(baseCode.toString(),arm==='atomic'));
const worldStyle=JSON.parse(await readFile('styles/world.style.json','utf8')),
 baseIntegrity=await readFile('styles/map-controls.mjs','utf8');
assert.equal(baseIntegrity.split(sha(baseCode)).length,2);
const center=[15,15], curated=[15.07,15.76], provider=[15.07,14.24], other=[16.53,14.25], marker=[15.03,15.02];
const id='node-97002', id2='node-97003';
const common={feature:'station',state:'present',station:'train',station_size:'normal'};
const point=(at,p)=>({type:'Feature',properties:p,geometry:{type:'Point',coordinates:at}});
const collection=(...features)=>({type:'FeatureCollection',features});
const hubs=collection({...point(curated,{id,osm_ids:id,osm_type:'node',osm_id:97002,tier:6,rank:1,...common}),id:97002});
worldStyle.sources.stationMajor.data=hubs;
for(const layer of worldStyle.layers){
 if(layer.type==='symbol'&&['stationMajor','stationLow','stationMed','stations'].includes(layer.source))
   layer.metadata={...layer.metadata,'atlas:station-placement':true};
}
const index=v=>geojsonvt(v,{maxZoom:16,indexMaxZoom:6,extent:4096,buffer:64,tolerance:0});
const low=index(collection(point(provider,{id,name:'Central',...common}),point(other,{id:id2,name:'Central',...common})));
const high=index(collection(point(curated,{id,name:'Central',...common})));
const stationGrid=index(collection(point(marker,{id,osm_id:'97002',osm_type:'node',name:'Central',...common})));
const tileAt=(at,z)=>{const [lon,lat]=at,n=2**z;return [Math.floor((lon+180)/360*n),Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n)];};
const parent=[];
for(let z=3;z<=7;z++){
 const [x,y]=tileAt(marker,z);const tile=stationGrid.getTile(z,x,y);
 assert(tile?.features.length);
 parent.push([`${z}/${x}/${y}`,vtpbf.fromGeojsonVt({atlas_station_points:tile},{version:2,extent:4096})]);
}
const stationFile=gzipSync(encodeBundle(new Map(parent))), parentID=tileAt(marker,3).join('/');
const manifest={complete:true,schema:1,license:'ODbL-1.0',minzoom:3,maxzoom:7,stations:1,tiles:parent.length,bundles:1,polar:0,pendingRegions:0,completedRegions:32};
const server=await serveAtlasAppFixture(), base=server.origin+'/', browser=await launchBrowser({engine:'chromium',executablePath:process.env.CHROMIUM_EXECUTABLE});
const glyph=await readFile('tests/fixtures/browser-glyphs/0-255.pbf'), rows=[];
try{
 for(const test of ['healthy','no-curated-name']){
  const page=await browser.newPage({viewport:{width:1024,height:700},serviceWorkers:'block'});
  const context=page.context(), errors=[], network=[];
  await installEmptyMapProviders(context,base,{firstParty:'network'});
  await context.addInitScript(()=>{
   sessionStorage.setItem('atlas_manual_projection','mercator');
   const g=HTMLCanvasElement.prototype.getContext;
   HTMLCanvasElement.prototype.getContext=function(type,o){return g.call(this,type,/^webgl2?$/.test(type)?{...o,preserveDrawingBuffer:true}:o);};
  });
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(u=>u.href.startsWith(base)&&u.pathname==='/world.style.json',r=>r.fulfill({json:worldStyle}));
  await page.route(u=>u.href.startsWith(base)&&u.pathname==='/major-stations.geojson',r=>r.fulfill({json:hubs}));
  if(arm!=='base'){
   await page.route(u=>u.href.startsWith(base)&&u.pathname==='/map-controls.mjs',r=>r.fulfill({contentType:'text/javascript',body:baseIntegrity.replace(sha(baseCode),sha(patch))}));
   await page.route(u=>u.href.startsWith(base)&&u.pathname==='/vendor/maplibre-gl-5.24.0-atlas.10.js',r=>r.fulfill({contentType:'text/javascript',body:patch}));
  }
  await page.route(u=>u.href.startsWith(base)&&u.pathname==='/data/station-points/manifest.json',r=>r.fulfill({json:manifest}));
  await page.route(u=>u.href.startsWith(base)&&u.pathname==='/data/station-points/index.json',r=>r.fulfill({json:{zoom:3,bundles:[parentID]}}));
  await page.route(u=>u.href.startsWith(base)&&u.pathname===`/data/station-points/3/${parentID}.bundle.gz`,r=>r.fulfill({contentType:'application/octet-stream',body:stationFile}));
  await page.route(u=>u.hostname!=='127.0.0.1'&&u.pathname.includes('/fonts/'),r=>r.fulfill({contentType:'application/x-protobuf',body:glyph}));
  await page.route('https://openrailwaymap.app/**',async r=>{
   const u=new URL(r.request().url()), path=u.pathname;
   const res=ormVectorFixture(path,{standard_railway_text_stations_low:low,standard_railway_text_stations_med:low,
     standard_railway_text_stations:test==='healthy'?high:undefined},undefined,{emptyLayers:true});
   if(!res)return r.fallback();
   if(path.startsWith('/standard_railway_text_stations,')&&/\/8\//.test(path))await new Promise(yes=>setTimeout(yes,600));
   network.push([path,res.body.length]);
   return r.fulfill(res);
  });
  await page.goto(base+'?mode=infrastructure&background=map&language=en&detail=0&stations=1&names=0&relief=0&inactive=0&trackCounts=0&transport=0&destinations=0&constraints=0#6.7/15/15',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('body[data-map-ready="true"]',{state:'attached',timeout:15000});
  await page.evaluate(async()=>{window.fixtureMap=(await import(document.querySelector('script[type="module"]').src)).map;});
  const state=()=>page.evaluate(({id,id2,curated,provider,marker})=>{
    const m=window.fixtureMap,z=m.getZoom(), style=m.getStyle(), q=m.queryRenderedFeatures(),
      names=q.filter(f=>([id,id2].includes(f.properties.id))&&style.layers.find(l=>l.id===f.layer.id)?.type==='symbol');
    const visible=names.map(f=>[f.properties.id,f.source,f.layer.id,f.properties.atlas_name||f.properties.name]);
    const dots=m.getLayer('station-world-dots')?m.queryRenderedFeatures({layers:['station-world-dots']}).map(f=>f.properties.id):[];
    const gl=m.getCanvas().getContext('webgl2');
    const pix=pos=>{const {x,y}=m.project(pos);const a=new Uint8Array(81*39*4);gl.readPixels(Math.floor(x)-40,gl.drawingBufferHeight-Math.floor(y)-19,81,39,gl.RGBA,gl.UNSIGNED_BYTE,a);let n=0;for(let i=0;i<a.length;i+=4)if(a[i]<80&&a[i+1]<135&&a[i+2]<165&&a[i+3]>140)n++;return n;};
    return {z,visible,dots,pixels:[pix(curated),pix(provider),pix(marker)],ready:m.isStyleLoaded()};
  },{id,id2,curated,provider,marker});
  await page.waitForFunction(({id,id2})=>window.fixtureMap?.queryRenderedFeatures().some(f=>f.layer.type==='symbol'&&f.properties.id===id2)&&window.fixtureMap.queryRenderedFeatures().some(f=>f.layer.type==='symbol'&&f.properties.id===id),{id,id2},{timeout:10000});
  const during=await state();
  if(test==='healthy')await page.waitForFunction(id=>window.fixtureMap.querySourceFeatures('stationMajor').some(f=>f.properties.id===id&&f.properties.atlas_name),id,{timeout:10000});
  await page.waitForTimeout(1000);
  const cold=await state();
  await page.locator('canvas.maplibregl-canvas').screenshot({path:`/tmp/atlas0040/app-${arm}-${test}.png`});
  await page.evaluate(()=>window.fixtureMap.jumpTo({zoom:7.15}));
  await page.waitForTimeout(1000);const upper=await state();
  await page.evaluate(()=>window.fixtureMap.jumpTo({zoom:6.7}));
  await page.waitForTimeout(1000);const back=await state();
  rows.push({test,during,cold,upper,back,network,errors}); console.log(JSON.stringify({arm,test,during,cold,upper,back,errors}));
  await page.close();await context.close();
 }
 await writeFile(`/tmp/atlas0040/app-${arm}.json`,JSON.stringify({arm,base:sha(baseCode),lib:sha(patch),rows},null,2)+'\n');
}finally{await browser.close();await server.close();}
