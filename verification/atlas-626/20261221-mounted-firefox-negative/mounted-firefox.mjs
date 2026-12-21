import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {serveAtlasAppFixture} from './atlas-app-browser-fixture.mjs';

const previousPath = process.env.ATLAS_TEST_PRIOR_TOUCH_VENDOR;
const previous = previousPath && await readFile(previousPath);
if (previous) {
  assert.equal(createHash('sha256').update(previous).digest('hex'),
    'eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8',
    'negative control must be the genuine atlas.13 renderer');
}
const browser = await launchBrowser({engine:'firefox', headless:false, executablePath:process.env.FIREFOX_EXECUTABLE,firefoxUserPrefs:{'webgl.force-enabled':true,'webgl.disabled':false,'dom.w3c_touch_events.enabled':1}});
try {
  const server = await serveAtlasAppFixture();
  try {
    const origin = server.origin + '/';
    const context = await browser.newContext({
      viewport: {width: 492, height: 933}, hasTouch: true, deviceScaleFactor: 1, reducedMotion: 'reduce',
    });
    try {
      await installEmptyMapProviders(context, origin);
      let previousRequests = 0;
      if (previous) await context.route(url =>
        url.origin === server.origin && /\/vendor\/maplibre-gl-5\.24\.0-atlas\.\d+\.js$/.test(url.pathname),
      route => {
        previousRequests++;
        return route.fulfill({contentType: 'text/javascript', body: previous});
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        window.touchPanWitness = {start: 0, move: 0, end: 0};
        for (const kind of Object.keys(window.touchPanWitness)) {
          addEventListener('touch' + kind, event => {
            if (!event.isTrusted && event.target?.matches('canvas.maplibregl-canvas')) window.touchPanWitness[kind]++;
          }, {capture: true, passive: true});
        }
      });
      await page.goto(origin +
        '?background=plain&mode=infrastructure&relief=0&trackCounts=0&detail=0&stations=0&names=0#16.2/-0.00275/0.00275',
      {waitUntil: 'domcontentloaded'});
      await page.locator('canvas.maplibregl-canvas').waitFor();
      await page.evaluate(async () => {
        window.touchPanMap = (await import(document.querySelector('script[type="module"]').src)).map;
      });
      await page.waitForFunction(() => window.touchPanMap?.isStyleLoaded());
      if (previous) assert.equal(previousRequests, 1, 'must replace exactly one served renderer');

      const camera = () => page.evaluate(() => {
        const map = window.touchPanMap;
        return [map.getCenter().toArray(), map.getZoom(), map.getBearing(), map.getPitch()];
      });
      const distance = (a, b) => page.evaluate(([from, to]) => {
        const map = window.touchPanMap;
        return map.project(from[0]).dist(map.project(to[0]));
      }, [a, b]);
      const frame = () => page.evaluate(() =>
        new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const rows = [];
      for (const steps of [3, 12]) {
        const gesture = await page.evaluate(() => {
          for (const y of [438, 468, 400, 505]) {
            for (const [left, right] of [[74, 408], [59, 433], [100, 391]]) {
              let uncovered = true;
              for (let x = left; x <= right; x += 1) {
                if (!document.elementFromPoint(x, y)?.matches('canvas.maplibregl-canvas')) {
                  uncovered = false;
                  break;
                }
              }
              if (uncovered) return {left, right, y};
            }
          }
        });
        assert.ok(gesture, 'gesture must hit the actual map across its full route');
        const {left, right, y} = gesture;
        const point=(type,x)=>page.evaluate(({type,value,y,left})=>{
          const target=document.querySelector('canvas.maplibregl-canvas');
          const ended=type==='touchEnd';
          const touch=new Touch({identifier:1,target,clientX:value??left,clientY:y,radiusX:7,radiusY:7,force:1});
          const live=ended?[]:[touch];
          target.dispatchEvent(new TouchEvent(type.toLowerCase(),{bubbles:true,cancelable:true,
            touches:live,targetTouches:live,changedTouches:[touch]}));
        },{type,value:x,y,left});
        const move = async (from, to) => {
          for (let i = 1; i <= steps; i++) {
            {await point('touchMove', Math.round(from + (to - from) * i / steps));await frame();}
          }
        };
        const prior = await camera();
        await point('touchStart', left);
        await move(left, right);
        await frame();
        const away = await camera();
        await move(right, left);
        await frame();
        const held = await camera();
        await point('touchEnd');
        await page.waitForFunction(() => !window.touchPanMap.isMoving());
        await frame();
        const back = await camera();
        const row = {steps, outward: await distance(prior, away), held: await distance(prior, held),
          settled: await distance(prior, back)};
        assert.ok(row.outward > 250, JSON.stringify(row));
        assert.deepEqual(back.slice(1), prior.slice(1), 'pan must preserve zoom, bearing and pitch');
        rows.push(row);
      }
      const touch = await page.evaluate(() => window.touchPanWitness);
      assert.equal(touch.start, 2);
      assert.equal(touch.end, 2);
      assert.ok(touch.move >= 20, JSON.stringify(touch));
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({browser:browser.version(), synthetic:true, previous:!!previous,touch,rows}));
      for (const row of rows) {
        if(previous)assert.ok(row.held>1 && row.settled>1, 'historical negative input must reproduce gap: ' + JSON.stringify(row));
        else assert.ok(row.held < 0.25 && row.settled < 0.25, 'touch return missed by a visible amount: ' + JSON.stringify(row));
      }
    } finally {
      await context.close();
    }
  } finally {
    await server.close();
  }
} finally {
  await browser.close();
}
