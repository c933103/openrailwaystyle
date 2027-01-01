// Exercise the production drag/constrain code with the same MapLibre version
// as the app, independently of remote tiles and fonts.
import {readPackagedMapLibreAssets} from './packaged-maplibre-fixture.mjs';
import {launchBrowser} from './browser.mjs';
import assert from 'node:assert/strict';
import {serveAtlasAppFixture} from './atlas-app-browser-fixture.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';

const {script:mapLibreScript}=await readPackagedMapLibreAssets();
const browser = await launchBrowser({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
try {
  const page = await browser.newPage({viewport:{width:1000,height:900},hasTouch:true}), errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.log('Page error',e.message);});
  page.on('requestfailed',r=>console.log('Failed request',r.url(),r.failure()));
  page.on('console',m=>{if(m.type()==='error')console.log(m.text());});
  await page.route('**/globe-check.html',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><html><body style="margin:0"><div id="map" style="width:100vw;height:100vh;touch-action:none"></div>
    <script src="${mapLibreScript}"></script>
    <script type="module">
    import {allowPolarCentres,installGlobeDrag,zoomForLatitude,globeGroundZoom} from './globe-drag.mjs';
    window.zoomForLatitude=zoomForLatitude;window.globeGroundZoom=globeGroundZoom;
    const map=window.map=new maplibregl.Map({container:'map',center:[0,0],zoom:2,maxZoom:22,attributionControl:false,style:{version:8,projection:{type:'globe'},sources:{},layers:[{id:'background',type:'background',paint:{'background-color':'#f2efe9'}}]}});
    allowPolarCentres(map,maplibregl.LngLat,()=>1);
    const drag=window.drag=installGlobeDrag(map,{active:()=>map.getProjection()?.type==='globe'});
    map.on('load',()=>{drag.sync();window.loaded=true;});
    </script></body></html>`}));
  await page.goto((process.env.MAP_BASE_URL||'http://127.0.0.1:4173/').replace(/\/?$/,'/')+'globe-check.html');
  await page.waitForFunction(()=>window.loaded,null,{timeout:60000});
  for(const sign of [1,-1]) {
    // Reproduce the reported 89.9° / zoom 2 view and progressively closer
    // views with the pole still within the screen. Every small step must
    // move the ground instead of sticking against a latitude clamp.
    for(const [latitude,zoom] of [[89.9,2],[89.999,2],[89.99999,2]]) {
      const result=await page.evaluate(({sign,latitude,zoom})=>{
        const map=window.map, canvas=map.getCanvasContainer();
        map.jumpTo({center:[20,sign*latitude],zoom,bearing:0});
        const origin=[20,sign*latitude], initial=map.project(origin);
        const pole=map.project([20,sign*90]), crossing=Math.abs(pole.y-initial.y);
        const event=(type,y)=>new PointerEvent(type,{pointerId:1,pointerType:'mouse',button:0,buttons:type==='pointerup'?0:1,clientX:500,clientY:y,bubbles:true});
        canvas.dispatchEvent(event('pointerdown',450));
        let previous=initial.y, min=Infinity,max=0, scaleError=0;
        const steps=Math.ceil((crossing+80)/4);
        for(let i=1;i<=steps;i++) {
          window.dispatchEvent(event('pointermove',450+sign*i*4));
          const position=map.project(origin), movement=sign*(position.y-previous);
          min=Math.min(min,movement);max=Math.max(max,movement);previous=position.y;
          const expected=window.zoomForLatitude(zoom,sign*latitude,map.getCenter().lat);
          scaleError=Math.max(scaleError,Math.abs(map.getZoom()-expected));
          scaleError=Math.max(scaleError,Math.abs(window.globeGroundZoom(map.getZoom(),map.getCenter().lat)-window.globeGroundZoom(zoom,sign*latitude)));
        }
        const far={center:map.getCenter().toArray(),bearing:map.getBearing(),zoom:map.getZoom()};
        window.dispatchEvent(event('pointerup',450+sign*steps*4));
        canvas.dispatchEvent(event('pointerdown',450));
        for(let i=1;i<=steps;i++)window.dispatchEvent(event('pointermove',450-sign*i*4));
        window.dispatchEvent(event('pointerup',450-sign*steps*4));
        return {crossing,steps,min,max,scaleError,far,back:map.getCenter().toArray(),backBearing:map.getBearing(),backZoom:map.getZoom(),suppressedClick:window.drag.justDragged()};
      },{sign,latitude,zoom});
      console.log(sign,latitude,JSON.stringify(result));
      assert.ok(result.min>3.8&&result.max<4.2,'Each 4px drag step moves the ground continuously: '+JSON.stringify(result));
      assert.ok(result.scaleError<0.001,'Planet scale stays constant');
      assert.ok(Math.abs(Math.abs(result.far.center[0]-20)-180)<0.01,'Crosses to the far meridian');
      assert.ok(Math.abs(Math.abs(result.far.bearing)-180)<0.01,'Heading follows the ground across the pole');
      assert.ok(Math.abs(result.back[1]-sign*latitude)<(90-latitude)*0.01,'Reverse drag returns to its starting latitude');
      assert.ok(Math.abs(result.back[0]-20)<0.01&&Math.abs(result.backBearing)<0.01,'Reverse drag restores meridian and heading');
      assert.ok(Math.abs(result.backZoom-zoom)<0.001,'Reverse drag restores scale');
      assert.ok(result.suppressedClick,'Release after drag does not inspect a feature');
    }
  }
  const cdp=await page.context().newCDPSession(page);
  for(const input of ['mouse','touch'])for(const sign of [1,-1]) {
    await page.evaluate(sign=>window.map.jumpTo({center:[20,sign*89.9],zoom:2,bearing:0}),sign);
    const start=sign>0?200:700,end=start+sign*420;
    if(input==='mouse') {
      await page.mouse.move(500,start);await page.mouse.down();
      await page.mouse.move(500,end,{steps:105});await page.mouse.up();
    } else {
      const points=y=>[{x:500,y,id:1}];
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points(start)});
      for(let i=1;i<=105;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(start+sign*4*i)});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    }
    const view=await page.evaluate(sign=>({center:window.map.getCenter().toArray(),bearing:window.map.getBearing(),distance:sign*(window.map.project([20,sign*89.9]).y-450)}),sign);
    assert.ok(Math.abs(Math.abs(view.center[0]-20)-180)<0.01,`${input} crosses the ${sign>0?'north':'south'} pole: ${JSON.stringify(view)}`);
    assert.ok(Math.abs(view.distance-420)<2,`${input} preserves drag speed: ${JSON.stringify(view)}`);
    console.log(`PASS ${input}: ${sign>0?'north':'south'} pole crossing`);
  }
  // The selected projection and actual rendered weight are different states.
  // A view around z9.2 is not beyond the renderer's flat cutoff at base detail.
  for(const raw of [9.2,11.5,12.2]){
    const sample=type=>page.evaluate(async ({raw,type})=>{
      const map=window.map;
      map.setProjection({type});map.jumpTo({center:[0,0],zoom:raw,bearing:0,pitch:0});
      const read=()=>map.style.projection.transitionState;
      const expected=type==='mercator'||raw>=12?weight=>Math.abs(weight)<1e-6:
        raw<11?weight=>Math.abs(weight-1)<1e-6:weight=>weight>0&&weight<1;
      let weight;
      for(let i=0;i<120;i++){
        await new Promise(resolve=>{map.once('render',resolve);map.triggerRepaint();});
        weight=read();
        if(expected(weight))break;
      }
      const span=360*380/(512*2**raw);
      const points=[[span,span],[-span,span],[span,-span]].map(point=>{
        const {x,y}=map.project(point);return [x,y];
      });
      return {selected:map.getProjection().type,raw:map.getZoom(),displayed:map.getZoom(),detail:0,weight,points};
    },{raw,type});
    const flat=await sample('mercator'), globe=await sample('globe');
    const gap=Math.max(...flat.points.map(([x,y],i)=>Math.hypot(x-globe.points[i][0],y-globe.points[i][1])));
    console.log('Globe selection versus rendered projection',JSON.stringify({raw,flat,globe,gap}));
    assert.ok(Math.abs(flat.raw-raw)<1e-6&&Math.abs(globe.raw-raw)<1e-6,'probe must retain the same raw camera zoom');
    assert.equal(flat.selected,'mercator');assert.equal(flat.weight,0);
    assert.equal(globe.selected,'globe');
    if(raw<11)assert.ok(Math.abs(globe.weight-1)<1e-6,'globe still spherical at raw z9.2');
    else if(raw<12)assert.ok(globe.weight>0&&globe.weight<1,'globe blends at raw z11.5');
    else {assert.equal(globe.weight,0,'high zoom renders flat without losing selection');assert.ok(gap<0.05);}
  }
  // Switching back to Mercator must restore its normal latitude constraint
  // and native panning; the polar override belongs only to the globe.
  await page.evaluate(()=>window.map.setProjection({type:'mercator'}));
  await page.waitForFunction(()=>!window.map.transform._verticalPerspectiveTransform);
  const flat=await page.evaluate(()=>{
    window.drag.sync();window.map.jumpTo({center:[20,89.99],zoom:12});
    return {lat:window.map.getCenter().lat,pan:window.map.dragPan.isEnabled()};
  });
  assert.ok(flat.lat<=85.051129&&flat.pan,'Flat map keeps its native constraints and panning');
  assert.deepEqual(errors,[]);
} finally {await browser.close();}


// Exercise the real Atlas button and auto-switch rule with no live providers.
// Reopen with the same persistent cookies and local view, but no session state.
const fixture = await serveAtlasAppFixture();
const appBrowser = await launchBrowser();
const appUrl = fixture.origin + '/atlas-project/';
try {
  const open = async storageState => {
    const context = await appBrowser.newContext({viewport:{width:1100,height:850},serviceWorkers:'block',storageState});
    await installEmptyMapProviders(context, appUrl);
    const page = await context.newPage(), button = page.locator('#globe-toggle'), errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(appUrl+'#2/0/0');
    await page.waitForFunction(()=>document.body.dataset.mapReady === 'true');
    const expectProjection = async globe => {
      await page.waitForFunction(globe =>
        document.getElementById('globe-toggle')?.getAttribute('aria-pressed') === String(globe),globe);
    };
    const go = async zoom => {
      await page.evaluate(zoom=>{location.hash=zoom+'/0/0';},zoom);
      await page.waitForFunction(zoom=>{
        const view=JSON.parse(localStorage.getItem('atlas_view')||'{}');
        return Math.abs(view.z-zoom)<0.07 && Math.abs(view.c?.[1])<0.01;
      },zoom);
    };
    return {context,page,button,expectProjection,go,errors};
  };
  const probe = await open();
  await probe.expectProjection(true);
  const sampleMatrix = await probe.page.evaluate(async () => {
    const {map} = await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src);
    const sample = map.unproject;
    const cases = [
      {center:[9.837,46.805],zoom:12.3,pitch:60,bearing:0},   // ordinary terrain-entry camera
      {center:[179.8,59.95],zoom:5,pitch:60,bearing:45},      // north threshold, antimeridian
      {center:[-179.8,-59.95],zoom:5,pitch:60,bearing:225},   // south threshold, antimeridian
      {center:[25,70],zoom:8,pitch:60,bearing:180},          // polar majority
      {center:[0,0],zoom:3,pitch:0,bearing:0},                // no polar sampling
    ];
    return cases.map(view => {
      map.jumpTo(view);
      const {clientWidth:w, clientHeight:h}=map.getContainer();
      const grid = Array.from({length:121}, (_, i) => [w*Math.floor(i/11)/10,h*(i%11)/10]);
      const oldPolar = grid.map(point => Math.abs(sample.call(map,point).lat)>60);
      const polar = oldPolar.filter(Boolean).length;
      const prior=map.getProjection().type;
      const want=view.zoom < 4 ? 'globe' : polar>60 ? prior : 'mercator';
      // Count every read during moveend and check the exact prefix of the
      // full grid through the 61st winning vote. Minified function names
      // and stack formatting have no bearing on the number of GPU reads.
      const points=[];
      map.unproject=function(point) {
        points.push(point);
        return sample.call(this,point);
      };
      try {map.fire('moveend');}
      finally {map.unproject=sample;}
      let votes=0;
      const count=view.zoom<4?0:1+oldPolar.findIndex(p=>p===(polar>60) && ++votes===61);
      const exact=points.length===count && points.every(([x,y],i)=>x===grid[i][0] && y===grid[i][1]);
      return {actual:map.getProjection().type,want,samples:points.length,polar,count,exact};
    });
  });
  for (const row of sampleMatrix) {
    assert.equal(row.actual,row.want,JSON.stringify(sampleMatrix));
    assert.ok(row.exact,JSON.stringify(row));
  }
  assert.equal(sampleMatrix[0].samples,61,'ordinary 3D camera stops after 61 of 121 possible samples');
  assert.equal(sampleMatrix.at(-1).samples,0,'world zoom does not sample the viewport');
  for (const row of sampleMatrix.slice(1,-1)) assert.ok(row.samples>=61&&row.samples<=121,JSON.stringify(row));
  console.log('PASS: viewport sample parity and call counts',JSON.stringify(sampleMatrix));
  // The viewport probes jump through pitched and polar cameras and enqueue
  // terrain/provider work. Don't keep that renderer (or its persisted camera)
  // in the separate test of a new browsing session's manual choice.
  assert.deepEqual(probe.errors,[]);
  await probe.context.close();
  const same = await open();
  await same.expectProjection(true);
  await same.go(6);
  await same.expectProjection(false);
  await same.go(2);
  await same.expectProjection(true);
  await same.button.click(); // user chooses flat at low zoom
  await same.expectProjection(false);
  await same.go(6);
  await same.go(2); // auto would now flip back to globe
  await same.expectProjection(false);

  // The shared saved camera can be overwritten by a different tab. That
  // tab may not inherit the first tab's manual selection, or replace it.
  const other = await same.context.newPage();
  const polarRequests = [];
  other.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/vendor/polar-layer.js')) polarRequests.push(request.url());
  });
  await other.goto(appUrl+'#6/0/0');
  await other.waitForFunction(()=>document.body.dataset.mapReady === 'true');
  await other.waitForFunction(()=>document.querySelector('#globe-toggle').getAttribute('aria-pressed') === 'false');
  assert.deepEqual(polarRequests, [], 'a Mercator start defers the polar renderer');
  // Hold the real lazy import across the projection change. During a
  // packaged load the temporary module in <head> can precede the entry.
  // Reading the first module would then import polar-layer.js, not the app.
  const polarURL = '**/vendor/polar-layer.js*';
  let resume;
  const hold = new Promise(resolve => { resume = resolve; });
  await other.route(polarURL, async route => { await hold; await route.fallback(); });
  let entryURL;
  try {
    await Promise.all([
      other.waitForRequest(polarURL),
      other.evaluate(()=>{location.hash='2/0/0';}), // B still auto-switches
    ]);
    await other.waitForFunction(()=>document.querySelector('#globe-toggle').getAttribute('aria-pressed') === 'true' &&
      JSON.parse(localStorage.getItem('atlas_view')||'{}').g === true);
    entryURL = await other.evaluate(()=>document.querySelector('script[type="module"][src^="app.mjs?"]').src);
    assert.equal(new URL(entryURL).pathname, new URL('app.mjs',appUrl).pathname);
  } finally { resume(); }
  // Poll a Boolean rather than an asynchronous predicate.
  const entry = await other.evaluateHandle(src => import(src), entryURL);
  try {
    await other.waitForFunction(({map}) => Boolean(map.getLayer('polar-caps')), entry);
  } finally { await entry.dispose(); }
  assert.equal(polarRequests.length, 1, 'the transition loads and attaches the renderer once');
  await other.close();

  await same.page.reload();
  await same.page.waitForFunction(()=>document.body.dataset.mapReady === 'true');
  await same.expectProjection(false);
  await same.go(6);
  await same.go(2);
  await same.expectProjection(false);
  await same.button.click(); // the button still toggles manually
  await same.expectProjection(true);
  await same.go(6); // auto would normally choose flat here
  await same.expectProjection(true);
  const persisted = await same.context.storageState();
  assert.deepEqual(same.errors,[]);
  await same.context.close();

  const fresh = await open(persisted);
  await fresh.expectProjection(true);
  await fresh.go(6);
  await fresh.expectProjection(false);
  await fresh.go(2);
  await fresh.expectProjection(true);
  assert.deepEqual(fresh.errors,[]);
  await fresh.context.close();
  console.log('PASS: manual Map/Globe overrides auto-switch across moves and reload; a new session auto-switches normally');
} finally {await appBrowser.close(); await fixture.close();}
