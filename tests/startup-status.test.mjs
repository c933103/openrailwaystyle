// Keep startup fixtures in separate Node test processes: evaluated VM modules
// retain their contexts on Node 24 even after JSDOM closes and GC runs.
import {test,assert,readFile,model,frequencyModule,style,start,recoveryClock,failedRailTile,recoveryApp} from './startup-harness.mjs';


test('compact controls open from the icon and return focus to it on collapse and Escape', async () => {
  const {dom,window} = await start({compact:true});
  try {
    const d=window.document, icon=d.getElementById('controls-open'), collapse=d.getElementById('collapse'), panel=d.querySelector('.panel');
    assert.equal(d.getElementById('controls').hidden,true);
    assert.equal(panel.classList.contains('collapsed'),true);
    icon.click();
    assert.equal(d.getElementById('controls').hidden,false);
    assert.equal(icon.getAttribute('aria-expanded'),'true');
    assert.equal(d.activeElement,collapse);
    assert.equal(icon.getAttribute('aria-label'),'Collapse map controls');
    icon.click();
    assert.equal(d.getElementById('controls').hidden,true);
    icon.click();
    collapse.click();
    assert.equal(d.activeElement,icon);
    assert.equal(icon.getAttribute('aria-expanded'),'false');
    icon.click();collapse.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    assert.equal(d.getElementById('controls').hidden,true);
    assert.equal(d.activeElement,icon);
  } finally { dom.window.close(); }
});

test('saved hidden overlays are absent in the constructor before any tile request',async()=>{
 const {dom,maps}=await start({search:'?relief=0&inactive=0&stations=0&trackCounts=0&labels=0&transport=0&destinations=0&constraints=0&mode=speed'});
 try {
  const layers=maps[0].options.style.layers;
  for(const l of layers.filter(l=>/^terrain-|^inactive-|^station-|^context-/.test(l.id)||l.source==='trackCounts'||l.id==='speed-labels'))assert.equal(l.layout.visibility,'none',l.id);
  assert.equal(layers.find(l=>l.id==='speed-tracks').layout.visibility,'visible');
 }finally{dom.window.close();}
});
test('Causeway Bay search reaches both APIs before a delayed label bundle loads',async()=>{
 const calls=[];
 const places=[{osm_type:'way',osm_id:248971549,lat:'22.2802878',lon:'114.1841633',class:'railway',type:'station',name:'銅鑼灣 Causeway Bay',display_name:'銅鑼灣 Causeway Bay, Hong Kong',namedetails:{name:'銅鑼灣 Causeway Bay','name:en':'Causeway Bay'}}];
 const {dom,window,maps,loadLabels}=await start({delayLabels:true,fetcher:async url=>{
  calls.push(String(url));return {ok:true,json:async()=>String(url).includes('nominatim')?places:String(url).includes('/facility')?[]:structuredClone(style)};
 }});
 try {
  assert.equal(maps.length,0,'map waits for labels');
  window.document.getElementById('search-input').value='Causeway Bay';
  window.document.getElementById('search-form').dispatchEvent(new window.Event('submit',{cancelable:true}));
  for(let i=0;i<10;i++)await new Promise(r=>setTimeout(r,0));
  assert.ok(calls.some(u=>u.startsWith(model.SEARCH_API)));
  assert.ok(calls.some(u=>u.startsWith(model.PLACE_SEARCH_API)));
  assert.match(window.document.getElementById('search-results').textContent,/Causeway Bay/);
  assert.equal(window.document.getElementById('search-results').hidden,false);
 }finally{loadLabels();for(let i=0;i<5;i++)await new Promise(r=>setTimeout(r,0));dom.window.close();}
});


test('full app search distinguishes partial-empty, healthy rows, complete-empty and outage',async()=>{
 const station={osm_id:9001,name:'Synthetic healthy station',latitude:51.5,longitude:-.1,railway:'station'};
 for(const scenario of ['partial-empty','partial-rows','complete-empty','unavailable']){
  const {dom,window,loadLabels}=await start({delayLabels:true,fetcher:async url=>{
   const href=String(url),facility=href.startsWith(model.SEARCH_API),place=href.startsWith(model.PLACE_SEARCH_API);
   if(!facility&&!place)return {ok:true,json:async()=>structuredClone(style)};
   const failed=scenario==='unavailable'||scenario==='partial-empty'&&facility||scenario==='partial-rows'&&place;
   return {ok:!failed,status:failed?503:200,json:async()=>scenario==='partial-rows'&&facility?[station]:[]};
  }});
  try{
   const $=id=>window.document.getElementById(id);
   $('search-input').value='Synthetic';$('search-form').dispatchEvent(new window.Event('submit',{cancelable:true}));
   for(let i=0;i<10;i++)await new Promise(resolve=>setTimeout(resolve,0));
   const status=$('search-status');assert.equal(status.hidden,false);assert.equal(status.getAttribute('role'),'status');
   if(scenario.startsWith('partial')){assert.match(status.textContent,/Search incomplete/);assert.doesNotMatch(status.textContent,/No matching facility or place found/);}
   if(scenario==='partial-empty')assert.match(status.textContent,/No matches from the available sources.*station search unavailable/);
   if(scenario==='partial-rows'){assert.match(status.textContent,/1 railway result, 0 places.*place search unavailable/);assert.match($('search-results').textContent,/Synthetic healthy station/);}
   if(scenario==='complete-empty')assert.equal(status.textContent,'No matching facility or place found. Try a local name or railway code.');
   if(scenario==='unavailable')assert.equal(status.textContent,'Search is unavailable. Try again, or browse by panning and zooming.');
   assert.equal($('search-results').hidden,scenario!=='partial-rows');
  }finally{loadLabels();for(let i=0;i<5;i++)await new Promise(resolve=>setTimeout(resolve,0));dom.window.close();}
 }
});

test('map info identifies the executing cached asset and links to its build repository across backgrounds',async()=>{
 const commit='a'.repeat(40),sourceUrl=`https://git.example.test/fork/railway/commit/${commit}`,{dom,window,maps}=await start({assetQuery:'?v=cached-42',labelBuild:{version:'cached-42',commit,sourceUrl}});
 try {
  const attribution=()=>maps[0].controls.find(c=>c.options?.customAttribution)?.options;
  let info=attribution();assert.equal(info.compact,true);assert.match(info.customAttribution,/Build cached-42/);assert.ok(info.customAttribution.includes(`href="${sourceUrl}"`));assert.match(info.customAttribution,/Code aaaaaaaaaa/);
  window.document.querySelector('[data-background="carto"]').click();info=attribution();assert.equal(info.compact,true);assert.match(info.customAttribution,/Build cached-42/);assert.match(info.customAttribution,new RegExp(commit));
 } finally {dom.window.close();}
});
test('map info exposes mismatched cached bundle versions and handles a missing commit',async()=>{
 const {dom,maps}=await start({assetQuery:'?v=cached-42',labelBuild:{version:'cached-41',commit:''}});
 try {const info=maps[0].controls.find(c=>c.options?.customAttribution).options.customAttribution;assert.match(info,/Build cached-42/);assert.match(info,/Label build cached-41/);assert.match(info,/Development build/);}finally{dom.window.close();}
});

test('every versioned file the page loads asks for the page version', async () => {
  // The installed app saves the shell under the page's version and answers
  // a versioned request only from that version: a module asking for another
  // version cannot load offline.
  const {readdir} = await import('node:fs/promises');
  const dir = new URL('../styles/', import.meta.url);
  const page = (await readFile(new URL('index.html', dir), 'utf8')).match(/src="app\.mjs\?v=([\w.-]+)"/)[1];
  const found = [];
  // data-check.html is a page of its own, with its own version.
  for (const name of (await readdir(dir)).filter(n => /\.(mjs|html)$/.test(n) && !n.startsWith('data-check'))) {
    for (const [, version] of (await readFile(new URL(name, dir), 'utf8')).matchAll(/\?v=([\w.-]+)/g)) if (version !== page) found.push(`${name}: ${version}`);
  }
  const fallback = (await readFile(new URL('app.mjs', dir), 'utf8')).match(/get\('v'\) \|\| '([\w.-]+)'/)[1];
  assert.deepEqual(found, [], `page version ${page}`);
  assert.equal(fallback, page);
});

test('watch starts map-only and deliberate controls return to the map after each action',async()=>{
  const {dom,window,maps,errors}=await start({search:'?ui=watch',cookie:'atlas_settings='+encodeURIComponent(JSON.stringify({attributionOpen:true}))});
  try {
    assert.equal(errors.length,0);const doc=window.document,map=maps[0];map.handlers['style.load']();
    assert.equal(doc.body.dataset.ui,'watch');assert.equal(doc.querySelector('.panel').inert,true);
    assert.equal(doc.getElementById('watch-menu').hidden,true);
    map.handlers.click({point:{x:10,y:10}});assert.equal(doc.getElementById('details').hidden,true);
    const open=()=>doc.getElementById('map').dispatchEvent(new window.Event('contextmenu',{cancelable:true}));
    open();assert.equal(doc.getElementById('watch-menu').hidden,false);assert.equal(doc.getElementById('map-frame').inert,true);
    let select=doc.querySelector('#watch-content select');select.value='service';select.dispatchEvent(new window.Event('change'));
    assert.equal(doc.getElementById('watch-menu').hidden,true);assert.equal(map.visibility['service-routes'],'visible');
    assert.equal(doc.getElementById('service-width').value,'equal','basic Service remains the default in watch mode');
    open();doc.getElementById('watch-menu').dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(doc.getElementById('watch-menu').hidden,true);
    open();select=doc.querySelector('#watch-content select[aria-label="Map options"]');select.value='standard';select.dispatchEvent(new window.Event('change'));
    assert.equal(doc.body.dataset.ui,'standard');assert.equal(doc.querySelector('.panel').inert,false);assert.equal(doc.getElementById('map-frame').inert,false);
    assert.match(decodeURIComponent(doc.cookie),/"attributionOpen":true/);
    assert.match(decodeURIComponent(doc.cookie),/"ui":"standard"/);
  } finally {dom.window.close();}
});
test('entering watch mode deactivates hidden drawing and measurement input',async()=>{
  const {dom,window,maps}=await start();
  try {
    const doc=window.document,map=maps[0];map.handlers['style.load']();
    for(const selector of ['[data-draw="line"]','[data-measure="distance"]']){
      const tool=doc.querySelector(selector);tool.click();assert.equal(map.doubleClickEnabled,false);
      const watch=doc.getElementById('watch-layout');watch.checked=true;watch.dispatchEvent(new window.Event('change'));
      assert.equal(map.doubleClickEnabled,true,'watch mode restores direct double-tap zoom');
      assert.equal(tool.getAttribute('aria-pressed'),'false','the hidden tool is inactive');
      assert.equal(doc.getElementById('draw-toolbar').hidden,true);assert.equal(doc.getElementById('measure-toolbar').hidden,true);
      watch.checked=false;watch.dispatchEvent(new window.Event('change'));assert.equal(tool.getAttribute('aria-pressed'),'false','returning to normal does not restore hidden editing');
    }
  } finally {dom.window.close();}
});

for (const mode of model.MODES) test(`${mode}: zoom-suppressed urban references are not reported as missing data`, async () => {
 const f=await start({search:`?mode=${mode}`});
 try {
  const map=f.maps[0],status=f.window.document.getElementById('map-status');
  map.handlers['style.load']();
  const reference=subclass=>({source:'openmaptiles',properties:{subclass},layer:{id:mode==='infrastructure'?'infrastructure-basemap-reference':'rail-basemap-reference'}});
  for (const subclass of ['light_rail','monorail','tram','funicular']) {
   map.rendered=[reference(subclass)];
   for (const zoom of [8,9,9.99]) {
    map.zoom=zoom;map.handlers.idle();
    assert.doesNotMatch(status.textContent,/unavailable|Only basemap/);
    assert.equal(status.classList.contains('error'),false);
   }
   map.zoom=10;map.handlers.idle();assert.match(status.textContent,/Only basemap/);
   map.rendered.push({source:'railway',properties:{},layer:{id:`${mode}-tracks`}});
   map.handlers.idle();assert.doesNotMatch(status.textContent,/Only basemap/);
  }
  // Mixed references must still report an eligible missing mainline at z8.
  map.zoom=8;map.rendered=[reference('tram'),reference('rail')];
  map.handlers.idle();assert.match(status.textContent,/Only basemap/);
  map.rendered=[reference('tram')];
  const source=mode==='owner'?'ownerRail':mode==='axle'?'axleRail':'railway';
  map.handlers.error({sourceId:source,error:new Error('HTTP 403')});
  map.handlers.idle();assert.equal(status.classList.contains('error'),true);
  assert.doesNotMatch(status.textContent,/Only basemap/,'zoom suppression cannot conceal provider errors');
 } finally {f.dom.window.close();}
});

test('reference-only rail coverage is reported without mistaking a different view for detail',async()=>{
 const f=await start({search:'?mode=infrastructure'});
 try{
  const map=f.maps[0],status=f.window.document.getElementById('map-status');
  map.handlers['style.load']();map.zoom=10.9;
  const reference={source:'openmaptiles',properties:{},layer:{id:'infrastructure-basemap-reference'}};
  map.rendered=[reference,{source:'railway',properties:{},layer:{id:'speed-tracks'}}];
  map.handlers.idle();assert.match(status.textContent,/Only basemap railway reference.*detailed railway data/);
  for(const id of ['infrastructure-tracks','infrastructure-metro-overview']){
   map.rendered=[reference,{source:'railway',properties:{},layer:{id}}];
   map.handlers.idle();assert.doesNotMatch(status.textContent,/Only basemap/);
  }
  map.rendered=[];map.handlers.idle();assert.doesNotMatch(status.textContent,/Only basemap/,'empty geography cannot prove missing rails');
 }finally{f.dom.window.close()}
});
test('reference coverage waits for the selected detail source and preserves actual resource errors',async()=>{
 for(const [mode,source] of [['infrastructure','railway'],['owner','ownerRail'],['axle','axleRail']]){
  const f=await start({search:`?mode=${mode}`});
  try{
   const map=f.maps[0],status=f.window.document.getElementById('map-status');
   map.handlers['style.load']();map.zoom=10.9;map.rendered=[{source:'openmaptiles',properties:{},layer:{id:mode==='infrastructure'?'infrastructure-basemap-reference':'rail-basemap-reference'}}];
   let loaded=false;map.isSourceLoaded=id=>{assert.equal(id,source);return loaded};
   map.handlers.idle();assert.doesNotMatch(status.textContent,/Only basemap/,'pending geometry is not declared absent');
   loaded=true;map.handlers.idle();assert.match(status.textContent,/Only basemap/);
   map.handlers.error({sourceId:source,error:new Error('HTTP 403')});
   map.handlers.idle();assert.ok(status.classList.contains('error'));assert.doesNotMatch(status.textContent,/Only basemap/,'reference never clears a genuine failure');
  }finally{f.dom.window.close()}
 }
});

test('rail tile recovery updates visible app status without idle, after bookkeeping, including early style events', async () => {
  for (const early of [false, true]) {
    const f = await recoveryApp({early});
    try {
      if (early) {
        assert.equal(f.map.isStyleLoaded(),false,'exercise a genuinely cold style');
        assert.equal(f.window.document.body.dataset.mapReady,undefined);
        f.map.queryRenderedFeatures = () => {throw new Error('style is not ready');};
      }
      const tile = failedRailTile();f.fail(tile);
      assert.equal(f.status.classList.contains('error'), true);
      tile.state = 'loaded';f.data({tile, isSourceLoaded:true});
      assert.equal(f.status.classList.contains('error'), false, 'recovered tile clears status without an idle event');
      assert.match(f.status.textContent, /Explore the rail network/);
      f.data({tile, isSourceLoaded:true});
      assert.equal(f.status.classList.contains('error'), false, 'duplicate success is harmless');
      assert.equal(f.clock.timers.size, 0);assert.deepEqual(f.clock.retries, []);
    } finally {f.close();}
  }
});

test('partial rail recovery and loaded-but-errored sources retain the outage state without extra retries', async () => {
  const f = await recoveryApp();
  try {
    const a = failedRailTile(), b = failedRailTile(2);f.fail(a);f.fail(b);
    f.data({isSourceLoaded:true});f.data({tile:a, isSourceLoaded:true});
    assert.equal(f.status.classList.contains('error'), true);
    a.state = 'loaded';f.data({tile:a, isSourceLoaded:true});
    assert.match(f.status.textContent, /OpenRailwayMap railway data unavailable\. Retrying failed tiles\./);
    assert.equal(f.clock.timers.size, 1);
    b.state = 'loaded';f.data({tile:b, isSourceLoaded:true});
    assert.equal(f.status.classList.contains('error'), false);
    assert.equal(f.clock.timers.size, 0);assert.deepEqual(f.clock.retries, []);
  } finally {f.close();}
});

test('rail recovery preserves unrelated app errors until actual unrelated success', async () => {
  const f = await recoveryApp();
  try {
    const tile = failedRailTile();f.fail(tile);
    const otherTile={state:'errored'};
    f.map.handlers.error({sourceId:'openmaptiles', tile:otherTile, error:new Error('unrelated error')});
    tile.state = 'loaded';f.data({tile, isSourceLoaded:true});
    assert.equal(f.status.classList.contains('error'), true);
    assert.match(f.status.textContent, /Some map data could not load/);
    f.map.handlers.sourcedata({sourceId:'openmaptiles', isSourceLoaded:true});
    assert.equal(f.status.classList.contains('error'), true, 'loaded flag alone is not recovery');
    otherTile.state='loaded';f.map.handlers.sourcedata({sourceId:'openmaptiles', tile:otherTile, isSourceLoaded:true});
    assert.equal(f.status.classList.contains('error'), false);
    assert.deepEqual(f.clock.retries, []);
  } finally {f.close();}
});

test('metadata recovery clears app bookkeeping without idle and cancellation is not an outage', async () => {
  const f = await recoveryApp();
  try {
    f.fail(undefined);f.data({isSourceLoaded:true});
    assert.equal(f.status.classList.contains('error'), true);
    f.data({sourceDataType:'metadata', isSourceLoaded:true});
    assert.equal(f.status.classList.contains('error'), false);
    f.map.handlers.error({sourceId:'railway', error:{name:'AbortError', message:'AbortError'}});
    assert.equal(f.status.classList.contains('error'), false);
    assert.equal(f.clock.timers.size, 0);assert.deepEqual(f.clock.retries, []);
  } finally {f.close();}
});

test('source replacement retires old recovery and disposal cancels every scheduled retry', async () => {
  const f = await recoveryApp();
  try {
    f.fail(failedRailTile());
    f.map.sources.railway = {url:'atlasrail://https://openrailwaymap.app/railway_line_high'};
    f.data({sourceDataType:'metadata', isSourceLoaded:true});
    assert.equal(f.status.classList.contains('error'), false);
    assert.equal(f.clock.timers.size, 0);
    f.fail(failedRailTile(3));assert.equal(f.clock.timers.size, 1);
    f.map.handlers.remove();assert.equal(f.clock.timers.size, 0);
    f.map.handlers.moveend();assert.equal(f.clock.timers.size, 0);
    assert.deepEqual(f.clock.retries, []);
  } finally {f.close();}
});


test('platform measurement passes unwrapped HTTP templates to the shared railway reader', async () => {
  let options;
  const {dom,maps}=await start({platformGeometryOptions:value=>{options=value;}});
  try {
    const map=maps[0];map.sources ||= {};
    assert.ok(options);
    for(const raw of ['https://openrailwaymap.app/standard_railway_platforms/{z}/{x}/{y}',
      'http://127.0.0.1:4173/review-station-tiles/standard_railway_platforms/{z}/{x}/{y}.pbf']) {
      map.sources.platforms={tiles:[`atlasrail://${raw}`]};
      assert.equal(options.tileURL(),raw,'measurement keeps the canonical URL for the shared railway reader');
      map.sources.platforms={tiles:[raw]};assert.equal(options.tileURL(),raw,'unwrapped fallback stays valid');
    }
    map.sources.platforms={};assert.equal(options.tileURL(),undefined,'metadata not ready stays pending');
  } finally {maps[0].handlers.remove();dom.window.close();}
});

test('settings hide and show failed layers without pan or idle resumes exactly one recovery timer',async()=>{
 const f=await recoveryApp();
 try{
  f.fail(failedRailTile());assert.equal(f.clock.timers.size,1);
  const doc=f.window.document;
  for(let i=0;i<2;i++){
   doc.querySelector('[data-background="satellite"]').click();assert.equal(f.clock.timers.size,0);
   assert.equal(f.status.classList.contains('error'),true,'hidden failures remain retained');
   doc.querySelector('[data-background="map"]').click();assert.equal(f.clock.timers.size,1);
   const id=[...f.clock.timers.keys()][0];doc.querySelector('[data-mode="infrastructure"]').click();assert.deepEqual([...f.clock.timers.keys()],[id],'settings do not postpone an existing timer');
  }
  f.map.sources.railwaySignals={url:'atlastext://https://openrailwaymap.app/railway_signals'};f.map.zoom=18;
  f.map.handlers.error({sourceId:'railwaySignals',tile:failedRailTile(),error:{status:520}});
  const railway=f.map.sources.railway;f.map.sources.railway={url:railway.url};
  doc.querySelector('[data-mode="speed"]').click();assert.equal(f.clock.timers.size,0);
  doc.querySelector('[data-mode="infrastructure"]').click();assert.equal(f.clock.timers.size,1);
  f.map.handlers.remove();doc.querySelector('[data-mode="speed"]').click();doc.querySelector('[data-mode="infrastructure"]').click();assert.equal(f.clock.timers.size,0);
 }finally{f.close();}
});

test('off-screen retirement reconciles owned errors without source success and retains other failures',async()=>{
 const f=await recoveryApp();
 try{
  const a=failedRailTile(1),b=failedRailTile(2);f.fail(a);f.fail(b);
  f.map.getBounds=()=>({getWest:()=>-174,getEast:()=>-172,getSouth:()=>80,getNorth:()=>85});
  f.map.handlers.moveend();assert.match(f.status.textContent,/OpenRailwayMap railway data unavailable\. Retrying failed tiles\./,'one remaining tile retains the warning');
  f.map.getBounds=()=>({getWest:()=>0,getEast:()=>10,getSouth:()=>-10,getNorth:()=>10});
  f.map.handlers.moveend();assert.equal(f.status.classList.contains('error'),false);assert.equal(f.clock.timers.size,0);
  f.map.getBounds=()=>undefined;f.fail(failedRailTile());
  f.map.handlers.error({sourceId:'openmaptiles',error:new Error('unrelated')});
  f.map.getBounds=()=>({getWest:()=>0,getEast:()=>10,getSouth:()=>-10,getNorth:()=>10});f.map.handlers.moveend();
  assert.match(f.status.textContent,/Some map data could not load/);assert.equal(f.status.classList.contains('error'),true);assert.equal(f.clock.timers.size,0);
 }finally{f.close();}
});

test('retirement cannot clear nonretryable or newer same-ID errors',async()=>{
 for(const replace of [false,true]){
  const f=await recoveryApp();try{
   f.fail(failedRailTile());if(replace)f.map.sources.railway={url:f.map.sources.railway.url};
   f.map.handlers.error({sourceId:'railway',tile:failedRailTile(3),error:{status:403,message:'HTTP 403'}});
   f.fail(failedRailTile(4));
   f.map.getBounds=()=>({getWest:()=>0,getEast:()=>10,getSouth:()=>-10,getNorth:()=>10});f.map.handlers.moveend();
   assert.equal(f.status.classList.contains('error'),true);assert.match(f.status.textContent,/OpenRailwayMap railway data unavailable/);assert.doesNotMatch(f.status.textContent,/Retrying/);assert.equal(f.clock.timers.size,0);
  }finally{f.close();}
 }
});

test('timer retirement reconciles status after its transaction and queued notifications are inert after disposal',async()=>{
 const f=await recoveryApp();
 try{
  f.fail(failedRailTile());
  f.map.getBounds=()=>({getWest:()=>0,getEast:()=>10,getSouth:()=>-10,getNorth:()=>10});
  const [id,timer]=f.clock.timers.entries().next().value;f.clock.timers.delete(id);timer.fn();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.status.classList.contains('error'),false);assert.equal(f.clock.timers.size,0);assert.deepEqual(f.clock.retries,[]);
  f.map.getBounds=()=>undefined;f.fail(failedRailTile());
  const before=f.status.textContent;f.map.handlers.remove();
  f.map.queryRenderedFeatures=()=>{throw new Error('disposed map must not be queried');};
  f.window.dispatchEvent(new f.window.Event('online'));f.window.document.dispatchEvent(new f.window.Event('visibilitychange'));f.map.handlers.moveend();
  await new Promise(resolve=>setImmediate(resolve));assert.equal(f.status.textContent,before);assert.equal(f.clock.timers.size,0);
 }finally{f.close();}
});

// Issue #115: execute the actual application/legend against the controlled DOM.
// No provider data or substitute renderer is needed to expose the line-swatch bug.
test('Power legend is a fixed key of the facility drawing and current systems, preserved across setting and view changes', async () => {
  const {dom,window,errors} = await start({search:'?mode=electrification&inactive=0'});
  try {
    const doc = window.document, legend = doc.getElementById('legend');
    const checkPoints = former => {
      assert.equal(legend.querySelector('h2').textContent,'Railway power','not an in-view list');
      const items=[...legend.querySelectorAll('.legend-item')];
      assert.equal(items.filter(row=>row.firstElementChild.style.background.includes('gradient')).length,0,'exact values, no gradient rows');
      const key=items.map(row=>[row.firstElementChild.style.getPropertyValue('--swatch'),row.lastElementChild.textContent]).filter(([,label])=>/ (DC|AC [\d.]+ Hz)$/.test(label));
      assert.deepEqual(key,model.currentKey(),'one fixed row per voltage and current, coloured like the track paint');
      for (const label of ['1.5 kV DC','15 kV AC 16.7 Hz','25 kV AC 50 Hz','12.5 kV AC 60 Hz']) assert.ok(key.some(([,l])=>l===label),label);
      const samples = [...legend.querySelectorAll('.point-swatch')];
      assert.equal(samples.length,2,'one area and one point sample, not one per kind');
      for (const [index,shape] of ['rect','circle'].entries()) {
        const sample=samples[index];
        assert.equal(sample.getAttribute('aria-hidden'),'true');
        assert.equal(sample.classList.contains('swatch'),false,'line CSS cannot flatten a facility sample');
        const symbols=[...sample.querySelectorAll('svg')];
        assert.equal(symbols.length,former?2:1);
        for (const [i,symbol] of symbols.entries()) {
          assert.ok(symbol.querySelector(shape),shape);
          assert.equal(symbol.querySelector('path'),null,'no pictogram');
          if(shape==='rect')assert.equal(symbol.querySelector('rect').getAttribute('stroke-dasharray'),i?'2 2':null);
        }
      }
      assert.match(samples[0].nextElementSibling.textContent,/mapped outline/);
      assert.match(samples[1].nextElementSibling.textContent,/mapped point/);
      const line = label => [...legend.querySelectorAll('.legend-item')].find(row=>row.lastElementChild.textContent===label)?.firstElementChild;
      for (const label of ['Not electrified','Unknown','Bridge','Tunnel']) assert.ok(line(label)?.classList.contains('swatch'),label);
      assert.equal(line('Bridge').classList.contains('bridge'),true);
      assert.equal(line('Tunnel').classList.contains('tunnel'),true);
      assert.match(legend.querySelector('.legend-note').textContent,/Dashed, faint shapes are planned or former facilities/);
    };
    checkPoints(false);
    const inactive = doc.getElementById('inactive');inactive.checked=true;inactive.dispatchEvent(new window.Event('change'));
    checkPoints(true);
    assert.equal(legend.querySelectorAll('.pattern-swatch svg line').length,model.INACTIVE_STATES.length,'planned/former track patterns stay line samples');
    const help=legend.querySelector('.legend-help');help.open=true;help.dispatchEvent(new window.Event('toggle'));
    for (const mode of ['infrastructure','speed','control','gauge','loading','owner','service','axle']) {
      doc.querySelector(`[data-mode="${mode}"]`).click();
      assert.equal(legend.querySelectorAll('.point-swatch').length,0,`${mode} must not inherit power samples`);
      assert.ok(legend.querySelector('.swatch.bridge'));
    }
    doc.querySelector('[data-mode="electrification"]').click();checkPoints(true);
    assert.equal(legend.querySelector('.legend-help').open,true,'help disclosure survives a view change');
    inactive.checked=false;inactive.dispatchEvent(new window.Event('change'));checkPoints(false);
    doc.querySelector('[data-background="satellite"]').click();assert.equal(legend.hidden,true);
    doc.querySelector('[data-background="carto"]').click();assert.equal(legend.hidden,false);checkPoints(false);
    assert.deepEqual(errors,[]);
  } finally {dom.window.close();}
});

test('expired unoffered overnight and hourly evidence remains visible only in service details',async()=>{
 const fetcher=async url=>String(url).includes('frequency-manifest.json')?{ok:true,json:async()=>({schema:3,profiles:['am','pm','offpeak']})}:{ok:true,json:async()=>structuredClone(style)};
 const {dom,window,maps,errors}=await start({search:'?mode=service',fetcher,frequencyClock:{now:()=>1000,setTimer:()=>0,clearTimer:()=>{}}});
 try{
  const map=maps[0],doc=window.document;map.handlers['style.load']();
  for(let i=0;i<20&&!doc.querySelector('#frequency-period option[value="overnight"]').hidden;i++)await new Promise(r=>setTimeout(r,0));
  map.project=([lng,lat])=>({x:500+lng*100,y:400+lat*100});
  const evidence=frequencyModule.frequencyBundle([{ref:'R',kind:'rail'}],[[[0,0],[1,0]]],null,[{properties:{frequency_until:.5},profiles:{overnight:{rate:2},h08:{rate:0}}}],1000)[0];
  map.rendered=[{source:'serviceRoutes',sourceLayer:'service_routes',layer:{id:'service-routes'},properties:{...evidence,id:'relation-10',ref:'R',kind:'rail',i:0,n:1,frequency_status_h09:'invented'},geometry:{type:'LineString',coordinates:[[0,0],[1,0]]}}];
  map.handlers.click({point:{x:550,y:400},lngLat:{lng:.5,lat:0}});
  const rows=Object.fromEntries([...doc.querySelectorAll('#detail-content dt')].map(term=>[term.textContent,term.nextElementSibling.textContent]));
  assert.match(rows['Overnight · 00:00–05:00'],/evidence had expired at this snapshot build/);
  assert.match(rows['08:00–09:00'],/evidence had expired at this snapshot build/);
  assert.equal(rows['09:00–10:00'],undefined,'unrecorded or unrecognized hourly statuses are not invented');
  for(const period of ['overnight','hour'])assert.equal(doc.querySelector('#frequency-period option[value="'+period+'"]').hidden,true,'expired evidence does not offer an unavailable width selector');
  assert.equal(errors.length,0);
 }finally{dom.window.close();}
});

test('changing service observations preserves independent expiry after the route leaves the viewport',async()=>{
  let stamp=1000,scheduled;
  const frequencyClock={now:()=>stamp,setTimer:(fn,delay)=>(scheduled={fn,delay}),clearTimer:()=>{scheduled=undefined;}};
  const {dom,window,maps,errors}=await start({search:'?mode=service',frequencyClock});
  try {
    const map=maps[0],doc=window.document;map.handlers['style.load']();
    map.project=([lng,lat])=>({x:500+lng*100,y:400+lat*100});
    const hit=(until,value)=>({
      source:'serviceRoutes',sourceLayer:'service_routes',layer:{id:'service-routes'},
      properties:{id:'relation-1',group_relation_ids:'[1,2]',segment_relation_ids:'[2]',ref:'R',kind:'rail',i:0,n:1,
        frequency_until:until,frequency_offpeak:value,frequency_high_offpeak:value,frequency_quality_offpeak:'scheduled'},
      geometry:{type:'LineString',coordinates:[[0,0],[1,0]]},
    });
    const details=doc.getElementById('detail-content');
    const picker=()=>details.querySelector('.service-choices select');
    const select=i=>{picker().selectedIndex=i;picker().dispatchEvent(new window.Event('change'));};
    map.rendered=[hit(7,3),hit(2,5)];
    map.handlers.click({point:{x:550,y:400},lngLat:{lng:.5,lat:0}});
    assert.match(details.textContent,/3\/h\/direction/);
    select(1);assert.match(details.textContent,/5\/h\/direction/);
    map.sourceFeatures=[];map.handlers.sourcedata({sourceId:'serviceRoutes',tile:{}});
    assert.equal(scheduled?.delay,1001);
    stamp=2001;scheduled.fn();
    assert.equal(picker().selectedIndex,1);
    assert.match(details.textContent,/Matched frequency profile has expired/);
    assert.doesNotMatch(details.textContent,/5\/h\/direction/);
    select(0);assert.match(details.textContent,/3\/h\/direction/);
    assert.equal(scheduled?.delay,5000);
    select(1);assert.match(details.textContent,/Matched frequency profile has expired/);
    assert.equal(errors.length,0);
    window.dispatchEvent(new window.Event('pagehide'));
  } finally {dom.window.close();}
});

test('renderer recovery requires the same way and state and rebuilds the mixed menu from visible hits',async()=>{
  const selection={key:{source:'railway',sourceLayer:'railway_line_high',id:'way/72/disused',geometry:'LineString'},at:[.5,0]};
  const {dom,window,maps,errors}=await start({search:'?mode=infrastructure&inactive=1',rendererWork:{selection}});
  try {
    const map=maps[0],doc=window.document;map.handlers['style.load']();map.zoom=13;
    map.project=([lng,lat])=>({x:500+lng*100,y:400+lat*100});
    const track=(osm_id,state,name)=>({source:'railway',sourceLayer:'railway_line_high',layer:{id:'infrastructure-tracks'},
      properties:{osm_id,state,name,feature:'rail'},geometry:{type:'MultiLineString',coordinates:[[[0,0],[1,0]]]}});
    const crossing={source:'crossingsDetail',sourceLayer:'level_crossings',id:72,layer:{id:'infrastructure-crossing-marks'},
      properties:{kind:'road'},geometry:{type:'Point',coordinates:[.5,0]}};
    let queries=0;
    const query=map.queryRenderedFeatures.bind(map);
    map.queryRenderedFeatures=(...args)=>{
      if(Array.isArray(args[0])&&args[1]?.layers?.includes('infrastructure-tracks'))queries++;
      return query(...args);
    };
    const wait=async condition=>{
      for(let n=0;n<150&&!condition();n++)await new Promise(resolve=>setTimeout(resolve,10));
      assert.ok(condition());
    };
    map.rendered=[crossing,track(71,'disused','Neighbour'),track(72,'present','Same way, different state')];
    const panel=doc.getElementById('detail-content');
    await wait(()=>queries>0);
    assert.equal(panel.querySelector('h2'),null);
    map.rendered.push(track(72,'disused','New evidence'));
    await wait(()=>panel.querySelector('h2'));
    assert.equal(panel.querySelector('h2').textContent,'New evidence');
    assert.equal(panel.querySelector('a').href,'https://www.openstreetmap.org/way/72');
    const choices=panel.querySelector('.object-choices select');
    assert.equal(choices.options.length,4);
    assert.match(choices.selectedOptions[0].text,/disused · Way 72/);
    assert.deepEqual(errors,[]);
  } finally {dom.window.close();}
});

test('a renderer switch restores only the requested service segment and rebuilds its local choices', async () => {
  const selection={key:{source:'serviceRoutes',sourceLayer:'service_routes',id:'relation:10',geometry:'LineString',
    service:'[[10,20],[20]]'},at:[.5,0]};
  const {dom,window,maps,errors}=await start({search:'?mode=service',rendererWork:{selection}});
  try {
    const map=maps[0],doc=window.document;map.handlers['style.load']();
    map.project=([lng,lat])=>({x:500+lng*100,y:400+lat*100});
    const hit=(segment,label)=>({source:'serviceRoutes',sourceLayer:'service_routes',layer:{id:'service-routes'},
      properties:{id:'relation-10',name:label,kind:'rail',group_relation_ids:'[10,20]',segment_relation_ids:segment,i:0,n:1},
      geometry:{type:'LineString',coordinates:[[0,0],[1,0]]}});
    const links=()=>[...doc.querySelectorAll('[data-relation-scope=segment] a')].map(a=>a.href.split('/').pop());
    const decoy=hit('[10]','Other segment'),chosen=hit('[20]','Updated label');
    let queries=0;
    const query=map.queryRenderedFeatures.bind(map);
    map.queryRenderedFeatures=(...args)=>{
      if(Array.isArray(args[0])&&args[1]?.layers?.includes('service-routes'))queries++;
      return query(...args);
    };
    const wait=async condition=>{
      for(let n=0;n<120&&!condition();n++)await new Promise(resolve=>setTimeout(resolve,10));
      assert.ok(condition());
    };
    const regrouped=hit('[20]','Regrouped');
    regrouped.properties.group_relation_ids='[10,20,30]';
    map.rendered=[decoy,regrouped,hit('broken','Legacy')];
    await wait(()=>queries>0);
    assert.deepEqual(links(),[],'the first repainted service in the group must not replace a missing segment');
    const different=hit('[20]','Updated label');
    different.properties.frequency_until=2;
    map.rendered=[decoy,chosen,different];
    const before=queries;
    await wait(()=>queries>before);
    assert.deepEqual(links(),[],'do not guess between conflicting observations');
    map.rendered=[decoy,chosen,hit('[20]','Updated label')];
    await wait(()=>links().length>0);
    assert.deepEqual(links(),['20']);
    assert.equal(doc.querySelector('#detail-content h2').textContent,'Updated label');
    const select=doc.querySelector('.service-choices select');
    assert.equal(select.options.length,2);
    select.selectedIndex=select.selectedIndex===0?1:0;
    select.dispatchEvent(new window.Event('change'));
    assert.deepEqual(links(),['10']);
    assert.equal(window.sessionStorage.getItem('atlas_renderer_work_v1'),null);
    assert.equal(errors.length,0);
  } finally {dom.window.close();}
});

test('overlapping service segments stay independently selectable across tile copies and redraws', async () => {
  const {dom,window,maps,errors}=await start({search:'?mode=service',frequencyClock:{now:()=>1000,setTimer:()=>0,clearTimer:()=>{}}});
  try {
    const map=maps[0],doc=window.document;map.handlers['style.load']();
    map.project=([lng,lat])=>({x:500+lng*100,y:400+lat*100});
    const segment=(ids,y,patch={})=>({
      source:'serviceRoutes',sourceLayer:'service_routes',layer:{id:'service-routes'},
      properties:{id:'relation-10',name:'Local','name:en':'Regional',ref:'S',kind:'rail',i:0,n:1,
        group_relation_ids:'[10,20]',segment_relation_ids:ids, ...patch},
      geometry:{type:'LineString',coordinates:[[0,y],[1,y]]},
    });
    const open=features=>{
      map.rendered=features;
      map.handlers.click({point:{x:550,y:400},lngLat:{lng:.5,lat:0}});
    };
    const picker=()=>doc.querySelector('#detail-content .service-choices select');
    const choose=i=>{
      const select=picker();select.selectedIndex=i;select.dispatchEvent(new window.Event('change'));
      assert.equal(doc.activeElement,picker());
      assert.equal(picker().selectedIndex,i);
    };
    const contributors=()=>[...doc.querySelectorAll('[data-relation-scope=segment] a')].map(a=>a.href.split('/').pop());
    const a=segment('[10]',.03), b=segment('[20]',0), duplicate=segment('[20]',.01);
    const missing=segment('[40]',.04,{id:'relation-30',name:'<img>',group_relation_ids:'[30]'});
    const other=segment('[80]',.02,{id:'relation-80',name:'Express',group_relation_ids:'[80]'});
    open([a,b,duplicate,missing,other]);
    assert.deepEqual(contributors(),['20'],'nearest drawn service remains first');
    assert.equal(picker()?.options.length,4,'keep separate segment sources and remove repeated tile hits');
    assert.match(picker().parentNode.textContent,/Service segments here \(4\)/);
    assert.match(picker().options[0].textContent,/\b20\b/);
    assert.doesNotMatch(picker().options[0].textContent,/\b10\b/);
    assert.equal(picker().querySelector('img'),null);
    choose(1);assert.deepEqual(contributors(),['10']);
    const lang=doc.getElementById('language');lang.value='en';lang.dispatchEvent(new window.Event('change'));
    assert.equal(picker().selectedIndex,1);
    assert.match(picker().options[1].textContent,/Regional/);
    assert.deepEqual(contributors(),['10']);
    choose(2);assert.deepEqual(contributors(),[]);
    assert.match(doc.getElementById('detail-content').textContent,/unavailable in this tile/);
    assert.doesNotMatch(picker().options[2].textContent,/\b40\b/);
    choose(3);assert.deepEqual(contributors(),['80']);
    choose(0);assert.deepEqual(contributors(),['20']);
    doc.getElementById('details-close').click();
    open([b,duplicate]);assert.equal(picker(),null,'a fresh click forgets previous candidates');
    assert.equal(errors.length,0);
  } finally {dom.window.close();}
});

test('service details expose exact grouped and segment OSM sources, retain them on redraw, and disclose legacy limits', async () => {
 const {buildTiles,LAYER}=await import('../scripts/service-routes.mjs');
 const {serviceProvenanceFixture}=await import('../scripts/service-provenance-fixture.mjs');
 const {default:Pbf}=await import('pbf'),{VectorTile}=await import('@mapbox/vector-tile');
 const features=[...buildTiles(serviceProvenanceFixture())].filter(([key])=>key.startsWith('12/')).flatMap(([key,bytes])=>{
  const [z,x,y]=key.split('/').map(Number),layer=new VectorTile(new Pbf(bytes)).layers[LAYER];
  return Array.from({length:layer.length},(_,i)=>layer.feature(i).toGeoJSON(x,y,z));
 });
 const {dom,window,maps,errors}=await start({search:'?mode=service',frequencyClock:{now:()=>1000,setTimer:()=>0,clearTimer:()=>{}}});
 try{
  const map=maps[0],doc=window.document;map.handlers['style.load']();map.project=([lng,lat])=>({x:500+lng*100,y:400+lat*100});
  const show=properties=>{
   map.rendered=[{source:'serviceRoutes',sourceLayer:'service_routes',layer:{id:'service-routes'},properties,geometry:{type:'LineString',coordinates:[[0,0],[1,0]]}}];
   map.handlers.click({point:{x:550,y:400},lngLat:{lng:.5,lat:0}});
  };
  const links=scope=>[...doc.querySelectorAll(`[data-relation-scope="${scope}"] a`)].map(a=>a.href);
  const urls=ids=>ids.map(id=>`https://www.openstreetmap.org/relation/${id}`);
  const south=features.find(f=>f.properties.id==='relation-10'&&f.properties.segment_relation_ids==='[20]').properties;
  show(south);
  assert.deepEqual(links('group'),urls([10,20,30]));assert.deepEqual(links('segment'),urls([20]));
  const relationNames=scope=>[...doc.querySelectorAll(`[data-relation-scope="${scope}"] a.external-link`)].map(a=>a.textContent);
  assert.deepEqual(relationNames('group'),['Relation 10 (display identity)','Relation 20','Relation 30']);
  assert.deepEqual(relationNames('segment'),['Relation 20']);
  assert.match(doc.getElementById('detail-content').textContent,/Relation 10 \(display identity\)/);
  assert.match(doc.getElementById('detail-content').textContent,/does not establish identical stops, timetable matches or frequency/);
  const language=doc.getElementById('language');language.value='en';language.dispatchEvent(new window.Event('change'));
  assert.deepEqual(links('segment'),urls([20]),'translated redraw retains provenance');
  doc.getElementById('details-close').click();assert.equal(doc.getElementById('details').hidden,true);
  show({...south,segment_relation_ids:'[30]'});assert.deepEqual(links('segment'),urls([30]),'reopening a branch replaces previous contributors');
  const members=[
   [30,'支線',{'name:en':'Branch'},'West','A','Metro'],
   [10,'普通',{'name:en':'Local'},'East','A','Metro'],
   [20,'快速',{'name:en':'Rapid'},'East','A','Metro'],
  ];
  const withLabels=rows=>show({...south,name:'A',operator:'East / West',service_member_labels:JSON.stringify(rows)});
  withLabels(members);
  const details=()=>doc.getElementById('detail-content').textContent;
  assert.match(details(),/Names in groupLocal \/ Rapid \/ Branch/);
  assert.match(details(),/Names on this segmentRapid/);
  assert.match(details(),/Operators on this segmentEast/);
  assert.match(doc.querySelector('[data-relation-scope="segment"]').textContent,/Rapid · 快速 · A · East/);
  assert.doesNotMatch(doc.querySelector('[data-relation-scope="segment"]').textContent,/Local|West/);
  for(const rows of [[members[0],members[0],members[2]],members.slice(1),[...members.slice(1),[99,'Foreign',{},'','','']],
   [[30,'bad',{'name:en':false},'','',''],...members.slice(1)]]){
   withLabels(rows);
   assert.doesNotMatch(details(),/Names on this segment|Operators on this segment|Foreign/);
   assert.deepEqual(links('segment'),urls([20]));
  }
  for(const group of ['[10,20]','[20,10,20]']){
   show({...south,id:'relation-20',group_relation_ids:group,segment_relation_ids:'[20]'});
   assert.deepEqual(links('group'),[],'a noncanonical representative invalidates group provenance');
   assert.deepEqual(links('segment'),[],'a noncanonical representative invalidates segment provenance');
   assert.match(doc.getElementById('detail-content').textContent,/Constituent source relations are unavailable/);
   assert.equal(doc.querySelector('#detail-content a').href,'https://www.openstreetmap.org/relation/20');
   assert.doesNotMatch(doc.getElementById('detail-content').textContent,/display identity/);
  }
  show({...south,group_relation_ids:'[20,10,20]',segment_relation_ids:'[20]'});
  assert.deepEqual(links('group'),urls([10,20]),'the lowest normalized group ID remains canonical');
  assert.deepEqual(links('segment'),urls([20]),'the canonical relation need not contribute to this segment');
  assert.match(doc.getElementById('detail-content').textContent,/Relation 10 \(display identity\)/);
  for(const invalid of [undefined,'[999]','["<script>alert(1)</script>"]','[0]','[9007199254740992]','[10,']){
   show({...south,segment_relation_ids:invalid});
   assert.deepEqual(links('group'),[]);assert.deepEqual(links('segment'),[]);
   assert.match(doc.getElementById('detail-content').textContent,/Constituent source relations are unavailable/);
   assert.equal(doc.querySelector('#detail-content a').href,'https://www.openstreetmap.org/relation/10');
  }
  assert.equal(errors.length,0);
 }finally{dom.window.close();}
});

for(const error of [{status:400},{status:401},{status:403},{status:404},{message:'Bad response code: 403'},
  {message:'AJAXError: 404 (Not Found)'},{message:'AJAXError: Forbidden (403): https://metadata.test/permanent.json'},{name:'SyntaxError',message:'bad JSON'}]) test(`non-rail metadata app handler does not retry ${JSON.stringify(error)}`,async()=>{
  const clock=recoveryClock(),app=await start({metadataClock:clock}),map=app.maps[0];
  try {
    map.handlers['style.load']();map.sources.other={url:'https://metadata.test/tiles.json',loaded:()=>true,setUrl:url=>clock.retries.push(url)};
    map.handlers.error({sourceId:'other',error});assert.equal(clock.timers.size,0);
    assert.ok(app.window.document.getElementById('map-status').classList.contains('error'),'permanent failure stays visible');
  } finally {map.handlers.remove();app.dom.window.close();}
});
test('non-rail metadata app handler owns one transient timer and cancels it on permanent failure, success or removal',async()=>{
  const clock=recoveryClock(),app=await start({metadataClock:clock}),map=app.maps[0];
  try {
    map.handlers['style.load']();map.sources.other={url:'https://metadata.test/tiles.json',loaded:()=>true,setUrl:url=>clock.retries.push(url)};
    const fail=error=>map.handlers.error({sourceId:'other',error});
    fail({status:503});fail({status:503});assert.equal(clock.timers.size,1);assert.equal([...clock.timers.values()][0].delay,5000);
    fail({status:403});assert.equal(clock.timers.size,0);
    fail({status:503});fail({name:'AbortError',message:'Aborted'});assert.equal(clock.timers.size,0);
    fail({status:503});map.handlers.sourcedata({sourceId:'other',sourceDataType:'metadata',isSourceLoaded:false});assert.equal(clock.timers.size,0);
    map.sources.other.url='atlasbase://en/https://basemap.test/fixture.pmtiles';fail({message:'Bad response code: 503'});assert.equal(clock.timers.size,0,'no second basemap retry budget');
    map.sources.other.url='https://metadata.test/tiles.json';fail({status:503});map.handlers.remove();assert.equal(clock.timers.size,0);
  } finally {map.handlers.remove();app.dom.window.close();}
});

for (const sourceId of ['openmaptiles','satellite','osm']) test(`partial ${sourceId} recovery cannot clear another failed tile`,async()=>{
 const f=await recoveryApp();try{
  const a=failedRailTile(1),b=failedRailTile(2),healthy={state:'loaded',tileID:{canonical:{z:7,x:3,y:2}}};
  const fail=tile=>f.map.handlers.error({sourceId,tile,error:{status:403,message:'HTTP 403'}});
  const data=tile=>f.map.handlers.sourcedata({sourceId,tile,isSourceLoaded:true});
  fail(a);fail(b);data(healthy);
  assert.equal(f.status.classList.contains('error'),true,'a successful sibling is not recovery evidence for either failed tile');
  a.state='loaded';data(a);
  assert.equal(f.status.classList.contains('error'),true,'partial recovery retains the remaining tile failure');
  b.state='loaded';data(b);
  assert.equal(f.status.classList.contains('error'),false,'all recorded tile failures recovered');
 }finally{f.close();}
});

test('non-rail metadata, tiles and source-less resources recover independently',async()=>{
 const f=await recoveryApp();try{
  const sourceId='openmaptiles',tile=failedRailTile();
  f.map.handlers.error({sourceId,error:{status:403}});f.map.handlers.error({sourceId,tile,error:{status:403}});
  f.map.handlers.sourcedata({sourceId,sourceDataType:'metadata',isSourceLoaded:true});
  assert.equal(f.status.classList.contains('error'),true,'metadata success cannot erase failed tile');
  f.map.handlers.error({error:new Error('glyph failure without source identity')});
  tile.state='loaded';f.map.handlers.sourcedata({sourceId,tile,isSourceLoaded:true});
  assert.equal(f.status.classList.contains('error'),true,'source success cannot prove a source-less glyph recovered');
 }finally{f.close();}
});
test('non-rail source replacement retires old errors but hiding does not claim recovery',async()=>{
 const f=await recoveryApp();try{
  const sourceId='openmaptiles',tile=failedRailTile();f.map.handlers.error({sourceId,tile,error:{status:403}});
  f.window.document.querySelector('[data-background="satellite"]').click();
  assert.equal(f.status.classList.contains('error'),true);
  f.map.sources[sourceId]={url:'replacement'};
  f.map.handlers.sourcedata({sourceId,sourceDataType:'metadata',isSourceLoaded:true});
  assert.equal(f.status.classList.contains('error'),false);
 }finally{f.close();}
});
test('non-rail cached failures become visible again without a new error event',async()=>{
 const f=await recoveryApp();try{
  const sourceId='openmaptiles',source=f.map.getSource(sourceId),tile=failedRailTile();let active=[tile];
  f.map.style={tileManagers:{[sourceId]:{getSource:()=>source,getIds:()=>active.map((_,i)=>i),getTileByID:i=>active[i]}}};
  f.map.handlers.error({sourceId,tile,error:{status:403}});assert.equal(f.status.classList.contains('error'),true);
  active=[];f.map.handlers.moveend();assert.equal(f.status.classList.contains('error'),false);
  active=[tile];f.map.handlers.moveend();assert.equal(f.status.classList.contains('error'),true,'cached failure remains known');
  tile.state='loaded';f.map.handlers.sourcedata({sourceId,tile,isSourceLoaded:true});assert.equal(f.status.classList.contains('error'),false);
 }finally{f.close();}
});

for (const styleLoaded of [false, true]) test(`explicit pitched 2D share survives ${styleLoaded ? 'warm' : 'cold'} camera restoration`, async () => {
 const {dom,window,maps,errors}=await start({styleLoaded, search:'?terrain3d=0#12/35/139/0/45'});
 try {
   const map=maps[0];
   assert.equal(map.getPitch(),45);
   assert.equal(map.getTerrain(),null,'initial jump preserves shared 2D mode');
   // Exercise the registered once callback as well as the normal style handler.
   for(const callback of map.onceHandlers?.['style.load']||[]) callback();
   map.handlers['style.load']?.();
   assert.equal(map.getPitch(),45);
   assert.equal(map.getTerrain(),null,'style-ready restoration stays in 2D');
   const button=map.controls.flatMap(control=>control.buttons||[]).find(button=>button.id==='terrain-toggle');
   assert.equal(button.getAttribute('aria-pressed'),'false');
   assert.equal(window.location.search,'');
   map.setPitch(50);
   assert.equal(map.getTerrain()?.source,'terrain3d','a later user tilt can enable 3D');
   assert.deepEqual(errors,[]);
 } finally {dom.window.close();}
});

test('a remembered explicit 2D pitched globe view remains 2D', async () => {
 const {dom,maps,errors}=await start({savedView:{c:[139,35],z:3,b:0,p:45,g:true,t:false}});
 try {
   const map=maps[0];
   for(const callback of map.onceHandlers?.['style.load']||[]) callback();
   map.handlers['style.load']?.();
   assert.equal(map.getPitch(),45);
   assert.equal(map.getTerrain(),null);
   map.setPitch(50);
   assert.equal(map.getTerrain()?.source,'terrain3d');
   assert.deepEqual(errors,[]);
 } finally {dom.window.close();}
});

test('switching to 2D stops an older ease before arming exit suppression',async()=>{
 const {dom,maps,errors}=await start();
 try {
   const map=maps[0];map.handlers['style.load']();map.setPitch(75);
   const button=map.controls.flatMap(control=>control.buttons||[]).find(button=>button.id==='terrain-toggle');
   let easing=true;const frames=[];
   let censuses=0;
   const query=map.queryRenderedFeatures.bind(map);
   map.queryRenderedFeatures=(...args)=>{if(!args.length)censuses++;return query(...args);};
   // Pinned MapLibre easeTo begins with _stop(), whose previous ease emits
   // moveend synchronously. That must not clear the new exit's suppression.
   map.stop=()=>{if(easing){easing=false;map.handlers.moveend();}};
   map.easeTo=options=>{
     map.stop();
     assert.equal(options.pitch,0);
     assert.equal(options.duration,0,'explicit cancellation must not wait on a rendered frame');
     assert.equal('zoom' in options,false,'returning to 2D preserves the current zoom');
     for(const pitch of [60,35,0]) {
       map.setPitch(pitch);
       frames.push([pitch,map.getTerrain()]);
     }
     map.handlers.moveend();
   };
   button.click();
   assert.deepEqual(frames,[[60,null],[35,null],[0,null]]);
   assert.equal(button.getAttribute('aria-pressed'),'false');
   assert.equal(censuses,0,'neither moveend may read the previous terrain framebuffer');
   const afterRender=map.onceHandlers?.render?.at(-1);
   assert.ok(afterRender,'the rendered-feature census is deferred, not removed');
   afterRender();
   assert.equal(censuses,1,'the status is refreshed on the flat frame');
   assert.deepEqual(errors,[]);
   map.setPitch(75);
   button.click();
   const beforeError=censuses;
   map.handlers.error({sourceId:'bathymetry',error:new Error('fixture depth tile outage')});
   const status=dom.window.document.getElementById('map-status');
   assert.match(status.textContent,/Bathymetry tiles could not load/);
   assert.equal(censuses,beforeError,'source warnings remain immediate without a GPU census');
   assert.match(String(errors.at(-1)),/Map resource error/);
 }finally{dom.window.close();}
});

test('neutral rail reference starts hidden and follows only the selected track outage through mode changes and recovery',async()=>{
 const f=await start({search:'?mode=speed'});
 try{
  const map=f.maps[0];map.handlers['style.load']();map.zoom=6;
  const visibility=()=>map.getLayoutProperty('rail-reference-main','visibility');
  assert.equal(visibility(),'none','loading and healthy providers do not pre-render gray');
  map.handlers.error({sourceId:'stations',error:{status:403,message:'HTTP 403'}});
  assert.equal(visibility(),'none','station failure is not track failure');
  map.handlers.error({sourceId:'speed',error:{status:403,message:'HTTP 403'}});
  assert.equal(visibility(),'visible','permanent track errors still need reference geometry');
  f.window.document.querySelector('[data-mode="electrification"]').click();
  assert.equal(visibility(),'none','a different theme does not inherit the speed outage');
  f.window.document.querySelector('[data-mode="speed"]').click();
  assert.equal(visibility(),'visible');
  map.handlers.sourcedata({sourceId:'speed',sourceDataType:'metadata'});
  assert.equal(visibility(),'none','actual source recovery retires gray references');
  map.handlers.error({sourceId:'speed',error:{status:503,message:'HTTP 503'}});
  f.window.document.querySelector('[data-mode="infrastructure"]').click();
  assert.equal(visibility(),'none');
  assert.equal(map.getLayoutProperty('infrastructure-reference-main','visibility'),'visible');
 }finally{f.dom.window.close();}
});

test('railway and place search request rare Han only for displayed text and preserve the original name',async()=>{
 const requests=[];
 const rail=[{osm_id:13,latitude:12,longitude:34,railway:'station',name:'Central 𫴶河',operator:'栐帶𠀧','name:fr':'Hidden 𧒽'}];
 const places=[{osm_type:'node',osm_id:14,lat:'13',lon:'35',class:'place',type:'town',name:'Town 𪜀',display_name:'Town 𪜀'}];
 const fetcher=async input=>{
   const url=String(input);
   requests.push(url);
   const data=url.includes('rare-han-v1/index.json')?{blocks:[0x2bd,0x200,0x2a7,0x274]}:
     url.includes('/facility')?rail:url.includes('nominatim')?places:structuredClone(style);
   return {ok:true,status:200,json:async()=>data};
 };
 const {dom,window,fonts,errors}=await start({fontFaces:true,fetcher});
 const doc=window.document, slices=()=>fonts.filter(face=>face.family==='Atlas Rare Han');
 try {
   assert.equal(slices().length,0);
   doc.getElementById('search-input').value='Central';
   doc.getElementById('search-form').dispatchEvent(new window.Event('submit',{cancelable:true}));
   for(let i=0;i<100&&slices().length<3;i++)await new Promise(r=>setTimeout(r,0));
   const results=doc.getElementById('search-results');
   assert.equal(results.hidden,false);
   assert.match(results.textContent,/Central 𫴶河/);
   assert.match(results.textContent,/栐帶𠀧/);
   assert.match(results.textContent,/Town 𪜀/);
   assert.equal(slices().length,3,'only the three visible blocks, without waiting for fonts');
   for(const block of ['2bd','200','2a7'])assert.ok(slices().some(f=>f.url.includes('rare-han-v1/'+block+'.woff2')));
   assert.equal(requests.filter(r=>r.includes('rare-han-v1/index.json')).length,1);
   const runs=[...results.querySelectorAll('[data-cjk-glyphs]')];
   assert.deepEqual(runs.map(n=>n.textContent),['𫴶河','栐帶𠀧','𪜀']);
   for(const run of runs)assert.match(run.style.fontFamily,/Atlas Rare Han/);
   const before=results.textContent;
   for(const face of slices())face.finish();
   await new Promise(r=>setTimeout(r,0));
   assert.equal(results.textContent,before);
   assert.deepEqual(errors,[]);
 }finally{dom.window.close();}
});
