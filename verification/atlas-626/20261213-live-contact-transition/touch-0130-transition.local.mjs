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

  const variant=process.env.ATLAS_VARIANT??'base';
  if(variant==='scoped'){
    let body=await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.10.js','utf8');
    const edit=(a,b)=>{assert.equal(body.split(a).length,2);body=body.replace(a,b);};
    const reset='this._touches={},this._sum=new t.P(0,0)';
    edit(reset,reset+',this._atlasTouchPanMoved=false,this._atlasTouchPanHadMultiple=false');
    edit('_calculateTransform(e,i,o){o.length>0&&(this._active=!0);const a=pr(o,i)','_calculateTransform(e,i,o){o.length>1&&(this._atlasTouchPanHadMultiple=true);o.length>0&&(this._active=!0);const a=pr(o,i)');
    edit('this._sum._add(l),this._sum.mag()<this._clickTolerance?void 0:{around:r.div(n),panDelta:l}','this._sum._add(l),(!this._atlasTouchPanMoved||this._atlasTouchPanHadMultiple)&&this._sum.mag()<this._clickTolerance?void 0:(this._atlasTouchPanMoved=true,{around:r.div(n),panDelta:l})');
    await context.route('**/vendor/maplibre-gl-5.24.0-atlas.10.js*',route=>{routes++;return route.fulfill({status:200,contentType:'text/javascript',body});});
  }
  if(process.env.ATLAS_TEST_PRIOR_TOUCH_VENDOR){
    const body=await readFile(process.env.ATLAS_TEST_PRIOR_TOUCH_VENDOR);
    await context.route('**/vendor/maplibre-gl-5.24.0-atlas.10.js*',route=>{routes++;return route.fulfill({status:200,contentType:'text/javascript',body});});
  }
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    window.touchPanWitness=[];
    for(const kind of ['start','move','end','cancel'])addEventListener('touch'+kind,event=>{
      if(event.isTrusted&&event.target?.closest('#map'))window.touchPanWitness.push([kind,event.touches.length,Array.from(event.touches,t=>t.identifier),Array.from(event.changedTouches,t=>t.identifier)]);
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
  const inputPoint=(x,id)=>({x,y:445,id,radiusX:7,radiusY:7,force:1});
  const send=async(type,a,b)=>{await input.send('Input.dispatchTouchEvent',{type,touchPoints:[a,b].flatMap((x,i)=>x==null?[]:[inputPoint(x,i+1)])});await frame();};
  const drift=(a,b)=>a.p.map(([x,y],i)=>Math.hypot(x-b.p[i][0],y-b.p[i][1]));
  for(const projection of ['mercator','globe']){
    await page.evaluate(projection=>{const m=window.touchPanMap;m.setProjection({type:projection});m.jumpTo({center:[6,47],zoom:5,bearing:0,pitch:0});m.dragPan.disable();m.dragPan.enable({linearity:.3,maxSpeed:0,deceleration:1});window.touchPanWitness=[];},projection);
    await frame();
    const before=await state(); assert.equal(before.globe,projection==='globe');
    await send('touchStart',155); await send('touchMove',180); await send('touchMove',200);
    const soloOut=await state(); assert.ok(drift(before,soloOut)[0]>22);
    await send('touchStart',200,274);
    for(let i=1;i<=5;i++)await send('touchMove',200+10*i,274+17*i);
    const bothOut=await state(); assert.ok(bothOut.zoom-soloOut.zoom>.4);
    for(let i=4;i>=0;i--)await send('touchMove',200+10*i,274+17*i);
    await send('touchEnd',null,274); // End the second contact only.
    const rejoined=await state();
    await send('touchMove',180); await send('touchMove',155); const lastWithOne=await state();
    await send('touchEnd'); await page.waitForFunction(()=>!window.touchPanMap.isMoving()); const after=await state();
    const witness=await page.evaluate(()=>window.touchPanWitness);
    for(const point of [['start',1],['start',2],['end',1],['end',0]])assert.ok(witness.some(x=>String(x.slice(0,2))===String(point)),JSON.stringify(witness));
    assert.ok(!witness.some(([k])=>k==='cancel'));
    const edges=witness.filter(([k])=>k!=='move');
    assert.deepEqual(edges.map(x=>x.slice(0,2)),[['start',1],['start',2],['end',1],['end',0]]);
    assert.deepEqual(edges[2][2],edges[0][2]); // Original finger stayed down.
    assert.deepEqual(edges[2][3],edges[1][3]); // The joining finger alone lifted.

    await send('touchStart',160);await send('touchMove',161); const freshTap=await state();await send('touchEnd');
    assert.ok(drift(after,freshTap)[0]<.01);
    rows.push({projection,before,soloOut,bothOut,rejoined,lastWithOne,after,returnPx:drift(before,after),postReleasePx:drift(lastWithOne,after),freshTapPx:drift(after,freshTap),witness});
  }
  if(variant==='resumed'||variant==='scoped'||process.env.ATLAS_TEST_PRIOR_TOUCH_VENDOR)assert.ok(routes>0);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({browser:browser.version(),variant,routes,rows}));
}finally{await browser.close();await server.close();}
