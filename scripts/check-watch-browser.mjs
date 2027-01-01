// Actual app layout/gestures; this does not claim physical-watch performance.
import assert from 'node:assert/strict';
import {serveAtlasAppFixture} from './atlas-app-browser-fixture.mjs';
import {mkdir,readFile} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
const root=process.env.ATLAS_TEST_URL || 'http://127.0.0.1:4173';
const browser=await launchBrowser({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
try {
  await checkStartupRecovery(browser);
  const context=await browser.newContext({viewport:{width:240,height:240},hasTouch:true,serviceWorkers:'block'}),page=await context.newPage();
  await installEmptyMapProviders(context,root+'/');
  await page.goto(root+'/?ui=watch&mode=service&relief=0#15/22.405/113.98',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.dataset.mapReady==='true',{},{timeout:60000});
  await page.evaluate(async()=>{window.testMap=(await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src)).map;});
  await mkdir('browser-review',{recursive:true});
  for(const size of [192,240,280]){
    await page.setViewportSize({width:size,height:size});
    await page.waitForFunction(size=>document.querySelector('#map canvas')?.getBoundingClientRect().width===size,size,{timeout:5000});
    const idle=await page.evaluate(()=>{
      const visible=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden';};
      const r=testMap.getCanvas().getBoundingClientRect();
      return {rect:[r.x,r.y,r.width,r.height],visible:[...document.querySelectorAll('.panel,.maplibregl-control-container,.maplibregl-ctrl,.detail-panel,.map-status,#draw-toolbar,#measure-toolbar,#watch-menu')].filter(visible).map(e=>e.id||e.className)};
    });
    assert.deepEqual(idle.rect,[0,0,size,size]);assert.deepEqual(idle.visible,[],'idle map has zero visible UI controls');
    await page.mouse.move(size/2,size/2);await page.mouse.down();
    // Keep the physical press held until the browser handles its timer. A
    // fixed 760 ms release can overtake a delayed timer during tile rendering.
    try {await page.locator('#watch-menu').waitFor({state:'visible',timeout:5000});}
    finally {await page.mouse.up();}
    const box=await page.locator('#watch-content').boundingBox();
    for(const [x,y] of [[box.x,box.y],[box.x+box.width,box.y],[box.x,box.y+box.height],[box.x+box.width,box.y+box.height]])assert.ok(Math.hypot(x-size/2,y-size/2)<=size/2,'controls fit inside a round watch face');
    await page.locator('#watch-content select[aria-label="Railway view"]').selectOption('service');
    await page.locator('#watch-menu').waitFor({state:'hidden'});
    await page.touchscreen.tap(size/2,size/2);
    assert.equal(await page.locator('#details').isVisible(),false,'a tap does not open a detail card');
    await page.screenshot({path:`browser-review/watch-map-${size}.png`});
    console.log(`${size}px: full-face idle map, round-safe controls and basic Service selection verified`);
  }
  const centre=await page.evaluate(()=>testMap.getCenter().toArray());
  await page.mouse.move(140,140);await page.mouse.down();await page.mouse.move(185,160,{steps:8});await page.mouse.up();
  assert.notDeepEqual(await page.evaluate(()=>testMap.getCenter().toArray()),centre,'direct drag still pans');
  assert.equal(await page.locator('#watch-menu').isVisible(),false,'drag never opens controls');
  const zoom=await page.evaluate(()=>testMap.getZoom());
  await page.mouse.dblclick(140,140);await page.waitForTimeout(500);
  assert.ok((await page.evaluate(()=>testMap.getZoom()))>zoom,'double tap/click still zooms');
  const cdp=await context.newCDPSession(page),pinchStart=await page.evaluate(()=>testMap.getZoom());
  const touches=gap=>[{x:140-gap,y:140,id:1},{x:140+gap,y:140,id:2}];
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:touches(20)});
  for(const gap of [25,30,35,40,45]){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:touches(gap)});await page.waitForTimeout(20);}
  await page.waitForTimeout(760);await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  assert.equal(await page.locator('#watch-menu').isVisible(),false,'pinch never opens controls');
  assert.ok((await page.evaluate(()=>testMap.getZoom()))>pinchStart,'pinch still zooms');
  // A pan has cancelled the first hold but its finger remains active. A
  // stationary second finger must not acquire a new hold during the pinch.
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:100,y:140,id:1}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:120,y:140,id:1}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:120,y:140,id:1},{x:180,y:140,id:2}]});
  for(const x of [125,130,135]){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:140,id:1},{x:180,y:140,id:2}]});await page.waitForTimeout(20);}
  await page.waitForTimeout(760);
  assert.equal(await page.locator('#watch-menu').isVisible(),false,'pan-to-pinch with a stationary second finger never opens controls');
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await page.goto(root+'/?ui=standard&relief=0#15/22.405/113.98',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.dataset.mapReady==='true',{},{timeout:60000});
  assert.equal(await page.locator('.panel').isVisible(),true,'ordinary narrow phones retain controls');
  assert.equal(await page.locator('.maplibregl-ctrl-scale').isVisible(),true,'ordinary phones retain their visible scale');
  for(const selector of ['[data-draw="line"]','[data-measure="distance"]']){
    const state=await page.evaluate(async selector=>{
      const map=(await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src)).map;
      document.querySelector(selector).click();const before=map.doubleClickZoom.isEnabled();
      const watch=document.getElementById('watch-layout');watch.checked=true;watch.dispatchEvent(new Event('change'));
      const after=map.doubleClickZoom.isEnabled(),pressed=document.querySelector(selector).getAttribute('aria-pressed');
      watch.checked=false;watch.dispatchEvent(new Event('change'));return {before,after,pressed};
    },selector);
    assert.deepEqual(state,{before:false,after:true,pressed:'false'},'entering watch mode fully deactivates an active tool');
  }
} finally {await browser.close();}

// Active recovery is not idle map chrome. A failed label can arrive after
// watch mode hides the ordinary status, while a failed entry comes before
// the application can even apply the saved mode. Test both on loopback.
async function checkStartupRecovery(browser) {
  if (!(await readFile(new URL('../styles/index.html',import.meta.url),'utf8')).includes('id="atlas-shell-manifest"')) return;
  const fixture=await serveAtlasAppFixture();
  try {
    for(const [file,path] of [['vendor/tile-labels.js','/atlas-project/'],['app.mjs','/']]){
      const base=fixture.origin+path;
      const ctx=await browser.newContext({viewport:{width:192,height:192},hasTouch:true,serviceWorkers:'block'});
      try {
        await installEmptyMapProviders(ctx,base);
        await ctx.addInitScript(()=>localStorage.setItem('atlas_disable_webgl','1'));
        let stale=true;
        await ctx.route(base+file+'?*',route=>stale?
          route.fulfill({status:503,contentType:'text/javascript',body:''}):route.fallback());
        const page=await ctx.newPage();
        await page.goto(base+'?ui=watch&relief=0#2/0/0',{waitUntil:'domcontentloaded'});
        const button=page.locator('#map-status button');
        await button.waitFor({state:'attached'});
        for(const size of [192,280,360]){
          await page.setViewportSize({width:size,height:size});
          const box=await button.boundingBox();
          assert.ok(box && box.height>=44,'startup recovery needs a visible touch target: '+file);
          for(const x of [box.x,box.x+box.width])for(const y of [box.y,box.y+box.height])
            assert.ok(Math.hypot(x-size/2,y-size/2)<=size/2,'the full button fits the round face');
          assert.doesNotMatch(await page.locator('#map-status').textContent(),/reload/i);
        }
        await page.setViewportSize({width:192,height:192});
        await button.tap();
        await page.getByRole('button',{name:'Download failed. Try again'}).waitFor();
        assert.equal(await page.locator('#map canvas').count(),0);
        stale=false;
        await Promise.all([page.waitForEvent('domcontentloaded'),button.tap()]);
        await page.locator('body[data-ui="watch"] canvas.atlas-flat-preview').waitFor();
        assert.equal(await page.locator('.map-status').isVisible(),false);
        assert.equal(await button.count(),0);
        console.log('PASS: actionable startup recovery and clean watch restart',file);
      } finally {await ctx.close();}
    }
  } finally {await fixture.close();}
}
