// Policy-safe integration check: real Railway Atlas and MapLibre, but locally
// generated OpenRailwayMap-shaped tiles. NEVER download provider tiles in CI.
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {RAIL_TILE_RANGES,RAIL_COMPOSITE_PATHS} from '../styles/rail-source-catalog.mjs';
import {checkRailRecoveryWithoutIdle} from './rail-recovery-browser-fixture.mjs';
import geojsonvt from 'geojson-vt';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {launchBrowser} from './browser.mjs';
import {WUHAN_ZOOMS,checkWuhanRailZoom,readWuhanRail,assertWuhanRail} from './wuhan-rail-browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {observeRequiredBrowserLibraries} from './required-browser-libraries.mjs';

const base=(process.env.ATLAS_FIXTURE_BASE_URL||process.env.MAP_BASE_URL||'http://127.0.0.1:4173/').replace(/\/?$/,'/');
const line={type:'Feature',properties:{id:'fixture-wuhan-mainline',feature:'rail',railway:'rail',state:'present',usage:'main',service:'',maxspeed:250,gaugeint0:1435},
  geometry:{type:'LineString',coordinates:[[113.8,30.42],[114.35,30.58],[114.92,30.65]]}};
const indexes=Object.fromEntries(['speed_railway_line_low','standard_railway_line_low','railway_line_high'].map(layer=>[layer,
  geojsonvt({type:'FeatureCollection',features:[line]},{maxZoom:16,indexMaxZoom:7,extent:4096,buffer:64})]));
// Count transport must exercise nonempty bytes with both logical station
// layers; an empty response would not measure redundant payload copies.
for(const [layer,feature] of [
 ['standard_railway_text_stations',{type:'Feature',geometry:{type:'Point',coordinates:[114.4,30.586]},properties:{id:'fixture-station',name:'Fixture Wuhan',feature:'station',station:'train',state:'present'}}],
 ['standard_railway_grouped_station_areas',{type:'Feature',geometry:{type:'Polygon',coordinates:[[[114.39,30.58],[114.41,30.58],[114.41,30.592],[114.39,30.592],[114.39,30.58]]]},properties:{id:'fixture-area'}}],
])indexes[layer]=geojsonvt({type:'FeatureCollection',features:[feature]},{maxZoom:16,indexMaxZoom:7,extent:4096,buffer:64});
const browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
const context=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block'});
const outage={enabled:false,allowSuccess:false,path:null,otherPath:null,recoveredPaths:new Set()},ledger=[];
const errors=[],requests={metadata:0,tiles:0,trackDependencies:[],localizedStationTiles:[],missingReferer:[],missingUserAgent:[]};
await mkdir('browser-review',{recursive:true});
// #254: a provider tile whose requested layer is present but has no features is
// a valid empty tile. Serve every empty layer that way on a fresh page and
// require no repeated tile request, no outage status and no page error.
async function checkNamedEmptyTiles(){
  const page=await context.newPage(),counts=new Map(),emptyPaths=new Set(),pageErrors=[];
  page.on('pageerror',error=>pageErrors.push(error.message));
  try{
    await page.route('https://openrailwaymap.app/**',route=>{
      const path=new URL(route.request().url()).pathname;
      const tile=/^\/([a-z_,]+)\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/.exec(path);
      if(!tile)return route.fulfill({status:404,body:''});
      counts.set(path,(counts.get(path)||0)+1);
      const [,group,z,x,y]=tile;
      if(group.split(',').every(layer=>!indexes[layer]?.getTile(Number(z),Number(x),Number(y))?.features.length))emptyPaths.add(path);
      return route.fulfill(ormVectorFixture(path,indexes,undefined,{emptyLayers:true}));
    });
    await page.goto(base+'?mode=infrastructure&language=en&relief=0&inactive=0&transport=0&destinations=0&constraints=0#7/30.55/114.4',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('body[data-map-ready="true"]',{timeout:90000});
    await page.evaluate(async()=>{const map=(await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src)).map;
      await Promise.race([new Promise(resolve=>map.loaded()?resolve():map.once('idle',resolve)),new Promise(resolve=>setTimeout(resolve,30000))]);});
    // Longer than the first provider retry delay: a rejected tile would repeat.
    await page.waitForTimeout(7000);
    const status=await page.evaluate(()=>{const element=document.getElementById('map-status');return {error:element.classList.contains('error'),text:element.textContent};});
    const repeated=[...counts].filter(([,count])=>count>1);
    assert.ok(emptyPaths.size>0,'the fixture must serve named empty provider tiles');
    assert.deepEqual(repeated,[],'named empty tiles must not be retried');
    assert.equal(status.error,false,`named empty tiles must not raise an outage status: ${status.text}`);
    assert.deepEqual(pageErrors,[]);
    return {tiles:counts.size,namedEmpty:emptyPaths.size,status:status.text};
  }finally{await page.close();}
}
try {
  // This also fixtures fonts, imagery and the basemap, avoiding unrelated
  // external services during the browser integration check.
  await installEmptyMapProviders(context,base,{firstParty:process.env.MAP_BASE_URL?'network':'fixture'});
  await context.addInitScript(()=>{
    const post=Worker.prototype.postMessage;
    const calls=window.__atlasTrackTransfer=[];
    Worker.prototype.postMessage=function(message,transfer,...rest){
      if(Array.isArray(message?.tiles)&&Array.isArray(message?.areas)&&Array.isArray(message?.stations)&&Array.isArray(transfer)){
        const table=[...message.areas,...message.stations],unique=new Set(table.map(t=>t.data));
        calls.push({entries:table.length,stationBuffers:unique.size,transferBuffers:transfer.length,
          stationLogicalBytes:table.reduce((n,t)=>n+t.data.byteLength,0),
          stationTransferredBytes:[...unique].reduce((n,data)=>n+data.byteLength,0),
          totalBytes:transfer.reduce((n,data)=>n+data.byteLength,0)});
      }
      return post.call(this,message,transfer,...rest);
    };
  });
  const page=await context.newPage();
  const requiredLibraries=process.env.MAP_BASE_URL?observeRequiredBrowserLibraries(page,base):null;
  const outstanding=new Set(),firstPartyFailures=[];
  page.on('request',request=>outstanding.add(request));
  page.on('requestfinished',request=>{outstanding.delete(request);ledger.push({event:'finished',url:request.url(),at:Date.now()});});
  page.on('requestfailed',request=>{
    outstanding.delete(request);ledger.push({event:'failed',url:request.url(),failure:request.failure(),at:Date.now()});
    if(request.url().startsWith(base))firstPartyFailures.push({url:request.url(),failure:request.failure()});
  });
  page.on('response',response=>{
    if(new URL(response.url()).pathname.endsWith('.pmtiles'))ledger.push({event:'archive-response',url:response.url(),status:response.status(),range:response.request().headers().range,headers:response.headers(),at:Date.now()});
    if(response.url().startsWith(base)&&response.status()>=400)firstPartyFailures.push({url:response.url(),status:response.status()});
  });
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')ledger.push({event:'console-error',text:message.text(),at:Date.now()});});
  // Page fixtures take precedence over the common context-level network guard.
  // Every would-be provider request is intercepted, including tile bodies.
  // Inspect the *actual browser-generated* headers without sending any request
  // to the public service, and without spoofing Referer or User-Agent.
  await page.route('https://openrailwaymap.app/**',async route=>{
    const request=route.request(),headers=await request.allHeaders(),url=new URL(request.url());
    const ref=headers.referer;
    if(!ref || new URL(ref).origin!==new URL(base).origin)requests.missingReferer.push(url.pathname);
    if(!headers['user-agent'])requests.missingUserAgent.push(url.pathname);
    const path=url.pathname;
    if(path.startsWith('/api/'))return route.fulfill({status:404,body:''});
    const tileMatch=/^\/(?:__orm-fixture\/)?([a-z_,]+)\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/.exec(path);
    if(tileMatch){
      requests.tiles++;
      const [,group,z,x,y]=tileMatch,endpoint=group.split(',')[0],tile=indexes[endpoint]?.getTile(Number(z),Number(x),Number(y));
      if(!path.startsWith('/__orm-fixture/')&&Object.hasOwn(RAIL_COMPOSITE_PATHS,endpoint))
        assert.equal(group,RAIL_COMPOSITE_PATHS[endpoint],'known public datasets must use their physical composite endpoint');
      // The local catalogue now gives visible rail geometry the SAME direct
      // URLs as track-count inputs. Count their union after pool sharing.
      // Localized station display requests (?lang=...) were excluded by the
      // old /__orm-fixture split and remain separately recorded, not mistaken
      // for duplicate raw station inputs. Physical ceilings are 45/+9 after
      // station-area and station-point aliases share the same endpoint.
      if(z==='14'&&endpoint==='standard_railway_text_stations'&&url.search)requests.localizedStationTiles.push(path+url.search);
      if(z==='14'&&!url.search&&['railway_line_high','standard_railway_grouped_station_areas','standard_railway_text_stations'].includes(endpoint))requests.trackDependencies.push(path);
      if(outage.enabled&&endpoint==='railway_line_high'&&z==='7'){
        if(tile?.features.length)outage.path ||= path;
        else outage.otherPath ||= path;
        if([outage.path,outage.otherPath].includes(path))await outage.waitForRetry?.(path);
        if([outage.path,outage.otherPath].includes(path)&&!outage.allowSuccess&&!outage.recoveredPaths.has(path)){
          ledger.push({url:request.url(),path,status:520,at:Date.now()});
          return route.fulfill({status:520,body:'synthetic temporary rail outage'});
        }
      }
      ledger.push({url:request.url(),path,status:200,at:Date.now()});
      const response=ormVectorFixture(path.startsWith('/__orm-fixture/') ? path.slice('/__orm-fixture'.length) : path,indexes);
      assert.ok(response,'Composite ORM tiles must have a synthetic MVT fixture');
      return route.fulfill(response);
    }
    requests.metadata++;
    const endpoint=path.split('/').filter(Boolean)[0];
    assert.ok(!Object.hasOwn(RAIL_TILE_RANGES,endpoint),'Known catalogue source must not fetch metadata: '+endpoint);
    ledger.push({url:request.url(),path,status:200,metadata:true,at:Date.now()});
    assert.match(endpoint||'',/^[a-z_]+$/,'Recognized fixture TileJSON endpoint: '+path);
    return route.fulfill({json:{tilejson:'3.0.0',minzoom:0,maxzoom:22,
      tiles:['https://openrailwaymap.app/__orm-fixture/'+endpoint+'/{z}/{x}/{y}.pbf']}});
  });
  await page.goto(base+'?mode=speed&language=en&relief=0&inactive=0&transport=0&destinations=0&constraints=0#6/30.55/114.4',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('body[data-map-ready="true"]',{timeout:90000});
  ledger.push({event:'initial-map-ready',at:Date.now()});
  // MapLibre can initialize even when its stylesheet failed. Validate only
  // required library responses now, before unrelated z14/recovery checks.
  const libraryAssets=await requiredLibraries?.assertReady();
  await page.evaluate(async()=>{window.fixtureMap=(await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src)).map;});
  // Negative control: the former generic TileJSON fallback must fail in the
  // real client. This archive is not attached to the map or its error state.
  if(process.env.MAP_BASE_URL)await page.route('https://fixture.invalid/invalid.pmtiles',route=>route.fulfill({json:{tilejson:'3.0.0',minzoom:0,maxzoom:16,tiles:['https://fixture.invalid/{z}/{x}/{y}']}}));
  const archiveContract=process.env.MAP_BASE_URL?await page.evaluate(async()=>{
    const archive=new pmtiles.PMTiles('https://tuiles.enliberte.fr/planet.pmtiles');
    const header=await archive.getHeader(),metadata=await archive.getMetadata(),tile=await archive.getZxy(0,0,0),missing=await archive.getZxy(7,104,52);
    let rejected;try{await new pmtiles.PMTiles('https://fixture.invalid/invalid.pmtiles').getHeader();}catch(error){rejected=error.message;}
    return {rejected,version:header.specVersion,entries:header.numTileEntries,metadata,bytes:tile.data.byteLength,missing:missing===undefined};
  }):null;
  if(archiveContract)assert.deepEqual(archiveContract,{rejected:'Wrong magic number for PMTiles archive',version:3,entries:1,metadata:{vector_layers:[]},bytes:0,missing:true});
  const visible=id=>page.waitForFunction(id=>window.fixtureMap.queryRenderedFeatures({layers:[id]})
    .some(f=>f.properties.id==='fixture-wuhan-mainline'),id,{timeout:60000});
  await visible('speed-overview');
  await page.evaluate(()=>window.fixtureMap.jumpTo({center:[114.4,30.55],zoom:7}));
  await visible('speed-tracks');
  // Exercise the same city-centred active-Infrastructure diagnostic as the
  // self-hosted audit, using only this generated provider-shaped geometry.
  await page.locator('[data-mode="infrastructure"]').click();
  const wuhan=[];
  for(const zoom of WUHAN_ZOOMS) {
    wuhan.push(await checkWuhanRailZoom(page,zoom));
    await page.screenshot({path:`browser-review/orm-fixture-wuhan-infrastructure-z${zoom}.png`});
  }
  // Negative control: decoded data must not pass when the active style filters
  // every line out. Another thematic layer cannot mask that failure.
  await checkWuhanRailZoom(page,7);
  const infrastructureFilter=await page.evaluate(()=>window.fixtureMap.getFilter('infrastructure-tracks'));
  await page.evaluate(()=>window.fixtureMap.setFilter('infrastructure-tracks',['==',['get','id'],'absent-fixture-id']));
  await page.waitForFunction(()=>window.fixtureMap.loaded());
  const filtered=await readWuhanRail(page,7);
  assert.ok(filtered.providerPresentRail>0,'Negative control retains decoded railway geometry');
  assert.throws(()=>assertWuhanRail(filtered,7),/WUHAN_TRACKS_NOT_RENDERED/);
  await page.evaluate(filter=>window.fixtureMap.setFilter('infrastructure-tracks',filter),infrastructureFilter);
  await checkWuhanRailZoom(page,7);
  assert.equal(requests.metadata,0,'Known catalogue sources require zero metadata requests');
  assert.ok(requests.tiles>0,'Synthetic railway tiles must be requested');
  assert.deepEqual(requests.missingReferer,[], 'Chromium must send a genuine site-origin Referer for provider requests');
  assert.deepEqual(requests.missingUserAgent,[], 'Chromium must supply its own User-Agent');
  const attribution=await page.locator('.maplibregl-ctrl-attrib').innerText();
  // Collapsed attribution may not expose text until clicked.
  if(!attribution.includes('OpenRailwayMap'))await page.locator('.maplibregl-ctrl-attrib-button').click();
  assert.match(await page.locator('.maplibregl-ctrl-attrib').innerText(),/OpenRailwayMap/);
  assert.deepEqual(errors,[]);
  await page.screenshot({path:'browser-review/orm-fixture-wuhan-z7.png'});

  // Measure a real 1280x800 Infrastructure-view interaction at z14. The
  // request list records the union of direct z14 geometry/dependency URLs after get() has
  // applied its exact-URL in-flight sharing/cache, i.e. actual fixture-network
  // requests rather than the counter's logical candidates.
  requests.trackDependencies.length=0;
  await page.goto(base+'?mode=infrastructure&language=en&relief=0&inactive=0&transport=0&destinations=0&constraints=0#14/30.55/114.4',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('body[data-map-ready="true"]',{timeout:90000});
  await page.evaluate(async()=>{window.fixtureMap=(await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src)).map;});
  await page.waitForFunction(()=>window.fixtureMap.loaded(),null,{timeout:60000});
  const dependencySnapshot=()=>{
    const urls=[...requests.trackDependencies],byDataset={};
    for(const path of urls){const dataset=path.split('/')[1];byDataset[dataset]=(byDataset[dataset]||0)+1;}
    return {requests:urls.length,unique:new Set(urls).size,byDataset};
  };
  // The request set is the regression subject. MapLibre may legitimately
  // collision-hide every track-count symbol, so do not gate the measurement on
  // queryRenderedFeatures(); loaded() above waits for the requested source work.
  const initial=dependencySnapshot();

  assert.ok(initial.requests>0,'z14 Infrastructure interaction must exercise track-count dependencies');
  assert.equal(initial.requests,initial.unique,'shared/cache-completed track dependencies should not hit the fixture network twice');
  for(const endpoint of ['railway_line_high','standard_railway_text_stations'])
    assert.ok(initial.byDataset[RAIL_COMPOSITE_PATHS[endpoint]]>0,'must exercise rail and station physical dependencies');
  assert.ok(initial.requests<=45,`z14 fixture request amplification regressed: ${JSON.stringify(initial)}`);
  try {
    await page.evaluate(()=>new Promise((resolve,reject)=>{
      const map=window.fixtureMap,mapErrors=[];
      const onError=event=>mapErrors.push({sourceId:event.sourceId,message:event.error?.message});
      const cleanup=()=>{clearTimeout(timer);map.off('idle',onIdle);map.off('error',onError);};
      const onIdle=()=>{cleanup();resolve();};
      // loaded() can be true with errored tiles; keep the genuine idle gate,
      // but make missing/broken deployed data fail with evidence, not hang.
      const timer=setTimeout(()=>{
        const state={loaded:map.loaded(),tilesLoaded:map.areTilesLoaded(),moving:map.isMoving(),
          sources:Object.fromEntries(Object.keys(map.getStyle().sources).map(id=>[id,map.isSourceLoaded(id)])),mapErrors};
        cleanup();reject(new Error('Map did not become idle within 60000ms after pan: '+JSON.stringify(state)));
      },60000);
      map.on('error',onError);
      map.once('idle',onIdle);
      map.panBy([512,0],{duration:0});
    }));
  } catch(error) {
    throw new Error(error.message+'; browser diagnostics: '+JSON.stringify({
      outstanding:[...outstanding].map(request=>request.url()),firstPartyFailures,pageErrors:errors,
    }),{cause:error});
  }
  const afterPan=dependencySnapshot(),panAdded=afterPan.requests-initial.requests;
  const workerTransfers=await page.evaluate(()=>window.__atlasTrackTransfer.filter(t=>t.entries>0));
  assert.ok(workerTransfers.some(t=>t.stationTransferredBytes>0),'real worker must receive a nonempty composite station body');
  console.log('TRACK_TRANSFER '+JSON.stringify({initial,afterPan,panAdded,workerTransfers}));
  assert.ok(workerTransfers.every(t=>t.stationBuffers*2===t.entries),'each station halo offset must share one physical buffer');
  assert.equal(afterPan.requests,afterPan.unique,'one-tile pan must retain exact-URL request deduplication');
  assert.ok(panAdded<=9,`z14 one-tile pan amplification regressed: ${JSON.stringify({initial,afterPan,panAdded})}`);
  await page.screenshot({path:'browser-review/orm-fixture-wuhan-z14-track-count.png'});
  assert.deepEqual(requests.missingReferer,[], 'z14 dependency requests must keep genuine site-origin Referer');
  assert.deepEqual(requests.missingUserAgent,[], 'z14 dependency requests must keep genuine User-Agent');
  assert.deepEqual(errors,[]);
  assert.equal(requests.metadata,0,'All catalogue sources still bypass metadata through z14 and pan');
  const recovery=await checkRailRecoveryWithoutIdle({page,base,outage,setupDelay:Number(process.env.FIXTURE_SETUP_DELAY)||0,captureDelay:Number(process.env.FIXTURE_CAPTURE_DELAY)||0});
  assert.equal(requests.metadata,1,'Only the explicit unknown endpoint fetched metadata');
  assert.deepEqual(errors,[]);
  assert.deepEqual(requests.missingReferer,[]);assert.deepEqual(requests.missingUserAgent,[]);
  const namedEmpty=await checkNamedEmptyTiles();
  await writeFile('browser-review/orm-fixture-evidence.json',JSON.stringify({base,libraryAssets,archiveContract,wuhan,filtered,initial,afterPan,panAdded,recovery,namedEmpty,requests,ledger},null,2)+'\n');
  console.log('PASS: city-centred Wuhan Infrastructure at z6/z7/z8; z14 track-count interaction used local fixtures only',
    JSON.stringify({initial,afterPan,panAdded,metadata:requests.metadata,tiles:requests.tiles}));
}finally{
  await writeFile('browser-review/orm-network-ledger.json',JSON.stringify(ledger,null,2)+'\n');
  await context.close();
  await browser.close();
}
