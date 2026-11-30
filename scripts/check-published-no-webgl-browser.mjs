// Exercise the published application with real Firefox and with hardware
// WebGL disabled. First-party application files and data are fetched from the
// selected deployment; external provider responses are synthetic and no
// provider traffic is sent. The browser profile and drawings are disposable.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';

const base = (process.env.MAP_BASE_URL || 'http://127.0.0.1:4173/').replace(/\/?$/, '/');
const destination = new URL('?mode=infrastructure&language=en&relief=0&transport=0#9/35.68/139.76', base).href;
const browser = await launchBrowser({engine: 'firefox', executablePath: process.env.FIREFOX_EXECUTABLE,
  firefoxUserPrefs: {'webgl.disabled': true}});
try {
  const context = await browser.newContext({serviceWorkers: 'block', viewport: {width: 1220, height: 800}, deviceScaleFactor: 1});
  await installEmptyMapProviders(context, base, {firstParty: 'network'});
  await context.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    window.atlasCheckGL = [];
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      const context = getContext.call(this, type, ...args);
      if (['webgl', 'webgl2', 'experimental-webgl'].includes(type))
        window.atlasCheckGL.push({type, created: Boolean(context)});
      return context;
    };
  });
  const page = await context.newPage(), assetRequests = [], pageErrors = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.href.startsWith(base) && /\/vendor\/maplibre-gl[-.]/.test(url.pathname))
      assetRequests.push(url.pathname);
  });
  page.on('pageerror', error => pageErrors.push(error.message));
  const canvas = page.locator('canvas.atlas-flat-preview');
  const center = () => page.locator('#map').getAttribute('data-flat-center');
  async function readyCanvas() {
    await canvas.waitFor({timeout: 30000});
    await page.waitForFunction(() => {
      const c = document.querySelector('canvas.atlas-flat-preview');
      return c?.width && c?.height && c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data[3] === 255;
    }, null, {timeout: 20000});
    assert.equal(await page.locator('canvas.maplibregl-canvas').count(), 0);
  }
  async function openSettings() {
    const settings = page.locator('#settings-open');
    if (!(await settings.isVisible())) await page.locator('#controls-open').click();
    await settings.click();
  }
  await page.goto(destination, {waitUntil: 'domcontentloaded'});
  await readyCanvas();
  const blockedContexts = await page.evaluate(() => window.atlasCheckGL);
  assert.ok(blockedContexts.length > 0 && blockedContexts.every(probe => !probe.created),
    'Firefox must actually reject every WebGL context and automatically show Canvas');
  assert.equal(await page.evaluate(() => localStorage.getItem('atlas_disable_webgl')), null);
  const language = page.getByRole('combobox', {name: 'Preferred language'});
  assert.equal(await language.locator('option[value="mn-Mong"]').textContent(), 'Mongolian (traditional script)');
  await language.selectOption('mn-Mong');
  await page.reload({waitUntil: 'domcontentloaded'});
  await readyCanvas();
  assert.equal(await language.inputValue(), 'mn-Mong', 'selected label language survives reload');
  await language.selectOption('en');
  const original = await center();
  assert.ok(original);
  await canvas.press('ArrowRight');
  await page.waitForFunction(before => document.querySelector('#map').dataset.flatCenter !== before, original);
  const panned = await center();
  await openSettings();
  const toggle = page.locator('#disable-webgl');
  assert.equal(await toggle.isChecked(), false);
  const count = assetRequests.length;
  await Promise.all([page.waitForEvent('load'), toggle.click()]);
  await readyCanvas();
  assert.equal(await page.evaluate(() => localStorage.getItem('atlas_disable_webgl')), '1');
  assert.deepEqual(await page.evaluate(() => window.atlasCheckGL), []);
  assert.equal(assetRequests.length, count, 'opt-out reload must not request MapLibre JS or CSS');
  const after = (await center()).split(',').map(Number), before = panned.split(',').map(Number);
  assert.ok(after.length === 2 && after.every((value, i) => Math.abs(value - before[i]) < 0.0001),
    'the setting must preserve the current panned map');
  await page.getByRole('button', {name: 'Drawing tools', exact: true}).click();
  await page.locator('[data-draw="point"]').click();
  const point = await canvas.evaluate(el => {
    const r = el.getBoundingClientRect();
    return [r.left + r.width * .67, r.top + r.height * .28];
  });
  await page.mouse.click(...point);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('openrailwayatlas-drawing') || 'null')?.features?.length === 1);
  await page.reload({waitUntil: 'domcontentloaded'});
  await readyCanvas();
  assert.deepEqual(await page.evaluate(() => window.atlasCheckGL), []);
  assert.equal(assetRequests.length, count, 'subsequent Canvas reload must not request MapLibre');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('openrailwayatlas-drawing')).features.length), 1);
  await openSettings();
  assert.equal(await toggle.isChecked(), true);
  assert.deepEqual(pageErrors, []);
  await mkdir('browser-review', {recursive: true});
  await page.screenshot({path: 'browser-review/published-no-webgl-firefox.png'});
  console.log('PASS: Firefox native no-WebGL startup; Canvas pixels, pan, persisted opt-out without WebGL assets, and saved drawing after reload');

  // The deployed byte check is separate: pick a witness from this extract,
  // then prove the application requests it, paints it and selects its ID.
  const root = new URL('data/level-crossings/', base);
  const readFirstParty = url => context.request.get(url, {maxRedirects: 0, timeout: 8000});
  const marker = await readFirstParty(new URL('source.json', root).href);
  if (marker.status() !== 404) assert.ok(marker.ok(), 'Crossings source marker should be readable');
  const source = marker.ok() ? await marker.json() : null;
  if (marker.ok()) {
    assert.ok(source?.source === 'extract' && source.dataset === 'crossings' && source.complete === true,
      'Unexpected or incomplete deployed crossings extract marker');
    const response = await readFirstParty(new URL('index.json', root).href);
    assert.ok(response.ok(), 'The deployed crossing index should be readable');
    const {tiles} = await response.json();
    assert.ok(Array.isArray(tiles), 'The deployed crossing index must list tile paths');
    const detail = tiles.filter(path => typeof path === 'string' && /^9\/\d{1,3}\/\d{1,3}$/.test(path));
    const preferred = '9/163/324'; // sparse Patagonia witness; no dependency on a particular revision
    // If the preferred location stops being suitable, sample a bounded spread
    // of indexed detail tiles rather than silently skipping the browser check.
    const candidates = [...new Set([preferred, ...Array.from({length: 12}, (_, i) =>
      detail[Math.floor((detail.length - 1) * i / 11)])])].filter(path => detail.includes(path));
    let witness;
    for (const path of candidates) {
      const url = new URL(path + '.pbf.gz', root).href;
      const tile = await readFirstParty(url);
      assert.ok(tile.ok(), 'Indexed crossing tile should be readable: ' + path);
      const raw = await tile.body();
      assert.ok(raw.length && raw.length <= 1024 * 1024, 'Unexpected crossing tile size: ' + path);
      const bytes = raw[0] === 0x1f && raw[1] === 0x8b
        ? gunzipSync(raw, {maxOutputLength: 8 * 1024 * 1024}) : raw;
      const layer = new VectorTile(new Pbf(bytes)).layers.level_crossings;
      if (!layer?.length) continue;
      const tileFeatures = Array.from({length: layer.length}, (_, i) => layer.feature(i))
        .filter(feature => feature.type === 1).map(feature => ({
          feature, point: feature.loadGeometry()[0]?.[0],
        })).filter(({point}) => point);
      const selected = tileFeatures.find(({feature, point}) =>
        Number.isSafeInteger(feature.id) && feature.id > 0 &&
        ['road', 'foot'].includes(feature.properties.kind) && feature.properties.minor !== true &&
        [point.x, point.y].every(v => v > 32 && v < layer.extent - 32) &&
        tileFeatures.every(other => other.feature === feature ||
          Math.hypot(other.point.x - point.x, other.point.y - point.y) > 32));
      if (!selected) continue;
      const [z, x, y] = path.split('/').map(Number);
      const {feature} = selected;
      const [lon, lat] = feature.toGeoJSON(x, y, z).geometry.coordinates;
      witness = {id: feature.id, kind: feature.properties.kind, url, lat, lon};
      break;
    }
    assert.ok(witness, 'No isolated visible crossing found in the sampled deployed detail tiles');
    const crossingUrl = new URL(
      '?mode=infrastructure&language=en&relief=0&transport=0&stations=0&names=0#10/' +
      witness.lat.toFixed(10) + '/' + witness.lon.toFixed(10), base);
    const [tile] = await Promise.all([
      page.waitForResponse(r => r.url() === witness.url, {timeout: 30000}),
      page.goto(crossingUrl.href, {waitUntil: 'domcontentloaded'}),
    ]);
    assert.ok(tile.ok(), 'Firefox must receive the actual staged or published crossing tile');
    assert.ok((await tile.body()).byteLength > 0, 'Crossing tile must not be empty');
    await readyCanvas();
    const foot = witness.kind === 'foot';
    await page.waitForFunction(expected => {
      const map = document.querySelector('canvas.atlas-flat-preview');
      const rgb = map.getContext('2d').getImageData((map.width >> 1) - 2, (map.height >> 1) - 2, 5, 5).data;
      let matches = 0;
      for (let i = 0; i < rgb.length; i += 4) {
        if (expected.every((value, offset) => Math.abs(rgb[i + offset] - value) < 30) &&
          rgb[i + 3] === 255) matches++;
      }
      return matches >= 2;
    }, foot ? [160, 112, 74] : [99, 51, 44], {timeout: 20000});
    await canvas.click();
    await page.getByRole('heading', {name: foot ? 'Pedestrian level crossing' : 'Road level crossing',
      exact: true}).waitFor({timeout: 5000});
    await page.locator('#detail-content a[href="https://www.openstreetmap.org/node/' + witness.id + '"]')
      .waitFor({timeout: 5000});
    assert.equal(assetRequests.length, count, 'the real-data Canvas visit must not request MapLibre');
    assert.deepEqual(pageErrors, []);
    await page.screenshot({path: 'browser-review/published-no-webgl-crossing-firefox.png'});
    console.log('PASS: Firefox Canvas painted the first-party crossing and opened OSM node', witness.id, 'from', witness.url);
  } else {
    console.log('SKIP: no deployed extract marker; legacy Overpass data is not extract acceptance');
  }
} finally {
  await browser.close();
}
