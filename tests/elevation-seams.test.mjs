import test from 'node:test';
import assert from 'node:assert/strict';
import {createElevation} from '../styles/elevation.mjs';
import {encodeTerrarium} from '../styles/dem-repair.mjs';
import {constantTile} from './helpers/terrain-grid.mjs';

const tick = () => new Promise(resolve => setImmediate(resolve));
const flush = async () => { for (let i = 0; i < 80; i++) await Promise.resolve(); };
const point = (x, y, n = 4) => [x * 360 / n - 180, Math.atan(Math.sinh((1 - 2 * y / n) * Math.PI)) * 180 / Math.PI];
function setup(load, options = {}) {
  const calls = [];
  const {heights} = createElevation('{z}/{x}/{y}', {zoom: 2, ...options, load: (key, signal) => {
    calls.push(key);
    const [z, x, y] = key.split('/').map(Number);
    return load(x, y, signal, z);
  }});
  return {calls, heights};
}

// One affine plane in world pixels. Build the tiles independently of the
// projection/interpolation code, including a non-256 native source.
for (const size of [2, 16, 256, 512]) test(`native ${size} px surface meets across both edges and a corner`, async () => {
  const {heights, calls} = setup((x, y) => {
    const tile = constantTile(0, size);
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const h = 3 * (x * size + i) + y * size + j;
      tile.data.set(encodeTerrarium(h), (j * size + i) * 4);
    }
    return tile;
  });
  const points = [], expected = [];
  for (const dy of [-0.5, -0.3, 0, 0.002, 0.5]) for (const dx of [-0.5, -0.001, 0, 0.25, 0.5]) {
    points.push(point(2 + dx / size, 2 + dy / size));
    expected.push(8 * size - 2 + 3 * dx + dy);
  }
  const actual = await heights(points);
  actual.forEach((v, i) => assert.ok(Number.isFinite(v) && Math.abs(v - expected[i]) < 1e-9, `sample ${i}: ${v} vs ${expected[i]}`));
  assert.deepEqual(calls.sort(), ['2/1/1', '2/1/2', '2/2/1', '2/2/2']);
});

test('wrap longitude at the date line, clamp only at the outermost world rows', async () => {
  const {calls, heights} = setup((x, y) => constantTile(10 * x + 100 * y, 4));
  assert.deepEqual(await heights([point(0, 0), point(4, 4), point(0, 4), point(-4, 0)]), [15, 315, 315, 15]);
  assert.deepEqual(calls.sort(), ['2/0/0', '2/0/3', '2/3/0', '2/3/3']);
  assert.deepEqual(await heights([[NaN, 1], [1, Infinity], [0, 86], [Infinity, NaN]]), [null, null, null, null]);
  assert.equal(calls.length, 4);
});

test('a projected last pixel centre never requires the next tile or masked row', async () => {
  const {calls, heights} = setup((x, y, signal, z) => {
    if (z === 12) return constantTile(-17, 256);
    assert.deepEqual([x, y], [8221, 45]);
    const tile = constantTile(-17, 256);
    tile.data.fill(0, 0, tile.data.length - 4);
    return tile;
  }, {zoom: 14});
  assert.deepEqual(await heights([point(8222 - 0.5 / 256, 46 - 0.5 / 256, 16384)]), [-17]);
  assert.deepEqual(calls, ['14/8221/45', '12/2055/11']);
});

test('positive weights require a valid same-grid neighbour, even diagonally', async () => {
  for (const bad of ['alpha', 'bathymetry void', 'implausible peak', 'different grid']) {
    const {heights} = setup((x, y) => {
      if (x !== 1 || y !== 1) return constantTile(22);
      if (bad === 'different grid') return constantTile(33, 32);
      const tile = constantTile(bad === 'bathymetry void' ? -20000 : bad === 'implausible peak' ? 10000 : 5);
      if (bad === 'alpha') tile.data[tile.data.length - 1] = 0;
      return tile;
    });
    assert.deepEqual(await heights([point(2, 2), point(2.125, 2), point(2, 2.125)]), [null, 22, 22], bad);
  }
});

test('a missing adjacent tile stays a gap until explicit retry and never poisons its neighbours', async () => {
  let offline = true;
  const {calls, heights} = setup((x, y) => {
    if (offline && x === 1 && y === 1) throw new Error('offline');
    return constantTile(x === y ? 10 : -16);
  });
  const corner = point(2, 2);
  assert.deepEqual(await heights([...Array(201).fill(corner), point(2.2, 2.3)]), [...Array(201).fill(null), 10]);
  assert.equal(calls.length, 4);
  offline = false;
  assert.deepEqual(await heights([corner, corner]), [-3, -3]);
  assert.deepEqual(calls.slice(4), ['2/1/1']);
});

test('abandoning one seam read preserves a subscriber to the adjacent tile', async () => {
  let delayed, finish;
  const {heights, calls} = setup((x, y, signal) => {
    if (x === 2) return constantTile(40);
    delayed = signal;
    return new Promise(resolve => {finish = resolve;});
  });
  const controller = new AbortController();
  const first = heights([point(2, 2.5)], {signal: controller.signal});
  const failed = assert.rejects(first, {name: 'AbortError'});
  await tick();
  const second = heights([point(1.5, 2.5)]);
  controller.abort(); await failed;
  assert.equal(delayed.aborted, false);
  finish(constantTile(60));
  assert.deepEqual(await second, [60]);
  assert.deepEqual(await heights([point(2, 2.5)]), [50]);
  assert.equal(calls.length, 2);
});

test('a late second column shares the total deadline and can be retried', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  let release, late;
  const {heights, calls} = setup((x, y, signal) => {
    if (x === 2) return new Promise(resolve => {release = resolve;});
    if (late) return constantTile(24);
    late = signal;
    return new Promise(() => {});
  }, {timeoutMs: 100, repairTimeoutMs: 15});
  const edge = point(2, 2.5);
  const result = heights([edge, point(2.5, 2.5)]);
  await flush();
  t.mock.timers.tick(98);
  release(constantTile(36)); await flush();
  t.mock.timers.tick(16); await flush();
  assert.equal(late.aborted, false);
  t.mock.timers.tick(1); await flush();
  assert.deepEqual(await result, [null, 36]);
  assert.equal(late.aborted, true);
  assert.deepEqual(await heights([edge]), [30]);
  assert.deepEqual(calls, ['2/2/2', '2/1/2', '2/1/2']);
});
