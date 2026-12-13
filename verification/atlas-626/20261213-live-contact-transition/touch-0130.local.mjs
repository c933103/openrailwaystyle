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
    await context.route('**/vendor/maplibre-gl-5.24.0-atlas.10.js*',route=>
      route.fulfill({status:200,contentType:'text/javascript',body}));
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
  const center=()=>page.evaluate(()=>window.touchPanMap.getCenter().toArray());
  const left=59,right=433,y=438;
  const point=(type,x)=>input.send('Input.dispatchTouchEvent',{
    type,touchPoints:x==null?[]:[{x,y,id:1,radiusX:7,radiusY:7,force:1}],
  });
  const waitForFrame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const canvasHit=await page.evaluate(([a,b,y])=>[a,b].every(x=>document.elementFromPoint(x,y)?.matches('canvas.maplibregl-canvas')),[left,right,y]);
  assert.ok(canvasHit,'gesture must hit the actual map at both endpoints');
  for(const steps of [3,12]){
    const move=async(a,b)=>{
      for(let i=1;i<=steps;i++)await point('touchMove',Math.round(a+(b-a)*i/steps));
    };
    const prior=await center();
    await point('touchStart',left);
    await move(left,right);
    await waitForFrame();
    const away=await center();
    await move(right,left);
    await point('touchEnd');
    await waitForFrame();
    await page.waitForFunction(()=>!window.touchPanMap.isMoving());
    const back=await center();
    const scale=512*2**16.2/360;
    assert.ok((prior[0]-away[0])*scale>300,JSON.stringify({steps,prior,away,back}));
    const residual=(prior[0]-back[0])*scale;
    // Retain both observed values; classify against the original 2 CSS px threshold below.
    rows.push({steps,residual});
  }
  const touch=await page.evaluate(()=>window.touchPanWitness);
  assert.equal(touch.start,2);
  assert.equal(touch.end,2);
  assert.ok(touch.move>=20,JSON.stringify(touch));
  if(process.env.ATLAS_VARIANT==='resumed')assert.equal(routes,1);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({browser:browser.version(),touch,rows,passed:rows.every(x=>Math.abs(x.residual)<2)}));
}finally{await browser.close();await server.close();}

