import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=resolve(process.argv[2]||'.');
const sha=body=>createHash('sha256').update(body).digest('hex');
const stock=await readFile(resolve(root,'styles/vendor/maplibre-gl-5.24.0-atlas.13.js'),'utf8');
assert.equal(sha(stock),'eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8');
const marker='_shouldBePrevented(e){return e<(this._map.cooperativeGestures.isEnabled()?2:1)}';
const matches=(s,key)=>assert.equal(s.split(key).length,2,key);
matches(stock,marker);
const pos=stock.indexOf(marker), start=stock.lastIndexOf('class ',pos), end=stock.indexOf('class ',pos);
const handler=stock.slice(start,end);
const reset='this._active=!1,this._touches={}';
const threshold='this._sum._add(l),this._sum.mag()<this._clickTolerance?void 0:{around:r.div(n),panDelta:l}';
const initial='_calculateTransform(e,i,o){o.length>0&&(this._active=!0);';
for(const needle of [reset,threshold,initial])matches(handler,needle);
const gate='this._sum._add(l),this._sum.mag()<this._clickTolerance&&!(o.length===1&&n===1&&this._atlasAcceptedSingle)?void 0:';
const probe=handler.replace(reset,'this._atlasAcceptedSingle=!1,'+reset)
  .replace(threshold,gate+'(o.length===1&&n===1&&(this._atlasAcceptedSingle=!0),{around:r.div(n),panDelta:l})');
const carry=handler.replace(reset,'this._atlasAcceptedSingle=!1,this._atlasOnlySingle=!0,'+reset)
  .replace(initial,initial+'o.length>1&&(this._atlasOnlySingle=!1);')
  .replace(threshold,gate+'(()=>{const f=o.length===1&&n===1;const d=f&&this._atlasOnlySingle&&!this._atlasAcceptedSingle?new t.P(this._sum.x,this._sum.y):l;f&&(this._atlasAcceptedSingle=!0);return {around:r.div(n),panDelta:d}})()');
const arms={stock,probe:stock.slice(0,start)+probe+stock.slice(end),carry:stock.slice(0,start)+carry+stock.slice(end)};
for(const value of Object.values(arms))new Function(value);
const fingerprints=Object.fromEntries(Object.entries(arms).map(([key,value])=>[key,sha(value)]));
if(process.env.PREPARE_ONLY==='1'){
  console.log(JSON.stringify({fingerprints}));
  process.exit(0);
}

const get=async name=>import(pathToFileURL(resolve(root,'scripts',name)));
const {launchBrowser}=await get('browser.mjs');
const {installEmptyMapProviders}=await get('browser-renderer-fixture.mjs');
const {serveAtlasAppFixture}=await get('atlas-app-browser-fixture.mjs');
const server=await serveAtlasAppFixture(), origin=server.origin+'/';
let browser;
const rows=[], delay=ms=>new Promise(r=>setTimeout(r,ms));
try{
 // Chromium's gesture recognizer hid sub-threshold moves in the default
 // control. Only the fixture browser's delivery threshold changes here;
 // Atlas's actual click tolerance and the served stock bytes stay pinned.
 assert.ok(!process.env.BROWSER_WS_ENDPOINT,'need an isolated browser launch to calibrate event delivery');
 browser=await launchBrowser({
  ...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),
  args:['--touch-slop-distance=0.25'],
 });
 for(const [arm,body] of Object.entries(arms)){
  const ctx=await browser.newContext({viewport:{width:492,height:933},hasTouch:true,isMobile:true,deviceScaleFactor:1,reducedMotion:'reduce'});
  try{
   await installEmptyMapProviders(ctx,origin);
   let assets=0;
   await ctx.route(url=>url.origin===server.origin&&url.pathname.endsWith('/vendor/maplibre-gl-5.24.0-atlas.13.js'),route=>{
    assets++;
    return route.fulfill({status:200,contentType:'text/javascript',body});
   });
   const page=await ctx.newPage(), errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.addInitScript(()=>{
    window.touchWitness=[];
    for(const kind of ['start','move','end','cancel'])addEventListener('touch'+kind,event=>{
     if(event.target?.closest('#map'))touchWitness.push([kind,event.isTrusted,[...event.touches].map(t=>[t.identifier,t.clientX,t.clientY])]);
    },{capture:true,passive:true});
   });
   await page.goto(origin+'?background=plain&mode=infrastructure&relief=0&trackCounts=0&detail=0&stations=0&names=0#16.2/-0.00275/0.00275',
     {waitUntil:'domcontentloaded'});
   await page.locator('canvas.maplibregl-canvas').waitFor();
   await page.evaluate(async()=>{window.fixtureMap=(await import(document.querySelector('script[type="module"]').src)).map;});
   await page.waitForFunction(()=>fixtureMap?.isStyleLoaded());
   await page.evaluate(()=>{
    fixtureMap.addSource('touch-test-rail',{type:'geojson',data:{
      type:'Feature',properties:{identity:'touch-test-rail'},
      geometry:{type:'LineString',coordinates:[[-0.01,-0.00275],[0.013,-0.00275]]},
    }});
    fixtureMap.addLayer({id:'touch-test-rail',type:'line',source:'touch-test-rail',
      paint:{'line-color':'#ff2020','line-width':5}});
   });
   await page.waitForFunction(()=>fixtureMap.queryRenderedFeatures(undefined,{layers:['touch-test-rail']})
      .some(f=>f.properties.identity==='touch-test-rail'));
   assert.ok(assets,'requested the actual atlas.13 vendor');
   const input=await ctx.newCDPSession(page);
   const a=x=>({x,y:438,id:1}), b=x=>({x,y:482,id:2});
   const send=async(type,...touchPoints)=>{await input.send('Input.dispatchTouchEvent',{type,touchPoints});await delay(95);};
   const read=()=>page.evaluate(()=>({
     hit:document.elementFromPoint(250,438)?.matches('canvas.maplibregl-canvas'),
     x:fixtureMap.project([0.00275,-0.00275]).x, zoom:fixtureMap.getZoom(),
     moving:fixtureMap.isMoving(), events:touchWitness.slice(),
     rail:fixtureMap.queryRenderedFeatures(undefined,{layers:['touch-test-rail']})
       .some(f=>f.properties.identity==='touch-test-rail'),
   }));
   for(const trace of ['single','divided','fractional','tap','joined']){
    await page.evaluate(()=>{touchWitness.length=0;});
    const before=await read(); assert.ok(before.hit);
    await send('touchStart',a(250));
    const prefix=[];
    for(const x of trace==='divided'?[249,248]:trace==='fractional'?[249.25,248.50]:[]){
      await send('touchMove',a(x));const frame=await read();prefix.push({x,projected:frame.x-before.x,events:frame.events});
    }
    await send('touchMove',a(trace==='tap'?249:225));
    if(trace==='joined'){
     await send('touchStart',a(225),b(185));await send('touchMove',a(214),b(174));
     await send('touchMove',a(225),b(185));await send('touchEnd',b(185));
    }
    const away=await read();
    await send('touchMove',a(250));
    await delay(240);
    await send('touchEnd');
    await page.waitForFunction(()=>!fixtureMap.isMoving());
    const final=await read(), residual=final.x-before.x;
    assert.equal(final.zoom,before.zoom);
    assert.ok(before.rail&&away.rail&&final.rail,'synthetic rail remains rendered');
    assert.ok(final.events.length>=(trace==='tap'?2:3));
    assert.ok(final.events.every(([,trusted])=>trusted));
    if(trace==='joined'){
      assert.ok(final.events.some(([, ,ids])=>ids.some(([id])=>id===2)));
      assert.ok(final.events.some(([kind,,ids])=>kind==='end'&&ids.length===1&&ids[0][0]===1));
    }
    if(trace==='tap'){assert.ok(Math.abs(residual)<0.01);assert.ok(Math.abs(away.x-before.x)<0.01);}
    else{assert.ok(Math.abs(away.x-before.x)>20);if(arm==='carry')assert.ok(Math.abs(residual)<0.01);}
    rows.push({arm,trace,residual,away:away.x-before.x,rail:final.rail,prefix,events:final.events});
   }
   assert.deepEqual(errors,[]);
  }finally{await ctx.close();}
 }
 assert.ok(Math.abs(rows.find(r=>r.arm==='stock'&&r.trace==='divided').residual)>10);
 console.log(JSON.stringify({browser:browser.version(),touchSlopCssPx:0.25,fingerprints,rows},null,2));
 for(const r of rows.filter(r=>['divided','fractional'].includes(r.trace))){
   assert.equal(r.prefix.length,2);
   for(const [i,frame] of r.prefix.entries()){
     const moves=frame.events.filter(([kind,trust,ids])=>kind==='move'&&trust&&ids.some(([id])=>id===1));
     assert.equal(moves.length,i+1,'Chromium did not deliver distinct trusted prefixes: '+r.arm+'/'+r.trace);
     assert.ok(Math.abs(moves.at(-1)[2][0][1]-frame.x)<0.51,'prefix intended vs delivered coordinate differs');
     assert.ok(Math.abs(frame.projected)<0.01,'renderer accepted motion before production click tolerance');
   }
 }
 const divided=rows.find(r=>r.arm==='probe'&&r.trace==='divided');
 assert.ok(Math.abs(Math.abs(divided.residual)-2)<0.1,'expected two omitted pixels in the latch-only control');
 assert.ok(rows.some(r=>r.arm==='probe'&&['divided','fractional'].includes(r.trace)&&Math.abs(r.residual)>0.5),'latch-only negative control did not exercise a delayed start; inspect prefix witnesses');
}finally{await browser?.close();await server.close();}
