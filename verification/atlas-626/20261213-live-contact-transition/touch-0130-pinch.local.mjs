import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {serveAtlasAppFixture} from './atlas-app-browser-fixture.mjs';

// Trusted Chromium input through the packaged map entry, not a DOM event
// dispatch or a synthetic camera update. This is a software fixture.
const server=await serveAtlasAppFixture(),origin=server.origin+'/';
const browser=await launchBrowser({
  ...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),
});
try{
  const viewport={width:492,height:933};
  const context=await browser.newContext({viewport,hasTouch:true,deviceScaleFactor:1,reducedMotion:'reduce'});
  await installEmptyMapProviders(context,origin);
  // Optional exact previously shipped asset for failing-oracle reproduction.
  let routes=0;
  if(process.env.ATLAS_VARIANT==='resumed'){
    let body=await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.10.js','utf8');
    const edit=(a,b)=>{assert.equal(body.split(a).length,2);body=body.replace(a,b);};
    const reset='this._touches={},this._sum=new t.P(0,0)';
    edit(reset,reset+',this._atlasTouchPanMoved=false');
    edit('this._sum._add(l),this._sum.mag()<this._clickTolerance?void 0:{around:r.div(n),panDelta:l}','this._sum._add(l),!(o.length===1&&this._atlasTouchPanMoved)&&this._sum.mag()<this._clickTolerance?void 0:(o.length===1&&(this._atlasTouchPanMoved=true),{around:r.div(n),panDelta:l})');
    await context.route('**/vendor/maplibre-gl-5.24.0-atlas.10.js*',route=>{routes++;return route.fulfill({status:200,contentType:'text/javascript',body});});
  }

  if(process.env.ATLAS_TEST_PRIOR_TOUCH_VENDOR){
    const body=await readFile(process.env.ATLAS_TEST_PRIOR_TOUCH_VENDOR);
    await context.route('**/vendor/maplibre-gl-5.24.0-atlas.10.js*',route=>{routes++;return route.fulfill({status:200,contentType:'text/javascript',body});});
  }
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    window.touchPanWitness={start:0,move:0,end:0};
    for(const kind of ['start','move','end'])addEventListener('touch'+kind,event=>{
      if(event.isTrusted&&event.target?.closest('#map'))window.touchPanWitness[kind]++;
    },{capture:true,passive:true});
  });
  await page.goto(origin+'?background=plain&mode=infrastructure&relief=0&trackCounts=0&detail=0&stations=0&names=0#16.2/-0.00275/0.00275',
    {waitUntil:'domcontentloaded'});
  await page.locator('canvas.maplibregl-canvas').waitFor();
  await page.evaluate(async()=>{
    window.touchPanMap=(await import(document.querySelector('script[type="module"]').src)).map;
  });
  await page.waitForFunction(()=>window.touchPanMap?.isStyleLoaded());
  const input=await context.newCDPSession(page),rows=[];
  const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const state=()=>page.evaluate(()=>{const m=window.touchPanMap; const a=m.project([6,47]),b=m.project([7.5,48]);return {center:m.getCenter().toArray(),zoom:m.getZoom(),p:[[a.x,a.y],[b.x,b.y]],globe:m.cameraHelper.useGlobeControls};});
  const point=(type,x,d)=>input.send('Input.dispatchTouchEvent',{type,touchPoints:x==null?[]:[-1,1].map((k,i)=>({x:x+k*d,y:445,id:i+1,radiusX:7,radiusY:7,force:1}))});
  for(const projection of ['mercator','globe'])for(const mode of ['pinch','combined'])for(const shift of mode==='pinch'?[0]:[-110,110]){
    await page.evaluate(projection=>{const m=window.touchPanMap;m.setProjection({type:projection});m.jumpTo({center:[6,47],zoom:5,bearing:0,pitch:0});m.dragPan.disable();m.dragPan.enable({linearity:.3,maxSpeed:0,deceleration:1});},projection);
    await frame();
    const before=await state(); assert.equal(before.globe,projection==='globe');
    await point('touchStart',246,42);
    for(let i=1;i<=6;i++){await point('touchMove',Math.round(246+shift*i/6),42+4*i);await frame();}
    const away=await state();
    for(let i=5;i>=0;i--){await point('touchMove',Math.round(246+shift*i/6),42+4*i);await frame();}
    await point('touchEnd');
    await page.waitForFunction(()=>!window.touchPanMap.isMoving());
    const after=await state();
    const residual=before.p.map(([x,y],i)=>Math.hypot(x-after.p[i][0],y-after.p[i][1]));
    const outward=before.p.map(([x,y],i)=>Math.hypot(x-away.p[i][0],y-away.p[i][1]));
    rows.push({projection,mode,shift,zoomOut:away.zoom-before.zoom,zoomBack:after.zoom-before.zoom,residual,outward});
  }
  const touch=await page.evaluate(()=>window.touchPanWitness);
  assert.equal(touch.start,12);assert.equal(touch.end,12);assert.ok(touch.move>=60);
  if(process.env.ATLAS_VARIANT==='resumed'||process.env.ATLAS_TEST_PRIOR_TOUCH_VENDOR)assert.ok(routes>0);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({browser:browser.version(),routes,touch,rows}));
}finally{await browser.close();await server.close();}
