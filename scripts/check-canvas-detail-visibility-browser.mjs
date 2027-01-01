import assert from 'node:assert/strict';
import geojsonvt from 'geojson-vt';
import {launchBrowser} from './browser.mjs';
import {observeFlatFrames} from './checks/flat-frame-observer.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {createPreviewServer} from './serve.mjs';

// Same observable map through a detail change, on a synthetic provider.
const center=[12.5683,55.6761], point=(dx,dy)=>[center[0]+dx,center[1]+dy];
const feature=(type,coordinates,properties)=>({type:'Feature',geometry:{type,coordinates},properties});
const tiles=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:18,extent:4096,buffer:64});
const vector={
  railway_line_high:tiles([feature('LineString',[point(-.035,0),point(.035,0)],
    {osm_id:541,feature:'rail',railway:'rail',state:'present',usage:'main'})]),
  standard_railway_text_stations:tiles([feature('Point',point(-.003,.001),
    {osm_id:542,feature:'station',railway:'station',state:'present',station:'train',station_size:'large',name:'DetailStop'})]),
  standard_railway_text_stations_med:tiles([feature('Point',point(.42,.1),
    {osm_id:544,feature:'station',railway:'station',state:'present',station:'train',station_size:'normal',name:'HandoffStop'})]),
  railway_signals:tiles([feature('Point',point(.004,-.002),{osm_id:543,railway:'signal',ref:'Fixture Detail Signal'})]),
};
const server=createPreviewServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/';
let browser;
try {
  browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
  const ctx=await browser.newContext({viewport:{width:1024,height:720},deviceScaleFactor:1,reducedMotion:'reduce'});
  try {
    await installEmptyMapProviders(ctx,base);
    const admitted=[];
    await ctx.route('https://openrailwaymap.app/**',async route=>{
      const path=new URL(route.request().url()).pathname;
      if(path.includes('railway_signals/'))admitted.push(path);
      await route.fulfill(ormVectorFixture(path,vector,undefined,{emptyLayers:true})??{status:404,body:''});
    });
    await ctx.addInitScript(observeFlatFrames);
    await ctx.addInitScript(()=>{
      localStorage.setItem('atlas_disable_webgl','1');
      window.detailFrame={painted:0,signal:false,station:false,handoff:false};
      const proto=CanvasRenderingContext2D.prototype, owns=c=>c.canvas.matches('canvas.atlas-flat-preview');
      const {fill,fillText}=proto;
      window.onAtlasFixtureFrame=()=>{++detailFrame.painted;detailFrame.signal=false;detailFrame.station=false;detailFrame.handoff=false;};
      proto.fill=function(...args){
        if(owns(this)&&this.fillStyle==='#765484')detailFrame.signal=true;
        return fill.apply(this,args);
      };
      proto.fillText=function(label,...args){
        if(owns(this)&&label==='DetailStop')detailFrame.station=true;
        if(owns(this)&&label==='HandoffStop')detailFrame.handoff=true;
        return fillText.call(this,label,...args);
      };
    });
    const page=await ctx.newPage();
    await page.goto(base+'?mode=infrastructure&language=en&relief=0&trackCounts=0&detail=0#12.3/'+center[1]+'/'+center[0],
      {waitUntil:'domcontentloaded',timeout:20000});
    await page.locator('canvas.atlas-flat-preview').waitFor({timeout:16000});
    const detail=page.getByRole('button',{name:/^More detail:/});
    await page.waitForFunction(()=>detailFrame.station,{},{timeout:12000});
    assert.equal(await page.evaluate(()=>detailFrame.signal),false);
    assert.equal(admitted.length,0,'a below-threshold layer must not activate its provider');
    const readout=page.locator('.map-readout');
    assert.match(await readout.textContent(),/zoom 12\.3$/);
    await detail.click();
    assert.match(await readout.textContent(),/zoom 12\.3 · tile detail: high$/);
    await page.waitForFunction(()=>detailFrame.station&&detailFrame.signal,{},{timeout:12000});
    assert.ok(admitted.length>0,'the canvas must actually read the newly visible layer');
    await detail.click();
    await page.waitForFunction(()=>/highest tile detail/.test(document.querySelector('[aria-label^="More detail:"]')?.ariaLabel));
    assert.match(await readout.textContent(),/zoom 12\.3 · tile detail: highest$/);
    const oldFrame=await page.evaluate(()=>detailFrame.painted);
    await detail.click();
    await page.waitForFunction(n=>detailFrame.painted>n&&detailFrame.station&&!detailFrame.signal,oldFrame,{timeout:12000});
    assert.match(await detail.getAttribute('aria-label'),/normal tile detail/);
    assert.match(await readout.textContent(),/zoom 12\.3$/);
    await page.goto(base+'?mode=infrastructure&language=en&relief=0&trackCounts=0&detail=0#6.3/'+center[1]+'/'+center[0],
      {waitUntil:'domcontentloaded',timeout:20000});
    await page.waitForFunction(()=>detailFrame.painted>0,{},{timeout:12000});
    assert.equal(await page.evaluate(()=>detailFrame.handoff),false,'normal stations are filtered below the z7 handoff');
    await detail.click();
    await page.waitForFunction(()=>detailFrame.handoff,{},{timeout:12000});
    console.log('PASS Canvas normal station labels survive the provider handoff at adjusted zoom 7.');
    console.log('PASS Canvas detail changes admit and paint the same thresholded signal, then remove it on return.');
  } finally {await ctx.close();}
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
}
