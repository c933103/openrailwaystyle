import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readFile,writeFile} from 'node:fs/promises';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {encodeBundle} from '../../../styles/tile-bundles.mjs';
import {launchBrowser} from '../../../scripts/browser.mjs'; 
import {installEmptyMapProviders} from '../../../scripts/browser-renderer-fixture.mjs';
import {serveAtlasAppFixture} from '../../../scripts/atlas-app-browser-fixture.mjs';
import {ormVectorFixture} from '../../../scripts/orm-vector-fixture.mjs';
import {instrument} from './instrument.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex'), baseCode=await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.10.js');
const arm=process.env.ATLAS_VARIANT??'base', patch=arm==='base'?baseCode:Buffer.from(instrument(baseCode.toString(),true,false,arm==='guarded'));
const worldStyle=JSON.parse(await readFile('styles/world.style.json','utf8')),
 baseIntegrity=await readFile('styles/map-controls.mjs','utf8');
assert.equal(baseIntegrity.split(sha(baseCode)).length,2);
const center=[15,15], curated=[15.07,15.76], provider=[15.07,14.24], other=[16.53,14.25], marker=[15.03,15.02];
const id='node-97002', id2='node-97003', id3='node-97004';
const common={feature:'station',state:'present',station:'train',station_size:'normal'};
const point=(at,p)=>({type:'Feature',properties:p,geometry:{type:'Point',coordinates:at}});
const collection=(...features)=>({type:'FeatureCollection',features});
const hubs=collection({...point(curated,{id,osm_ids:id,osm_type:'node',osm_id:97002,tier:6,rank:1,...common}),id:97002});
worldStyle.sources.stationMajor.data=hubs;
for(const layer of worldStyle.layers){
 if(layer.type==='symbol'&&['stationMajor','stationLow','stationMed','stations'].includes(layer.source))
   { layer.metadata={...layer.metadata,'atlas:station-placement':true}; layer.paint={...layer.paint,'text-color':layer.source==='stationMajor'?'#00ff25':'#f900ec','text-halo-width':0}; }
}
const index=v=>geojsonvt(v,{maxZoom:16,indexMaxZoom:6,extent:4096,buffer:64,tolerance:0});
const low=index(collection(point(provider,{id:id3,osm_ids:id3+';'+id,name:'Central',...common}),point(other,{id:id2,name:'Central',...common})));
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
 for(const test of ['healthy','provider-high-fail']){
  try {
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
   const [,layers,tileZoom]=path.split('/');
   if(layers?.split(',').includes('standard_railway_text_stations')&&Number(tileZoom)>=8){
     network.push(['high-pending',path]); await new Promise(yes=>setTimeout(yes,600));
     if(test==='provider-high-fail'){network.push(['high-503',path]); return r.fulfill({status:503,body:'fixture unavailable'});}
   }
   network.push([path,res.body.length]);
   return r.fulfill(res);
  });
  await page.goto(base+'?mode=infrastructure&background=map&language=en&detail=0&stations=1&names=0&relief=0&inactive=0&trackCounts=0&transport=0&destinations=0&constraints=0#6.7/15/15',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('body[data-map-ready="true"]',{state:'attached',timeout:15000});
  await page.evaluate(async()=>{window.fixtureMap=(await import(document.querySelector('script[type="module"]').src)).map;});
  const state=()=>page.evaluate(({id,id2,id3,curated,provider,marker,other})=>{
    const m=window.fixtureMap,z=m.getZoom(), style=m.getStyle(), q=m.queryRenderedFeatures(),
      names=q.filter(f=>([id,id2,id3].includes(f.properties.id))&&style.layers.find(l=>l.id===f.layer.id)?.type==='symbol');
    const visible=names.map(f=>[f.properties.id,f.source,f.layer.id,f.properties.atlas_name||f.properties.name]);
    const dots=m.getLayer('station-world-dots')?m.queryRenderedFeatures({layers:['station-world-dots']}).map(f=>f.properties.id):[];
    const gl=m.getCanvas().getContext('webgl2');
    const pix=(pos,isMajor=false)=>{const {x,y}=m.project(pos);const a=new Uint8Array(81*39*4);gl.readPixels(Math.floor(x)-40,gl.drawingBufferHeight-Math.floor(y)-19,81,39,gl.RGBA,gl.UNSIGNED_BYTE,a);let n=0;for(let i=0;i<a.length;i+=4)if(isMajor ? a[i+1]>130&&a[i+1]>a[i]+65&&a[i+1]>a[i+2]+45 : a[i]>135&&a[i+2]>110&&a[i]>a[i+1]+50&&a[i+2]>a[i+1]+45)n++;return n;};
    const paint=style.layers.filter(l=>l.metadata?.['atlas:station-placement']).map(l=>[l.id,l.source,l.paint?.['text-color']]);
    return {z,visible,dots,paint,pixels:{curated:pix(curated,true),provider:pix(provider),neighbour:pix(other)},ready:m.isStyleLoaded()};
  },{id,id2,id3,curated,provider,marker,other});
  await page.waitForFunction(id2=>window.fixtureMap?.queryRenderedFeatures().some(f=>f.layer.type==='symbol'&&f.properties.id===id2),id2,{timeout:10000});
  const during=await state();
  await page.waitForFunction(id=>window.fixtureMap.querySourceFeatures('stationMajor').some(f=>f.properties.id===id&&f.properties.atlas_name),id,{timeout:10000});
  await page.waitForTimeout(1000);
  const cold=await state();
  await page.evaluate(()=>window.fixtureMap.jumpTo({zoom:7.15}));
  await page.waitForTimeout(1000);const upper=await state();
  await page.evaluate(()=>window.fixtureMap.jumpTo({zoom:6.7}));
  await page.waitForTimeout(1000);const back=await state();
  const lifecycle=await page.evaluate(async ({id,id2,id3,curated,provider,other})=>{
    const map=window.fixtureMap,src=map.getSource('stationMajor');
    const orig=src.serialize().data;
    if(!orig||orig.type!=='FeatureCollection'||!orig.features.some(f=>f.properties.id===id&&f.properties.atlas_name))throw new Error('Not the real localized data');
    const frames=[], gl=map.getCanvas().getContext('webgl2');let phase='steady';
    const pix=(pos,isMajor=false)=>{const {x,y}=map.project(pos), w=121,h=53;const a=new Uint8Array(w*h*4);gl.readPixels(Math.floor(x)-60,gl.drawingBufferHeight-Math.floor(y)-26,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);let n=0;for(let i=0;i<a.length;i+=4)if(isMajor ? a[i+1]>130&&a[i+1]>a[i]+65&&a[i+1]>a[i+2]+45 : a[i]>135&&a[i+2]>110&&a[i]>a[i+1]+50&&a[i+2]>a[i+1]+45)n++;return n;};
    const take=()=>{
      const rows=map.queryRenderedFeatures().filter(f=>f.layer.type==='symbol'&&[id,id2,id3].includes(f.properties.id));
      frames.push({phase,ms:performance.now(),providers:map.querySourceFeatures('stations').filter(f=>f.properties.id===id).length,
        names:rows.map(f=>[f.source,f.properties.id,f.properties.osm_ids??null]),pixels:{curated:pix(curated,true),provider:pix(provider),neighbour:pix(other)}, owners:map.style.placement?.__atlasStationOwners?[...map.style.placement.__atlasStationOwners]:[],preferred:map.querySourceFeatures('stationMajor').filter(f=>f.properties.id===id&&f.properties.atlas_name).length,
        urgent:globalThis.__atlasUrgent?.length??0});
    };
    map.on('render',take);
    async function record(name,cb,ms=700){phase=name;cb();const start=performance.now();await new Promise(done=>{
       const tick=()=>{if(performance.now()-start>=ms){done();return;}map.triggerRepaint();requestAnimationFrame(tick);};tick();
    });}
    await record('steady',()=>{});
    await record('empty',()=>src.setData({type:'FeatureCollection',features:[]}));
    await record('restore',()=>src.setData(orig));
    await record('rapid',()=>{src.setData({type:'FeatureCollection',features:[]});setTimeout(()=>src.setData(orig),65);});
    await record('zoom-provider-threshold',()=>map.jumpTo({zoom:8.5}),1300);
    await record('zoom-return',()=>map.jumpTo({zoom:6.7}),1000);
    map.off('render',take);
    return {frames,transitions:globalThis.__atlasOwnerTransitions??[]};
  },{id,id2,id3,curated,provider,other});
  rows.push({test,during,cold,upper,back,network,errors,lifecycle});
 console.log(JSON.stringify({arm,test,during,cold,upper,back,errors}));
  await context.close();
  } catch(error){rows.push({test,fixtureError:String(error),stack:error.stack.split('\n').slice(0,5)});}
 }
 await writeFile(`label-evidence/full-app-${arm}.json`,JSON.stringify({arm,base:sha(baseCode),lib:sha(patch),rows},null,2)+'\n');
}finally{await browser.close();await server.close();}
if(rows.some(r=>r.fixtureError))process.exitCode=1;
