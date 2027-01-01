import {installEmptyMapProviders,emptyReferenceFixture} from './browser-renderer-fixture.mjs';
import {launchBrowser} from './browser.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {readFile,mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import geojsonvt from 'geojson-vt';
import {waitUntil} from './wait-until.mjs';
import {platformExtent} from '../styles/platform-length.mjs';
import {stationScFontReady,stationTcFontReady,withFontFailureDiagnostics} from './platform-font-ready.mjs';
import {waitForMapReady} from './browser-map-ready.mjs';

// Complete OSM platform areas from the three reported stations, encoded with
// the provider's real tile contract (typed identity/name, no ref or length).
const fixture=JSON.parse(await readFile(new URL('../tests/fixtures/platform-stations.json',import.meta.url)));
const platforms=fixture.stations.flatMap(s=>s.platforms),byId=new Map(platforms.map(f=>[f.properties.id,f]));
const index=geojsonvt({type:'FeatureCollection',features:platforms.map(f=>({...f,properties:{id:f.properties.id,name:f.properties.name}}))},{maxZoom:22,indexMaxZoom:17,extent:4096});
const archive=Buffer.alloc(130);archive.write('PMTiles');archive[7]=3;
for(const [offset,value] of [[8,127],[16,1],[24,128],[32,2],[40,130],[56,130]])archive.writeBigUInt64LE(BigInt(value),offset);
archive[96]=1;archive[97]=archive[98]=archive[99]=1;archive[101]=22;
for(const [offset,value] of [[102,-1800000000],[106,-850000000],[110,1800000000],[114,850000000]])archive.writeInt32LE(value,offset);
archive.write('{}',128);
const base=(process.env.MAP_BASE_URL||'http://127.0.0.1:4173/').replace(/\/?$/,'/'),glyphFile=process.env.ATLAS_BROWSER_GLYPHS;
const browser=await launchBrowser({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
await mkdir('browser-review',{recursive:true});
try{for(const [kind,width,height] of [['desktop',1365,900],['mobile',412,915]]){
 const page=await browser.newPage({viewport:{width,height},hasTouch:kind==='mobile',deviceScaleFactor:kind==='mobile'?2:1,serviceWorkers:'block'}),errors=[],requests=[];
 await installEmptyMapProviders(page.context(),base,{firstParty:'network'});
 // Deterministic installed fonts: every Chinese candidate name is a stand-in
 // built from the packaged font, partial as on Windows (Microsoft JhengHei
 // has no Simplified forms; neither has Extension B). Page fonts take
 // precedence over installed fonts of the same name.
 await page.addInitScript(()=>{
  const stand=(names,file,unicodeRange)=>{for(const name of names)document.fonts.add(new FontFace(name,`url(fonts/${file})`,{unicodeRange}));};
  stand(['Noto Sans TC','Noto Sans CJK TC','Source Han Sans TC','PingFang TC','Microsoft JhengHei'],'atlas-cjk-tc-v1.woff2','U+3000-987E,U+9880-9FFF,U+F900-FAFF');
  stand(['Noto Sans SC','Noto Sans CJK SC','Source Han Sans SC','PingFang SC','Microsoft YaHei','Hiragino Sans GB'],'atlas-cjk-sc-v1.woff2','U+3000-9FFF,U+F900-FAFF');
 });
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('https://tuiles.enliberte.fr/planet.pmtiles',route=>route.fulfill({body:archive,contentType:'application/octet-stream'}));
 if(glyphFile)await page.route('https://tuiles.enliberte.fr/fonts/**',async route=>route.fulfill({body:await readFile(glyphFile),contentType:'application/x-protobuf'}));
 await page.route('**/data/**/index.json',route=>route.fulfill({json:{tiles:[]}}));
 await page.route('**/data/mainline-reference/**',route=>route.fulfill(emptyReferenceFixture(new URL(route.request().url()).pathname)));
 await page.route('https://openrailwaymap.app/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  const direct=ormVectorFixture(path,{'standard_railway_platforms':index}, ({layer,z,x,y})=>{if(layer==='standard_railway_platforms'&&z===15)requests.push(`${x}/${y}`);});
  if(direct)return route.fulfill(direct);
  if(path.startsWith('/api/feature/')){const f=byId.get(path.split('/').at(-1));assert.ok(f);await route.fulfill({json:{properties:{ref:f.properties.ref.split(';'),name:f.properties.name}}});}
  else await route.fulfill({json:{tilejson:'3.0.0',tiles:[`${base}review-station-tiles${path}/{z}/{x}/{y}.pbf`],minzoom:0,maxzoom:22}});
 });
 await page.route('**/review-station-tiles/**',route=>{
  const response=ormVectorFixture(new URL(route.request().url()).pathname.split('/review-station-tiles')[1],{'standard_railway_platforms':index}, ({layer,z,x,y})=>{if(layer==='standard_railway_platforms'&&z===15)requests.push(`${x}/${y}`);});
  assert.ok(response,'Recognized local fixture tile URL');
  return route.fulfill(response);
 });
 // Nothing per platform may go to OSM; lengths come from the provider's tiles.
 await page.route(/api\.openstreetmap\.org|overpass-api\.de/,route=>{errors.push(`Unexpected OSM request ${route.request().url()}`);return route.abort();});
 // Hold candidate responses to prove startup does not establish TC selection.
 const tcFont=new URL('fonts/atlas-cjk-tc-v1.woff2',base).href;
 let releaseTcFonts;
 const tcFontsReleased=new Promise(resolve=>{releaseTcFonts=resolve;});
 const holdTcFont=async route=>{await tcFontsReleased;return route.fallback();};
 await page.route(tcFont,holdTcFont);
 const tcRequest=page.waitForRequest(tcFont,{timeout:30000}).then(()=>null,error=>error);
 try{
 await page.goto(base+'?mode=infrastructure&language=zh-Hant&background=plain&relief=0&stations=0&names=0&inactive=0&trackCounts=0&transport=0&destinations=0&constraints=0#19/35.1167/129.0440',{waitUntil:'domcontentloaded'});
 await waitForMapReady(page, errors);
 await page.evaluate(async platforms=>{window.reviewMap=(await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src)).map;window.platformGeometries=Object.fromEntries(platforms.map(f=>[f.properties.id,f]));window.platformScreenAnchor=(await import('./platform-length.mjs')).platformScreenAnchor;},platforms);
  const requestError=await tcRequest;if(requestError)throw requestError;
  assert.equal(await page.evaluate(stationTcFontReady),false,'initial TC draw must wait for candidate selection, not only map startup');
 }finally{releaseTcFonts();await page.unroute(tcFont,holdTcFont);}
 await page.waitForFunction(stationTcFontReady,undefined,{timeout:30000});
 const drawHan=async()=>{await page.waitForFunction(()=>window.reviewMap.isStyleLoaded()&&window.reviewMap.getStyle()?.layers,undefined,{timeout:30000});await page.evaluate(async()=>{const map=window.reviewMap,stack=map.getStyle().layers.find(l=>l.id.startsWith('station-')&&l.type==='symbol').layout['text-font'].join(',');await map.style.glyphManager.getGlyphs({[stack]:[...'頓顿'].map(c=>c.codePointAt(0))});});};
 // The packaged font is fetched once Han glyphs are drawn with a partial font.
 await drawHan();
 await withFontFailureDiagnostics(page,kind,()=>page.waitForFunction(()=>document.fonts.check('24px "Atlas CJK TC"')&&window.reviewMap.style.glyphManager.localIdeographFontFamily.includes('Atlas CJK TC'),undefined,{timeout:30000}));
 const checkGlyphs=async code=>{
  const result=await waitUntil(page,async code=>{
   // Loading the packaged font replaces the style. Inspect one ready style
   // and retry if it changes while its glyphs are being generated.
   const map=window.reviewMap,layer=map.getStyle()?.layers?.find(l=>l.id.startsWith('station-')&&l.type==='symbol');
   if(!map.isStyleLoaded()||!layer)return false;
   const stack=layer.layout['text-font'].join(','),manager=map.style.glyphManager,ids=[...'汉岛华顿联车漢島華頓聯車'].map(c=>c.codePointAt(0));
   if(!stack.includes(`Atlas CJK ${code}`))return false;
   const glyphs=(await manager.getGlyphs({[stack]:ids}))[stack],entry=manager.entries[stack];
   if(map.style.glyphManager!==manager)return false;
   return {stack,font:entry.tinySDF?.ctx.font,visible:ids.every(id=>glyphs[id]?.bitmap.data.some(v=>v>0)),distinct:new Set(ids.map(id=>glyphs[id]?.bitmap.data.join(','))).size};
  },code,{timeout:30000});
  assert.ok(result.stack.includes(`Atlas CJK ${code}`));assert.ok(result.font.includes(`Atlas CJK ${code}`),'actual TinySDF canvas must use the packaged font');assert.equal(result.visible,true);assert.equal(result.distinct,12,'missing-character boxes must not replace Simplified fallback glyphs');
 };
 await checkGlyphs('TC');
 for(const station of fixture.stations){
  await page.evaluate(center=>window.reviewMap.jumpTo({center,zoom:19,bearing:0,pitch:0}),station.center);
  try{await waitUntil(page,async()=>{
   // A platform's ref comes from the provider API, which the app abandons after 5 s and asks again 30 s later; a busy runner can need that retry.
   // Renderer queries include buffered polygons whose bounding boxes touch the viewport even when their actual area is outside it. Require labels for complete fixture geometry that intersects it.
   const map=window.reviewMap,visible=[...new Set(map.queryRenderedFeatures({layers:['platform-areas']}).map(f=>f.properties.id))].filter(id=>window.platformScreenAnchor(window.platformGeometries[id],map)),data=(await map.getSource('platformNumbers').getData()).features;
   return visible.length>=2&&visible.every(id=>data.some(f=>f.properties.id===id&&f.properties.platform_length>0&&f.properties.length_estimated))&&data.every(f=>f.properties.ref===String(window.platformGeometries[f.properties.id]?.properties.ref||'').split(';').filter(Boolean).join(' / '));
  },undefined,{timeout:60000});}catch(error){console.error('PLATFORM_DIAGNOSTIC',station.name,requests,JSON.stringify(await page.evaluate(async()=>({zoom:window.reviewMap.getZoom(),bounds:window.reviewMap.getBounds(),areas:window.reviewMap.queryRenderedFeatures({layers:['platform-areas']}).map(f=>({properties:f.properties,geometry:f.geometry})),numbers:(await window.reviewMap.getSource('platformNumbers').getData()).features,visible:window.reviewMap.getStyle().layers.filter(l=>l.id.startsWith('platform-')).map(l=>({id:l.id,layout:l.layout}))}))));throw error;}
  const labels=await page.evaluate(async()=>(await window.reviewMap.getSource('platformNumbers').getData()).features.map(f=>f.properties));
  for(const p of labels){const f=byId.get(p.id);assert.ok(f);assert.equal(p.ref,f.properties.ref.split(';').filter(Boolean).join(' / '));assert.ok(p.platform_length>0&&p.platform_length<1200);if(f.geometry.type==='Polygon'&&p.platform_length)assert.ok(Math.abs(p.platform_length-platformExtent(f.geometry))<1,`${p.id}: tile-measured ${p.platform_length} vs complete outline ${platformExtent(f.geometry)}`);}
  // Symbol placement can trail the data update by a frame or two.
  await waitUntil(page,()=>window.reviewMap.queryRenderedFeatures({layers:['platform-numbers']}).length>0,undefined,{timeout:10000});
  await page.screenshot({path:`browser-review/platform-${station.name}-${kind}.png`});
  // A viewport at a platform's end excludes its full midpoint. The label must
  // remain visible and retain the complete-object length at maximum zoom.
  const f=station.platforms.find(f=>f.properties.ref),tip=f.geometry.coordinates[0][0],before=labels.find(p=>p.id===f.properties.id)?.platform_length;
  await page.evaluate(center=>window.reviewMap.jumpTo({center,zoom:22}),tip);
  await waitUntil(page,async id=>window.reviewMap.queryRenderedFeatures({layers:['platform-numbers']}).some(f=>f.properties.id===id&&f.properties.platform_length>0&&f.properties.ref),f.properties.id,{timeout:20000});
  const p=await page.evaluate(async id=>(await window.reviewMap.getSource('platformNumbers').getData()).features.find(f=>f.properties.id===id).properties,f.properties.id);
  if(before)assert.equal(p.platform_length,before);assert.equal(p.ref,f.properties.ref.split(';').join(' / '));
  await page.evaluate(center=>window.reviewMap.jumpTo({center,zoom:22,bearing:45,pitch:45}),tip);
  await waitUntil(page,async id=>window.reviewMap.queryRenderedFeatures({layers:['platform-numbers']}).some(f=>f.properties.id===id&&f.properties.platform_length>0&&f.properties.ref),f.properties.id,{timeout:20000});
  const anchor=await page.evaluate(async id=>{const map=window.reviewMap,f=(await map.getSource('platformNumbers').getData()).features.find(f=>f.properties.id===id),p=map.project(f.geometry.coordinates),c=map.getContainer();return {x:p.x,y:p.y,w:c.clientWidth,h:c.clientHeight};},f.properties.id);
  assert.ok(anchor.x>=0&&anchor.x<=anchor.w&&anchor.y>=0&&anchor.y<=anchor.h,'rotated/pitched platform label remains on screen');
  console.log(`PASS: ${kind} ${station.name}, complete area lengths, recorded numbers and visible end labels at zoom 22`);
 }
 if(await page.locator('#controls').isHidden())await page.locator('#controls-open').click();
 // Hold the real candidate-font responses to reproduce selection still being
 // pending after the global fallback already names SC. No elapsed-time guess.
 const scFont=new URL('fonts/atlas-cjk-sc-v1.woff2',base).href;
 let releaseScFonts;
 const scFontsReleased=new Promise(resolve=>{releaseScFonts=resolve;});
 const holdScFont=async route=>{await scFontsReleased;return route.fallback();};
 await page.route(scFont,holdScFont);
 // Handle an early page/setup failure even before this request is awaited.
 const scRequest=page.waitForRequest(scFont,{timeout:30000}).then(()=>null,error=>error);
 try{
  await page.selectOption('#language','zh-Hans');
  const requestError=await scRequest;if(requestError)throw requestError;
  await page.waitForFunction(()=>window.reviewMap.isStyleLoaded()&&window.reviewMap.style.glyphManager.localIdeographFontFamily.includes('Noto Sans SC'),undefined,{timeout:30000});
  assert.equal(await page.evaluate(stationScFontReady),false,'global SC candidates must not release the draw while selection is gated');
 }finally{releaseScFonts();await page.unroute(scFont,holdScFont);}
 await page.waitForFunction(stationScFontReady,undefined,{timeout:30000});
 await drawHan();
 await page.waitForFunction(()=>document.fonts.check('24px "Atlas CJK SC"')&&window.reviewMap.style.glyphManager.localIdeographFontFamily.includes('Atlas CJK SC'),undefined,{timeout:30000});
 await checkGlyphs('SC');
 // Finish already-queued source/style renderer work as well as font selection.
 // Keep the complete final predicate in one bounded wait, without a later sample.
 await page.waitForFunction(stationScFontReady,{requireMapLoaded:true},{timeout:30000});
 const counts=new Map();for(const id of requests)counts.set(id,(counts.get(id)||0)+1);assert.ok([...counts.values()].every(n=>n===1),'pans, zooms and font/style changes reuse measuring tiles');
 assert.deepEqual(errors,[]);console.log(`PASS: ${kind} both packaged CJK fonts load without blocking startup`);await page.close();
}}finally{await browser.close();}
