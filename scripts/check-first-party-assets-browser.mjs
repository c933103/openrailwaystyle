// Regression for a content blocker rejecting public code CDNs. This exercises
// real MapLibre and PMTiles with synthetic providers; no public tiles are read.
import {readPackagedMapLibreAssets} from './packaged-maplibre-fixture.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {serveAtlasAppFixture} from './atlas-app-browser-fixture.mjs';
import {observeRequiredBrowserLibraries} from './required-browser-libraries.mjs';
import {MAPLIBRE_BACKPORT, MAPLIBRE_SYMBOL_FADE_RELEASE_EDITS} from '../styles/map-controls.mjs';
import {BROWSER_LIBRARIES} from './browser-libraries.mjs';
import {buildAtlas3Text} from '../tests/fixtures/atlas3-maplibre.mjs';
import {buildAtlas5Text} from '../tests/fixtures/atlas5-maplibre.mjs';
import {restoreAtlas7,restoreAtlas9,restoreAtlas10,restoreAtlas11,restoreAtlas12,restoreAtlas13,restoreOwnershipOnly} from '../tests/fixtures/maplibre-historical.mjs';

// Exercise the public attribution control with inert local markup. No event
// handler is invoked. Assert the DOM before and after a real style reload.
async function checkAttribution(page) {
  const result = await page.evaluate(async () => {
    const {map} = await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src);
    const control = new maplibregl.AttributionControl({customAttribution:
      '<a href="https://example.org/" onclick="void 0" onfocus="void 0" title="Fixture credit">Fixture credit</a>'});
    map.addControl(control);
    const inspect = () => {
      const link = control._innerContainer.querySelector('a[title="Fixture credit"]');
      return {text:link?.textContent, href:link?.getAttribute('href'),
        unsafe:link?.getAttributeNames().filter(name=>name.startsWith('on'))};
    };
    const before = inspect();
    await new Promise((resolve,reject) => {
      const timer=setTimeout(()=>reject(new Error('style reload timed out')),30000);
      map.once('style.load',()=>{clearTimeout(timer);resolve();});
      map.setStyle(map.getStyle(),{diff:false});
    });
    const after = inspect();
    map.removeControl(control);
    return {before,after};
  });
  const expected={text:'Fixture credit',href:'https://example.org/',unsafe:[]};
  assert.deepEqual(result,{before:expected,after:expected});
  return result;
}

const {script:mapLibreScript,css:mapLibreCss}=await readPackagedMapLibreAssets();
const server=await serveAtlasAppFixture(),browser=await launchBrowser();
const report=[];
const readyModes=new Set(['exact-cache','first-party-cache','patched-cache','previous-patched-cache','atlas5-cache','atlas6-cache','atlas7-cache','atlas9-cache','atlas10-cache','atlas11-cache','atlas12-cache','atlas13-cache']);
const historicalCaches={
  'atlas5-cache':{target:MAPLIBRE_BACKPORT.atlas5Target,sha256:MAPLIBRE_BACKPORT.atlas5Sha256,name:'atlas-shell-123',build:buildAtlas5Text},
  'atlas6-cache':{target:MAPLIBRE_BACKPORT.atlas6Target,sha256:MAPLIBRE_BACKPORT.atlas6Sha256,name:'atlas-shell-125',build:text=>text},
  'atlas7-cache':{target:MAPLIBRE_BACKPORT.atlas7Target,sha256:MAPLIBRE_BACKPORT.atlas7Sha256,name:'atlas-shell-129',build:text=>text},
  'atlas9-cache':{target:MAPLIBRE_BACKPORT.atlas9Target,sha256:MAPLIBRE_BACKPORT.atlas9Sha256,name:'atlas-shell-130',build:restoreAtlas9},
  'atlas10-cache':{target:MAPLIBRE_BACKPORT.atlas10Target,sha256:MAPLIBRE_BACKPORT.atlas10Sha256,name:'atlas-shell-132',build:restoreAtlas10},
  'atlas12-cache':{target:MAPLIBRE_BACKPORT.atlas12Target,sha256:MAPLIBRE_BACKPORT.atlas12Sha256,name:'atlas-shell-134',build:restoreAtlas12},
  'atlas13-cache':{target:MAPLIBRE_BACKPORT.atlas13Target,sha256:MAPLIBRE_BACKPORT.atlas13Sha256,name:'atlas-shell-136',build:restoreAtlas13},
  'atlas11-cache':{target:MAPLIBRE_BACKPORT.atlas11Target,sha256:MAPLIBRE_BACKPORT.atlas11Sha256,name:'atlas-shell-133',build:restoreAtlas11},
};
function checkedAtlas7Text(published){
  assert.equal(createHash('sha256').update(published).digest('hex'),MAPLIBRE_BACKPORT.sha256,'the packaged current distribution is exact');
  return restoreAtlas7(published).toString('utf8');
}
function checkedAtlas6Text(atlas7){
  let previous=atlas7;
  // Rebuild atlas.6 before applying the older atlas.6-to-atlas.5 fixture.
  for(const [before,after] of [...MAPLIBRE_SYMBOL_FADE_RELEASE_EDITS].reverse()){
    assert.equal(previous.split(after).length,2,'each symbol retirement region must occur once');
    previous=previous.replace(after,()=>before);
  }
  assert.equal(createHash('sha256').update(previous).digest('hex'),MAPLIBRE_BACKPORT.atlas6Sha256,'the published atlas.6 fixture is exact');
  return previous;
}
try {
  for(const path of ['/','/atlas-project/']){
    const base=server.origin+path,context=await browser.newContext({viewport:{width:1000,height:720}});
    const page=await context.newPage(),blocked=[],codeRequests=[],errors=[],firstPartyFailures=[];
    const requiredLibraries=observeRequiredBrowserLibraries(page,base);
    // Network mode never injects a renderer/client shim or replaces app files.
    await installEmptyMapProviders(context,base,{firstParty:'network'});
    await page.route('**/*',route=>{
      const request=route.request(),url=new URL(request.url());
      const code=['script','stylesheet'].includes(request.resourceType());
      if(code)codeRequests.push(url.href);
      if(/(^|\.)(jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)$/.test(url.hostname)
        ||(code&&url.origin!==server.origin)){
        blocked.push(url.href);return route.abort('blockedbyclient');
      }
      return route.fallback();
    });
    page.on('pageerror',error=>errors.push(error.message));
    page.on('response',response=>{
      if(response.url().startsWith(base)&&response.status()>=400)firstPartyFailures.push({url:response.url(),status:response.status()});
    });
    await page.goto(base+'?language=en&relief=0&inactive=0&transport=0&destinations=0&constraints=0#5/30/114',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('body[data-map-ready="true"]',{timeout:60000});
    const libraryAssets=await requiredLibraries.assertReady();
    const actual=await page.evaluate(async()=>{
      const {map}=await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src);
      const archive=new pmtiles.PMTiles('https://fixture.invalid/test.pmtiles');
      const header=await archive.getHeader();
      return {version:maplibregl.getVersion(),realMap:map instanceof maplibregl.Map,
        canvas:map.getCanvas().width>0,stylesheet:getComputedStyle(map.getCanvas()).position,
        archiveVersion:header.specVersion,archiveEntries:header.numTileEntries};
    });
    assert.deepEqual(actual,{version:'5.24.0',realMap:true,canvas:true,stylesheet:'absolute',archiveVersion:3,archiveEntries:1});
    for(const name of [mapLibreScript,mapLibreCss,'vendor/pmtiles-4.2.1.js']){
      assert.ok(codeRequests.some(url=>new URL(url).pathname===path+name),name+' must load from the actual project path');
    }
    assert.deepEqual(blocked,[],'the app must make zero requests to code CDNs');
    assert.deepEqual(errors,[],'app startup must have no unhandled script error');
    assert.deepEqual(firstPartyFailures,[],'built app resources must exist');
    const attribution=await checkAttribution(page);
    report.push({path,actual,attribution,libraryAssets,codeRequests,blocked,firstPartyFailures});
    await context.close();
  }
  // Exercise native Web Crypto and actual cached upstream scripts. Seed only
  // the old Cache Storage keys, without warming HTTP/stylesheet caches for
  // the new first-party URLs. Cache keys must not become network requests.
  for(const mode of ['exact-cache','first-party-cache','patched-cache','previous-patched-cache','atlas5-cache','tampered-atlas5-cache','atlas6-cache','tampered-atlas6-cache','atlas7-cache','tampered-atlas7-cache','atlas9-cache','tampered-atlas9-cache','atlas10-cache','tampered-atlas10-cache','atlas11-cache','tampered-atlas11-cache','atlas12-cache','tampered-atlas12-cache','atlas13-cache','tampered-atlas13-cache','tampered-cache','crypto-unavailable']){
    const base=server.origin+'/atlas-project/',context=await browser.newContext({viewport:{width:1000,height:720}});
    const page=await context.newPage(),cdnRequests=[],blocked=[];
    const historical=Object.hasOwn(historicalCaches,mode.replace(/^tampered-/,''))?historicalCaches[mode.replace(/^tampered-/,'')]:null;
    const assets=await Promise.all(BROWSER_LIBRARIES.map(async library=>{
      let bytes=await readFile(new URL(mode==='patched-cache'&&library.sourceSha256?`../styles/${library.target}`:`../node_modules/${library.package}/${library.source}`,import.meta.url));
      if(mode==='previous-patched-cache'&&library.sourceSha256){
        // atlas.3 includes the attribution and worker repairs plus the
        // atlas.3 Mongolian shaping span and hooks. Rebuild its exact
        // bytes using the pinned pre-ACK parser; the current parser
        // would incorrectly copy modern readback logic into atlas.3.
        // Verify the unchanged historical digest before browser startup.
        const current=await readFile(new URL(`../styles/${library.target}`,import.meta.url),'utf8');
        bytes=Buffer.from(buildAtlas3Text(bytes.toString('utf8'),restoreOwnershipOnly(current).toString('utf8')));
        assert.equal(createHash('sha256').update(bytes).digest('hex'),MAPLIBRE_BACKPORT.previousSha256,'previous cache fixture must be exact atlas.3');
      }
      if(historical&&library.sourceSha256){
        const current=await readFile(new URL(`../styles/${library.target}`,import.meta.url),'utf8');
        let prior=current;
        if(!['atlas9-cache','atlas10-cache','atlas11-cache','atlas12-cache','atlas13-cache'].includes(mode.replace(/^tampered-/,''))){
          const atlas7=checkedAtlas7Text(current);
          prior=historical.target===MAPLIBRE_BACKPORT.atlas7Target?atlas7:checkedAtlas6Text(atlas7);
        }
        bytes=Buffer.from(historical.build(prior));
        assert.equal(createHash('sha256').update(bytes).digest('hex'),historical.sha256,'historical fixture matches the published digest');
      }
      const legacy=historical?new URL(library.sourceSha256?historical.target:library.target,base).href:mode==='previous-patched-cache'?new URL(library.sourceSha256?'vendor/maplibre-gl-5.24.0-atlas.3.js':library.target,base).href
        :mode==='patched-cache'?new URL(library.target,base).href:mode==='first-party-cache'?new URL(library.sourceSha256?'vendor/maplibre-gl-5.24.0.js':library.target,base).href
        :`https://cdn.jsdelivr.net/npm/${library.package}@${library.version}/${library.source}`;
      return {...library,body:bytes.toString('base64'),legacy};
    }));
    const targets=new Set(assets.map(library=>new URL(library.target,base).href));
    await installEmptyMapProviders(context,base,{firstParty:'network'});
    await page.addInitScript(mode=>{
      window.__legacyDigests=[];window.__legacyPending=0;
      if(mode==='crypto-unavailable')Object.defineProperty(crypto,'subtle',{value:undefined});
      else {
        const digest=crypto.subtle.digest.bind(crypto.subtle);
        crypto.subtle.digest=async(...args)=>{
          window.__legacyPending++;
          try {
            const result=await digest(...args);
            window.__legacyDigests.push({algorithm:args[0],bytes:args[1].byteLength,
              sha256:[...new Uint8Array(result)].map(byte=>byte.toString(16).padStart(2,'0')).join('')});
            return result;
          }finally{window.__legacyPending--;}
        };
      }
    },mode);
    await page.route(base+'__legacy-cache-check',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Legacy cache preparation</title>'}));
    await page.route('https://cdn.jsdelivr.net/**',route=>{cdnRequests.push(route.request().url());return route.abort('blockedbyclient');});
    await page.goto(base+'__legacy-cache-check');
    await page.evaluate(async({base,assets,mode,historicalCacheName})=>{
      const cache=await caches.open(historicalCacheName??(mode==='previous-patched-cache'?'atlas-shell-69':mode==='first-party-cache'?'atlas-shell-23':mode==='patched-cache'?'atlas-shell-24':'atlas-shell-22'));
      await cache.put(base,new Response('previous installed app',{headers:{'content-type':'text/html'}}));
      for(const asset of assets){
        let body=Uint8Array.from(atob(asset.body),character=>character.charCodeAt(0));
        if(mode.startsWith('tampered-')){
          const changed=new Uint8Array(body.byteLength+1);changed.set(body);changed[body.byteLength]=32;body=changed;
        }
        await cache.put(asset.legacy,new Response(body,{status:200,
          headers:{'content-type':asset.target.endsWith('.css')?'text/css':'application/javascript'}}));
      }
    },{base,assets,mode,historicalCacheName:historical?.name});
    await page.route(url=>targets.has(url.href),route=>{blocked.push(route.request().url());return route.abort('blockedbyclient');});
    await page.goto(base+'?language=en&relief=0&inactive=0&transport=0&destinations=0&constraints=0#5/30/114',{waitUntil:'domcontentloaded'});
    if(readyModes.has(mode))await page.waitForSelector('body[data-map-ready="true"]',{timeout:60000});
    else await page.waitForFunction(()=>document.getElementById('map-status').textContent.includes('Map libraries could not load'),null,{timeout:10000});
    // An idle digest counter does not mean all Cache Storage reads are done:
    // one library can show the failure status while siblings are still reading.
    const tamperedDigests=mode.startsWith('tampered-')?assets.map(asset=>createHash('sha256')
      .update(Buffer.from(asset.body,'base64')).update(' ').digest('hex')).sort():[];
    await page.waitForFunction(expected=>window.__legacyPending===0
      &&expected.every(sha256=>window.__legacyDigests.some(row=>row.sha256===sha256)),tamperedDigests);
    const actual=await page.evaluate(()=>{
      const link=document.getElementById('maplibre-css'),fallback=link.nextElementSibling;
      return {ready:document.body.dataset.mapReady==='true',version:window.maplibregl?.getVersion(),
        pmtiles:typeof window.pmtiles?.PMTiles,blobScripts:[...document.scripts].filter(script=>script.src.startsWith('blob:')).length,
        recoveredCss:fallback.tagName==='STYLE',cssBeforeApp:fallback.nextElementSibling?.href?.includes('app.css')||false,
        linkHasSheet:Boolean(link.sheet),adjacentTag:fallback.tagName,
        digests:window.__legacyDigests};
    });
    assert.equal(blocked.length,3,'all new library paths fail in this upgrade scenario');
    assert.deepEqual(cdnRequests,[],'legacy cache recovery must never download from the CDN');
    if(readyModes.has(mode)){
      assert.equal(actual.ready,true);assert.equal(actual.version,'5.24.0');assert.equal(actual.pmtiles,'function');
      assert.equal(actual.blobScripts,2);assert.equal(actual.recoveredCss,true,JSON.stringify(actual));assert.equal(actual.cssBeforeApp,true);
      const expectedSource=lib=>historical?.sha256??(mode==='previous-patched-cache'?MAPLIBRE_BACKPORT.previousSha256:lib.sourceSha256);
      // App cache admission and the backport each verify the input, then
      // the backport verifies the required intermediate pins and final bytes.
      const verifiedIntermediates = [9,10,11,12,13];
      const startingVersion = Number(/^atlas(\d+)-cache$/.exec(mode)?.[1] ?? 0);
      // Earlier recovery enters the full chain; starting on an intermediate
      // skips its predecessors but still verifies that intermediate exactly.
      const intermediatePins = verifiedIntermediates.filter(version=>version>=startingVersion)
        .map(version=>MAPLIBRE_BACKPORT['atlas'+version+'Sha256']);
      assert.deepEqual(actual.digests.map(row=>row.sha256).sort(),assets.flatMap(row=>row.sourceSha256&&mode!=='patched-cache'?
        [expectedSource(row),expectedSource(row),...intermediatePins,row.sha256]:[row.sha256]).sort(),mode+' must verify exactly the required cache and backport digests');
    }else{
      assert.equal(actual.ready,false);assert.equal(actual.blobScripts,0);assert.equal(actual.recoveredCss,false);
      assert.deepEqual(actual.digests.map(row=>row.sha256).sort(),tamperedDigests);
      assert.ok(actual.digests.every(row=>!assets.some(asset=>(asset.sourceSha256||asset.sha256)===row.sha256)));
    }
    const attribution=actual.ready?await checkAttribution(page):null;
    report.push({mode,actual,attribution,blocked,cdnRequests});
    await context.close();
  }
  await mkdir('browser-review',{recursive:true});
  await writeFile('browser-review/first-party-assets.json',JSON.stringify(report,null,2)+'\n');
  console.log('PASS: real MapLibre, stylesheet and PMTiles load from root/project URLs with public code CDNs blocked; zero CDN requests');
  console.log('PASS: native Web Crypto accepts exact cached upstream JS/CSS and rejects correct-MIME tampering or unavailable crypto without a CDN request');
}finally{await browser.close();await server.close();}
