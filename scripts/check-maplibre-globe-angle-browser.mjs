import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {launchBrowser} from './browser.mjs';
import {emptyStyleFixture,installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {serveAtlasAppFixture} from './atlas-app-browser-fixture.mjs';
import {MAPLIBRE_BACKPORT} from '../styles/map-controls.mjs';
import {restoreAtlas7} from '../tests/fixtures/maplibre-historical.mjs';
import {atlas7ControlPage} from '../tests/fixtures/atlas7-control-page.mjs';
const digest = b => createHash('sha256').update(b).digest('hex');
const body = (await readFile('styles/'+MAPLIBRE_BACKPORT.target)).toString('utf8');
assert.equal(digest(body),MAPLIBRE_BACKPORT.sha256);
// Use the exact pre-clamp release as control, independently pinned by the
// historical fixture even when the current renderer carries later repairs.
const prior=restoreAtlas7(body);
const server=await serveAtlasAppFixture(), origin=server.origin+'/';
const browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
try {
  const observed=[];
  for(const [name,bytes] of [['released',prior],['patched',body]]) {
    const ctx=await browser.newContext({viewport:{width:492,height:880},deviceScaleFactor:1,hasTouch:true,serviceWorkers:'block'});
    try {
      await installEmptyMapProviders(ctx,origin);
      if (name==='released') {
        // The control is a different build. Pair the pinned historical
        // script with its own fixture page, never the deployed entry.
        const {html}=await emptyStyleFixture(origin);
        const page=atlas7ControlPage(origin,html,bytes);
        await ctx.route(url=>url.origin===server.origin && url.pathname==='/',
          r=>r.fulfill({contentType:'text/html; charset=utf-8',body:page}));
      }
      let loaded=0;
      await ctx.route(origin+MAPLIBRE_BACKPORT.target+'*',r=>{loaded++;return r.fulfill({body:bytes,contentType:'text/javascript'})});
      const page=await ctx.newPage(),errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(origin+'?background=plain&mode=infrastructure&relief=0&trackCounts=0&detail=0&stations=0&names=0&transport=0&destinations=0&constraints=0#4.2/20/20');
      await page.locator('canvas.maplibregl-canvas').waitFor();
      await page.evaluate(async()=>{const {map}=await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src);window.motionMap=map;map.setProjection({type:'globe'});});
      await page.waitForFunction(()=>window.motionMap.isStyleLoaded()&&!window.motionMap.isMoving()&&window.motionMap.cameraHelper.useGlobeControls);
      const tracks=await page.evaluate(()=>{
        const {transform, cameraHelper}=window.motionMap;
        const out=[];
        for(const [lng,lat,z,bearing,pitch,x,y] of [[20,0,3.2,0,0,86,220],[20,0,3.2,37,30,232,443],[179.8,55,2.2,0,0,86,220]]) {
          const t=transform.clone(),pivot=t.centerPoint.clone();
          pivot.x=x;pivot.y=y;
          t.setCenter(new t.center.constructor(lng,lat));t.setZoom(z);t.setBearing(bearing);t.setPitch(pitch);
          const witness=t.center, p=t.locationToScreenPoint(witness), anchor=t.screenPointToLocation(pivot);
          let valid=t.isPointOnMapSurface(pivot);
          for(let i=1;i<=24;i++){
            const g=Math.min(i,24-i)/12,f=Math.min(i-1,25-i)/12;
            cameraHelper.handleMapControlsRollPitchBearingZoom({around:pivot,zoomDelta:Math.log2((1+g)/(1+f))},t);
            valid&&=t.isPointOnMapSurface(pivot);
          }
          const w=t.locationToScreenPoint(witness),a=t.locationToScreenPoint(anchor);
          out.push({valid,witness:Math.hypot(w.x-p.x,w.y-p.y),anchor:Math.hypot(a.x-x,a.y-y)});
        }
        return out;
      });
      assert.equal(loaded,1);
      assert.deepEqual(errors,[]);
      assert.ok(tracks.every(x=>x.valid));
      observed.push({name,tracks});
    } finally {await ctx.close();}
  }
  const [old,current]=observed.map(r=>r.tracks);
  // Reproduce exact rounding on the pinned replay platform; V8 minor builds
  // may round transcendental inputs differently. The pure-vector regression
  // test independently requires the old function to fail IEEE-754 controls.
  if(browser.version()==='140.0.7339.82' && process.platform==='linux' && process.arch==='x64')
    assert.ok(old[0].witness>24 && old[1].witness>1);
  assert.ok(current.slice(0,2).every(r=>r.witness<0.001 && r.anchor<0.001));
  // Intentional non-claim: this arithmetic fix does not suppress the
  // separately tracked heuristic hysteresis in the unchanged camera path.
  assert.ok(old[2].witness>8 && Math.abs(old[2].witness-current[2].witness)<0.001);
  console.log(JSON.stringify({browser:browser.version(),observed}));
} finally {await browser.close();await server.close();}
