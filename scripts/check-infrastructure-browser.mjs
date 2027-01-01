import {installEmptyMapProviders,emptyReferenceFixture} from './browser-renderer-fixture.mjs';
import {launchBrowser} from './browser.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {readFile,mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import geojsonvt from 'geojson-vt';
import {waitUntil} from './wait-until.mjs';

// Synthetic geometry, with fields checked against OpenRailwayMap-vector
// 3c8942fa5c9403fe66fa91485ccec8c9e33a5436. The complete edge length is
// the recorded Tokyo fixture; its visible tile geometry is deliberately clipped.
const edge=JSON.parse(await readFile(new URL('../tests/fixtures/platform-edge.json',import.meta.url)));
const feature=(properties,type,coordinates)=>({type:'Feature',properties,geometry:{type,coordinates}});
const datasets={
 standard_railway_platform_edges:[edge.feature],
 standard_railway_platforms:[
  feature({id:'relation-9001',feature:'platform',name:'Island platform'},'Polygon',[[[139.76615,35.68135],[139.76630,35.68135],[139.76630,35.68170],[139.76615,35.68170],[139.76615,35.68135]]]),
  feature({id:'way-9002',feature:'platform'},'LineString',[[139.76662,35.6814],[139.76662,35.6816]]),
  feature({id:'node-9003',feature:'platform'},'Point',[139.7662,35.68135]),
 ],
 railway_signals:[feature({id:9004,railway:'signal',ref:'S12',caption:'Main signal',category0:'main',deactivated0:false,azimuth:90},'Point',[139.76650,35.68175]),feature({id:9999,railway:'buffer_stop',ref:'Buffer'},'Point',[139.766,35.68175])],
 standard_station_entrances:[feature({id:9005,label:'East entrance'},'Point',[139.76650,35.6812])],
 railway_line_high:[feature({id:9100,railway:'rail',usage:'main',service:'',feature:'rail'},'LineString',edge.feature.geometry.coordinates.map(([x,y])=>[x+.00005,y])),
  feature({id:9102,railway:'rail',usage:'main',service:'',feature:'rail'},'LineString',[[139.7659,35.68175],[139.7669,35.68175]]),
  feature({id:9101,railway:'rail',usage:'main',service:'',feature:'rail'},'LineString',[[121.4354,25.033],[121.6954,25.033]]),
 ],
};
const indexes=Object.fromEntries(Object.entries(datasets).map(([key,features])=>[key,geojsonvt({type:'FeatureCollection',features},{maxZoom:22,indexMaxZoom:17,extent:4096})]));
const refs={'relation-9001':['1','2'],'way-9002':['3'],'node-9003':['9']};
// Empty, valid PMTiles v3 basemap: keep this test independent of planet ranges.
const archive=Buffer.alloc(130);archive.write('PMTiles');archive[7]=3;
for(const [offset,value] of [[8,127],[16,1],[24,128],[32,2],[40,130],[56,130]])archive.writeBigUInt64LE(BigInt(value),offset);
archive[96]=1;archive[97]=archive[98]=archive[99]=1;archive[101]=22;
for(const [offset,value] of [[102,-1800000000],[106,-850000000],[110,1800000000],[114,850000000]])archive.writeInt32LE(value,offset);
archive.write('{}',128);
const gray=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMIDQ39DwAEAQH/NTimpQAAAABJRU5ErkJggg==','base64');
const base=(process.env.MAP_BASE_URL||'http://127.0.0.1:4173/').replace(/\/?$/,'/');
const glyphFile=process.env.ATLAS_BROWSER_GLYPHS;
const browser=await launchBrowser({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
await mkdir('browser-review',{recursive:true});
try{for(const [kind,width,height] of [['desktop',1365,900],['mobile',412,915]]){
 const page=await browser.newPage({viewport:{width,height},hasTouch:kind==='mobile',deviceScaleFactor:kind==='mobile'?2:1,serviceWorkers:'block'});
 await installEmptyMapProviders(page.context(),base,{firstParty:'network'});
 const errors=[],requests=[];
 page.on('console',message=>{if(message.type()==='error')console.error(kind,message.text());});page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(()=>{const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(kind,options){return get.call(this,kind,/^webgl2?$/.test(kind)?{...options,preserveDrawingBuffer:true}:options);};});
 await page.route('https://tuiles.enliberte.fr/planet.pmtiles',route=>route.fulfill({body:archive,contentType:'application/octet-stream'}));
 if(glyphFile)await page.route('https://tuiles.enliberte.fr/fonts/**',async route=>route.fulfill({body:await readFile(glyphFile),contentType:'application/x-protobuf'}));
 await page.route('**/data/**/index.json',route=>route.fulfill({json:{tiles:[]}}));
 await page.route('**/data/mainline-reference/**',route=>route.fulfill(emptyReferenceFixture(new URL(route.request().url()).pathname)));
 await page.route('https://openrailwaymap.app/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  const direct=ormVectorFixture(path,indexes);
  if(direct)return route.fulfill(direct);
  if(path.startsWith('/api/feature/')){
   requests.push(path);const id=path.split('/').at(-1);
   if(path.includes('standard_railway_platform_edges/')&&id==='349685435')await route.fulfill({json:edge.response});
   else if(path.includes('standard_railway_platforms/')&&refs[id])await route.fulfill({json:{properties:{ref:refs[id]}}});
   else await route.fulfill({status:404,body:''});
  }else await route.fulfill({json:{tilejson:'3.0.0',tiles:[`${base}review-tiles${path}/{z}/{x}/{y}.pbf`],minzoom:0,maxzoom:22}});
 });
 await page.route('**/review-tiles/**',route=>{
  const response=ormVectorFixture(new URL(route.request().url()).pathname.split('/review-tiles')[1],indexes);
  assert.ok(response,'Recognized local fixture tile URL');
  return route.fulfill(response);
 });
 await page.route('https://tiles.maps.eox.at/**',route=>route.fulfill({body:gray,contentType:'image/png'}));
 await page.route(/api\.openstreetmap\.org\/api\/0\.6\/(way|relation)|overpass-api\.de/,route=>{errors.push(`Unexpected OSM request ${route.request().url()}`);return route.abort();});
 await page.goto(base+'?mode=infrastructure&relief=0&stations=0&names=0&inactive=0&trackCounts=0&transport=0&destinations=0&constraints=0#17/35.6815/139.7664',{waitUntil:'domcontentloaded'});
 await page.waitForSelector('body[data-map-ready="true"]',{state:'attached',timeout:60000});
 await page.evaluate(async()=>{window.reviewMap=(await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src)).map;});
 await waitUntil(page,async()=>((await window.reviewMap.getSource('platformNumbers').getData()).features||[]).length===3,undefined,{timeout:20000});
 assert.equal(requests.filter(path=>path.includes('standard_railway_platform_edges')).length,0,'references need no length lookup at zoom 17');
 assert.deepEqual(await page.evaluate(async()=>(await window.reviewMap.getSource('platformNumbers').getData()).features.map(f=>f.properties.ref).sort()),['1 / 2','3','9']);
 assert.ok(await page.evaluate(async()=>(await window.reviewMap.getSource('platformLengths').getData()).features.some(f=>f.properties.ref==='1'&&!f.properties.platform_length)));
 await page.evaluate(()=>window.reviewMap.jumpTo({zoom:19}));
 // The app gives up on a provider request after 5 s and tries again 30 s
 // later (platform-length.mjs). A busy runner can delay even this check's
 // own answer past 5 s, so the wait covers one such retry.
 try{await waitUntil(page,async()=>(await window.reviewMap.getSource('platformLengths').getData()).features.some(f=>Math.abs(f.properties.platform_length-246.86183810409128)<.001),undefined,{timeout:45000});}catch(error){console.error(JSON.stringify({kind,requests,state:await page.evaluate(async()=>({zoom:window.reviewMap.getZoom(),edges:window.reviewMap.queryRenderedFeatures({layers:['platform-edges']}).map(f=>({properties:f.properties,geometry:f.geometry})),labels:await window.reviewMap.getSource('platformLengths').getData()}))}));throw error;}
 const lengthRequests=requests.filter(path=>path.includes('standard_railway_platform_edges')).length;
 assert.ok(lengthRequests===1||lengthRequests===2,`one length request, or one and its retry: ${lengthRequests}`);
 await page.waitForFunction(()=>['infrastructure-signal-points','infrastructure-entrance-points','platform-numbers'].every(id=>window.reviewMap.queryRenderedFeatures({layers:[id]}).length>0));
 assert.ok(await page.evaluate(()=>window.reviewMap.queryRenderedFeatures({layers:['infrastructure-signal-points']}).every(f=>f.properties.railway==='signal')));
 if(await page.locator('#controls').isHidden())await page.locator('#controls-open').click();
 await page.selectOption('#units','imperial');
 assert.ok(await page.evaluate(()=>JSON.stringify(window.reviewMap.getLayoutProperty('platform-lengths','text-field')).includes(' ft')));
 assert.equal(requests.filter(path=>path.includes('standard_railway_platform_edges')).length,lengthRequests,'units reuse the cached complete length');
 await page.selectOption('#units','metric');
 await page.waitForFunction(()=>window.reviewMap.queryRenderedFeatures({layers:['platform-lengths']}).some(f=>f.properties.platform_length>0));
 await page.locator('#collapse').click();
 await page.screenshot({path:`browser-review/infrastructure-${kind}.png`});
 for(const [layer,type,id] of [['infrastructure-signal-points','node','9004'],['infrastructure-entrance-points','node','9005'],['platform-points','node','9003']]){
  const point=await page.evaluate(layer=>{const map=window.reviewMap,f=map.queryRenderedFeatures({layers:[layer]})[0];if(!f)throw new Error(`No rendered ${layer}`);const p=map.project(f.geometry.coordinates);return {x:p.x,y:p.y};},layer);
  if(kind==='mobile')await page.locator('#map canvas').tap({position:point});
  else await page.locator('#map canvas').click({position:point});
  await page.waitForSelector('#details:not([hidden])');assert.equal(await page.locator(`#detail-content a[href="https://www.openstreetmap.org/${type}/${id}"]`).count(),1);
  const osm=page.getByRole('link',{name:'Open this '+type+' on OpenStreetMap',exact:true});
  assert.equal(await osm.getAttribute('href'),'https://www.openstreetmap.org/'+type+'/'+id);
  assert.ok(await osm.evaluate(a=>{
   const mark=getComputedStyle(a,'::after');
   return mark.content==='""'&&mark.clipPath.startsWith('polygon(')&&parseFloat(mark.width)>0&&
    mark.backgroundColor===getComputedStyle(a).color;
  }),'the external indicator is drawn independently of text fonts');
  if(id==='9004'){
   const choice=page.locator('#detail-content .object-choices select');
   const options=await choice.locator('option').allTextContents();
   assert.match(options[0],/Signal .*node 9004/);
   const target=options.findIndex(label=>label.endsWith('Way 9102'));
   assert.ok(target>0,'the track under the signal is selectable');
   await choice.focus();
   for(let i=0;i<target;i++)await page.keyboard.press('ArrowDown');
   assert.equal(await choice.evaluate(el=>document.activeElement===el&&el.selectedIndex),target);
   assert.equal(await page.locator('#detail-content a[href="https://www.openstreetmap.org/way/9102"]').count(),1);
   await page.keyboard.press('Home');
   assert.equal(await page.locator('#detail-content a[href="https://www.openstreetmap.org/node/9004"]').count(),1);
  }
  await page.locator('#details-close').click();
 }
 await page.locator('#controls-open').click();
 await page.locator('[data-mode="speed"]').click();
 await page.waitForFunction(()=>['platform-edges','platform-numbers','platform-lengths','infrastructure-signal-points','infrastructure-entrance-points'].every(id=>window.reviewMap.getLayoutProperty(id,'visibility')==='none'));
 await page.locator('[data-mode="infrastructure"]').click();
 await page.locator('#settings-open').click();
 await page.locator('#labels').uncheck();
 assert.ok(await page.evaluate(()=>['platform-numbers','platform-lengths','infrastructure-signal-references','infrastructure-entrance-references'].every(id=>window.reviewMap.getLayoutProperty(id,'visibility')==='none')&&window.reviewMap.getLayoutProperty('infrastructure-signal-points','visibility')==='visible'));
 await page.locator('#labels').check();
 await page.evaluate(()=>window.reviewMap.jumpTo({zoom:18}));
 await waitUntil(page,async()=>{const data=await window.reviewMap.getSource('platformLengths').getData();return data.features.some(f=>f.properties.ref==='1')&&data.features.every(f=>!f.properties.platform_length);});
 assert.equal(requests.filter(path=>path.includes('standard_railway_platform_edges')).length,lengthRequests,'the complete length is not fetched again');
 if(kind==='desktop'){
  const railPoint=[121.594,25.033];
  await page.evaluate(()=>window.reviewMap.jumpTo({center:[121.5654,25.033],zoom:11.2}));
  if(await page.locator('#settings-close').isVisible())await page.locator('#settings-close').click();
  if(await page.locator('#controls').isHidden())await page.locator('#controls-open').click();
  const sampleBackground=async mode=>{
   if(mode!=='noEdge')await page.locator(`[data-background="${mode}"]`).click();
   return page.evaluate(async ([point,mode])=>{
    const map=window.reviewMap, canvas=map.getCanvas();
    const lines='infrastructure-tracks', casing='hybrid-infrastructure-tracks-casing';
    const p=map.project(point);
    const probe=document.createElement('canvas');probe.width=canvas.width;probe.height=canvas.height;
    const ctx=probe.getContext('2d',{willReadFrequently:true});
    const dpr=canvas.width/canvas.clientWidth;
    const x=Math.round(p.x*dpr), yc=Math.round(p.y*dpr), dy=Math.ceil(9*dpr);
    const matches=(row,colour)=>row.reduce((n,v,i)=>i%4===0&&colour(v,row[i+1],row[i+2])?n+1:n,0);
    const collect=()=>{
     ctx.clearRect(0,0,probe.width,probe.height);
     ctx.drawImage(canvas,0,0);
     const line=ctx.getImageData(x,yc-dy,1,dy*2+1).data;
     const rendered=id=>map.queryRenderedFeatures({layers:[id]}).length;
     return {
      rail:rendered(lines),casing:rendered(casing),
      blue:matches(line,(r,g,b)=>r<60&&g>65&&g<115&&b>145),
      pale:matches(line,(r,g,b)=>r>175&&g>175&&b>160),
      photo:matches(line,(r,g,b)=>Math.abs(r-85)<3&&Math.abs(g-85)<3&&Math.abs(b-85)<3),
     };
    };
    // A same-scene negative control: remove only the edge, not the
    // photograph or the coloured track. Restore it before switching views.
    if(mode==='noEdge')map.setLayoutProperty(casing,'visibility','none');
    try {
     let result;
     for(let i=0;i<70;i++){
      result=collect();
      if(mode==='hybrid'?result.rail&&result.casing&&result.blue&&result.pale&&result.photo:
         mode==='noEdge'?result.rail&&!result.casing&&result.blue&&!result.pale&&result.photo:
         mode==='satellite'?!result.rail&&!result.casing&&!result.blue&&result.photo:
         result.rail&&!result.casing&&result.blue)return result;
      await new Promise(resolve=>setTimeout(resolve,200));
     }
     const px=ctx.getImageData(x,yc-dy,1,dy*2+1).data;
     return {...result,profile:Array.from({length:dy*2+1},(_,i)=>Array.from(px.slice(i*4,i*4+3)))};
    } finally {if(mode==='noEdge')map.setLayoutProperty(casing,'visibility','visible');}
   },[railPoint,mode]);
  };
  const map=await sampleBackground('map');
  assert.ok(map.rail&&map.blue&&!map.casing,JSON.stringify({map}));
  const satellite=await sampleBackground('satellite');
  assert.ok(satellite.photo&&!satellite.rail&&!satellite.casing&&!satellite.blue,JSON.stringify({satellite}));
  const hybrid=await sampleBackground('hybrid');
  assert.ok(hybrid.rail&&hybrid.casing&&hybrid.blue&&hybrid.pale&&hybrid.photo,JSON.stringify({hybrid}));
  const noEdge=await sampleBackground('noEdge');
  assert.ok(noEdge.rail&&noEdge.blue&&noEdge.photo&&!noEdge.casing&&!noEdge.pale,JSON.stringify({noEdge}));
  const carto=await sampleBackground('carto');
  assert.ok(carto.rail&&carto.blue&&!carto.casing,JSON.stringify({carto}));
  console.log('Hybrid rail pixel check at z11.2',JSON.stringify({map,satellite,hybrid,noEdge,carto}));
 }
 assert.deepEqual(errors,[]);console.log(`PASS: ${kind} real vector rendering, typed platform references, full lengths, mapped point links, labels and view switching`);await page.close();
}}finally{await browser.close();}
