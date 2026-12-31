import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import encode from 'vt-pbf';
import {encodeBundle, BUNDLE_FORMAT} from '../styles/tile-bundles.mjs';
import {currentFilter} from '../scripts/extract-release.mjs';
import {ENERGY_SOURCES} from '../scripts/energy-network-schema.mjs';
import {largestWindow} from '../scripts/measure-energy-network.mjs';
import {buildEnergyViews, frame} from '../scripts/energy-views/build.mjs';
import {createViewReader} from '../scripts/energy-views/reader.mjs';
import {maximum, measure, pageBound} from '../scripts/energy-views/measure.mjs';
import {address, child, PAGE, REF, HASH, RANGE, reference} from '../scripts/energy-views/format.mjs';
import {encodeDisplay, decodeDisplay, inspectionFeature} from '../scripts/energy-views/tile.mjs';
import {displayPath, locator, styleFields} from '../scripts/energy-views/display.mjs';

import {assertViewDemand, openViewFixture} from '../scripts/energy-views/acceptance.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const draw = features => encode.fromGeojsonVt({atlas_energy_network:{features}}, {version:2, extent:4096});
const layer = bytes => new VectorTile(new Pbf(bytes)).layers.atlas_energy_network;
const tags = (i, z) => ({
  power_state:i % 2 ? 'present' : 'disused', energy_domain:i % 2 ? 'electricity' : 'fuel',
  energy_line_style:i % 2 ? 'grid' : 'fuel', energy_voltage:i * 1000,
  energy_minzoom:z === 20 ? 20 : 5, supply_tier:'civil_network',
  name:'Test ' + i, source_detail:sha('provenance-' + i)
});
function sample(z) {
  const features = Array.from({length:100}, (_,i) =>
    ({type:1, geometry:[[i * 23,i * 37]], tags:tags(i,z)}));
  const ring = [[1,3],[90,4],[85,106],[1,99],[1,3]];
  features.push(
    {type:1, geometry:[[-64,4160],[2,1]], tags:tags(100,z)},
    {type:2, geometry:[[[3,3],[4,4]], [[1,8],[21,35],[1,8]]], tags:tags(101,z)},
    {type:2, geometry:[[[-64,-63],[300,301],[350,820],[4158,4158]]], tags:tags(102,z)},
    {type:3, geometry:[ring, [[3,6],[3,24],[36,19],[3,6]]], tags:tags(103,z)},
    {type:3, geometry:[ring], tags:tags(104,z)},
    {type:3, geometry:[[[4,5],[5,6],[4,6],[4,5]]], tags:tags(105,z)}
  );
  return draw(features);
}

test('every display record resolves to its own original properties and geometry', () => {
  for (const z of [5, 11, 12, 14, 20]) {
    const raw = sample(z), packed = encodeDisplay(raw, z);
    const full = layer(raw), drawn = layer(decodeDisplay(packed, z, 1, 1, 'test'));
    const seen = new Set();
    assert.equal(drawn.length, full.length);
    for (let i = 0; i < drawn.length; i++) {
      const feature = drawn.feature(i);
      assert.equal(feature.properties[locator], 'test/' + z + '/1/1/' + i);
      const selected = inspectionFeature(raw, z, 1, 1, i);
      const j = selected.properties.energy_voltage / 1000, original = full.feature(j);
      seen.add(j);
      assert.deepEqual(selected, original.toGeoJSON(1,1,z));
      for (const key of styleFields) assert.equal(feature.properties[key], original.properties[key]);
      assert.equal(feature.type, original.type);
      const paths = feature.loadGeometry(), before = original.loadGeometry();
      assert.equal(paths.length, before.length);
      if (z >= 12 || [101,103,105].includes(j)) assert.deepEqual(paths, before);
      if (feature.type === 1) paths.forEach(([p], k) => {
        assert.ok(Math.abs(p.x - before[k][0].x) <= 4 && Math.abs(p.y - before[k][0].y) <= 4);
      });
    }
    assert.equal(seen.size, full.length);
    assert.throws(() => decodeDisplay(packed.slice(0,-1), z, 1, 1));
    assert.throws(() => inspectionFeature(raw, z, 1, 1, full.length));
  }
});

async function fixture(t, dense) {
  const dir = await mkdtemp(join(tmpdir(), 'energy-views-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  async function put(path, bytes) {
    const file = join(dir, path);
    await mkdir(dirname(file), {recursive:true});
    await writeFile(file, bytes);
  }
  const source = {schema:4, dataset:'energy-network', complete:true, minzoom:5, maxzoom:20,
    format:BUNDLE_FORMAT, selectionFilters:{region:currentFilter('region'),gap:currentFilter('gap/0')}, denseCells:1,
    bytes:0, tiles:0, bundles:0, childBundles:0, largestBundleBytes:0, tiers:[]};
  const cases = new Map();
  for (const [name,{minzoom,maxzoom,bundleZoom}] of Object.entries(ENERGY_SOURCES)) {
    const index = {format:BUNDLE_FORMAT, zoom:bundleZoom, bundles:[]};
    source.tiers.push({name,bundleZoom});
    for (const side of [0,1]) {
      const list = [], n = side * (2 ** bundleZoom - 1), root = n + '/' + n;
      for (let z = minzoom; z <= maxzoom; z++) {
        const x = side * (2 ** z - 1), key = [z,x,x].join('/');
        const bytes = !side && z === 5 && dense ? dense
          : side && z >= 8 ? draw([{type:1,geometry:[[0,0]], tags:tags(3,z)}]) : sample(z);
        list.push([key, bytes]);
        cases.set('energynetwork://' + name + '/' + key, bytes);
      }
      const blob = gzipSync(encodeBundle(list));
      await put(name + '/' + bundleZoom + '/' + root + '.bundle.gz', blob);
      index.bundles.push(root);
      source.tiles += list.length;
      source.bundles++;
      source.bytes += blob.length;
      source.largestBundleBytes = Math.max(source.largestBundleBytes, blob.length);
    }
    await put(name + '/index.json', JSON.stringify(index));
  }
  await put('manifest.json', JSON.stringify(source));
  const blocks = [];
  const {manifest, report} = await buildEnergyViews(dir, bytes => blocks.push(bytes));
  const pack = Buffer.concat(blocks);
  const {manifestSha256} = report;
  const open = (opts = {}) => createViewReader({manifestSha256, active:() => true,
    manifest:() => manifest, range:(at, size) => pack.subarray(at, at + size), ...opts});
  return {dir, source, cases, manifest, report, pack, open};
}
const get = async (reader, url, ctrl = new AbortController()) =>
  new Uint8Array((await reader.protocol({url}, ctrl)).data);
const overview = 'energynetwork://overview/5/0/0';

test('validated candidate round-trips all zooms, high coordinates and both leaf forms', async t => {
  const {dir, source, cases, manifest, report, pack, open} = await fixture(t);
  const {metadata} = report;
  assert.equal(metadata.sha256, sha(pack));
  assert.equal(metadata.size, pack.length);
  assert.equal(metadata.source, sha(await readFile(join(dir, 'manifest.json'))));
  assert.equal(metadata.tiles, cases.size);
  assert.ok(report.drawings > 0 && report.drawings < source.tiles);
  assert.equal(report.manifestBytes, manifest.length);
  assert.equal(report.tiers.length, 11);
  assert.deepEqual((await buildEnergyViews(dir)).report, report);
  const reader = open();
  for (const [url, raw] of cases) {
    const result = await get(reader, url);
    const actual = layer(result), prior = layer(raw);
    assert.equal(actual.length, prior.length, url);
    const id = actual.feature(0).properties[locator];
    if (id) {
      const picked = await reader.inspect(id);
      assert.equal(sha('provenance-' + picked.properties.energy_voltage / 1000), picked.properties.source_detail);
      await assert.rejects(reader.inspect('f'.repeat(64) + id.slice(64)), /Stale/);
    } else assert.deepEqual(result, new Uint8Array(raw));
    structuredClone(result.buffer, {transfer:[result.buffer]});
    assert.equal(layer(await get(reader, url)).length, prior.length);
  }
  assert.equal((await get(reader, 'energynetwork://equipment/20/1/1')).length, 0);
  await assert.rejects(get(reader, 'energynetwork://detail/20/0/0'), /tier/);
  await assert.rejects(get(reader, 'energynetwork://detail/12/4096/0'), /coordinate/);
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({...source, tiles:1}));
  await assert.rejects(buildEnergyViews(dir), /mismatch/);
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({...source, selectionFilters:{}}));
  await assert.rejects(buildEnergyViews(dir), /Outdated/);
});

test('inactive views stay cold, concurrent callers share reads and cancellation is local', async t => {
  const {open, pack, manifest} = await fixture(t);
  let active = false, release, calls = 0;
  const reader = open({active:() => active, manifest:() => {
    calls++;
    return new Promise(resolve => { release = () => resolve(manifest); });
  }, range:(at, size) => { calls++; return pack.subarray(at, at + size); }});
  assert.equal((await get(reader, overview)).length, 0);
  assert.equal(calls, 0);
  active = true;
  const ctrl = new AbortController();
  const aborted = get(reader, overview, ctrl), first = get(reader, overview), next = get(reader, overview);
  ctrl.abort();
  await assert.rejects(aborted, {name:'AbortError'});
  release();
  assert.deepEqual(await first, await next);
  assert.equal(calls, 5); // manifest + three pages + display
  const id = layer(await get(reader, overview)).feature(0).properties[locator];
  await reader.inspect(id);
  assert.equal(calls, 6);
  active = false;
  await assert.rejects(reader.inspect(id), {name:'AbortError'});
  assert.equal(calls, 6);
});

test('reject a corrupt or short read, retry without poisoning the cache, bound a stalled request', async t => {
  const {open, pack, manifest} = await fixture(t);
  let count = 0;
  const reader = open({range:(at, size) => {
    count++;
    if (count === 1) return new Uint8Array(size);
    if (count === 2) return pack.subarray(at, at + size - 1);
    return pack.subarray(at, at + size);
  }});
  for (let i = 0; i < 2; i++) await assert.rejects(get(reader, overview), /mismatch/);
  assert.ok((await get(reader, overview)).length);
  assert.equal(count, 6);
  await assert.rejects(get(open({manifest:() => manifest.subarray(0, -1)}), overview), /mismatch/);
  await assert.rejects(get(open({range:() => new Promise(() => {}), timeout:25}), overview), {name:'TimeoutError'});
});

test('large tiles bind every range, including both sides of a prefix boundary', () => {
  for (const size of [RANGE-1, RANGE, RANGE+1, 2*RANGE-HASH, 2*RANGE-HASH+1, 314159]) {
    const raw = Buffer.alloc(size, 8), stored = frame(raw);
    const n = Math.ceil(stored.length / RANGE) - 1;
    assert.deepEqual(stored.subarray(n * HASH), raw);
    for (let i = 0; i < n; i++) {
      const part = stored.subarray((i+1) * RANGE, (i+2) * RANGE);
      assert.equal(sha(part), stored.subarray(i * HASH, (i+1) * HASH).toString('hex'));
    }
  }
  assert.throws(() => frame(Buffer.alloc(349999)), /Oversized/);
});

test('a corrupt tile range retries just that range without dropping display or source details', async t => {
  const dense = draw(Array.from({length:3000}, (_, i) => ({
    type:1, geometry:[[(i * 177) % 4096, (i * i * 43) % 4096]], tags:tags(i, 5)
  })));
  const {open, pack, report} = await fixture(t, dense);
  const control = open(), expected = await get(control, overview);
  const id = layer(expected).feature(1000).properties[locator];
  const picked = await control.inspect(id);
  const seen = [];
  let bad;
  const reader = open({range:(at, size) => {
    assert.ok(size <= RANGE);
    if (at < report.tileBytes) {
      seen.push(at);
      if (seen.length === 2) {
        bad = at;
        return new Uint8Array(size);
      }
    }
    return pack.subarray(at, at + size);
  }});
  await assert.rejects(get(reader, overview), /mismatch/);
  assert.ok(seen.length >= 2);
  const count = seen.length;
  assert.deepEqual(await get(reader, overview), expected);
  assert.deepEqual(seen.slice(count), [bad]);
  assert.deepEqual(await reader.inspect(id), picked);
  assert.ok(seen.length > count + 2);
});

test('page addresses never alias, and invalid pages and file offsets fail closed', () => {
  assert.equal(address(20,1048575,1048575), 2 ** 40 - 1);
  assert.equal(new Set(Array.from({length:1024}, (_,k) => address(5, k%32, k>>5))).size, 1024);
  const bytes = Buffer.alloc(REF);
  bytes.writeBigUInt64LE(2n ** 32n);
  bytes.writeUInt32LE(1,8);
  assert.throws(() => reference(bytes, 2 ** 32));
  assert.equal(reference(bytes, 2 ** 32 + 1).start, 2 ** 32);
  assert.throws(() => child(Buffer.from([1,0]), 0));
  assert.throws(() => child(Buffer.alloc(PAGE+1), 0));
});

test('sparse sweep agrees with the independent window enumeration including wrap and poles', () => {
  for (const z of [5, 7, 12, 14, 20]) {
    const n = 2 ** z, tiles = new Map();
    for (let i = 0; i < 70; i++) {
      const x = (n + i%17 - 8) % n, y = i%2 ? i%7 : n - 1 - i%5;
      tiles.set(x + '/' + y, (i+1)*37);
    }
    const cells = Array.from(tiles.keys(), key => {
      const [x,y] = key.split('/').map(Number);
      return y*n + x;
    }), sizes = [...tiles.values()];
    const peak = maximum(z, cells, i => sizes[i], 8, 6);
    const baseline = largestWindow(tiles,z,8,6);
    assert.equal(peak.bytes, baseline.bytes);
    assert.equal(peak.tiles, baseline.bundles);
  }
  assert.throws(() => maximum(5, [1,1], () => 2, 8, 6), /Duplicate/);
  assert.equal(pageBound(5,8,6), 9+4+1);
  const zooms = new Map([[14, {cells:[1],length:() => 250000}], [20, {cells:[2],length:() => 100000}]]);
  const [detail, equipment] = measure(zooms, 90).tiers;
  assert.equal(equipment.bytes, detail.bytes + equipment.pages*PAGE + 100000);
  assert.equal(detail.retryBytes, RANGE);
  assert.equal(detail.coldBytes + RANGE, detail.bytes);
  assert.equal(measure(zooms, RANGE + 1).tiers[0].retryBytes, RANGE + 1);
  assert.equal(detail.withinBudget, true);
  assert.equal(equipment.withinBudget, false);
});

test('a short segment never expands to fill an overview pixel, even across a grid boundary', () => {
  const line = points => points.map(([x,y]) => ({x,y}));
  const short = line([[3,3],[4,4],[5,5],[6,6]]);
  const bend = line([[3,3],[5,9],[6,6]]);
  const loop = line([[10,10],[12,11],[15,20],[10,10]]);
  assert.deepEqual(displayPath(short, 2, 1, 8), {stride:1, path:[short[0],short.at(-1)]});
  assert.deepEqual(displayPath(bend, 2, 1, 8).path, bend);
  assert.deepEqual(displayPath(loop, 2, 1, 8).path, loop);
  assert.deepEqual(displayPath(short, 2, 1, 1).path, short);
  const raw = draw([{type:2, geometry:[[[3,3],[4,4]]], tags:tags(1,7)}]);
  const packed = encodeDisplay(raw, 7);
  const decoded = layer(decodeDisplay(packed, 7, 2, 4, 'example'));
  assert.deepEqual(decoded.feature(0).loadGeometry(), layer(raw).feature(0).loadGeometry());
});

test('the local browser transport rechecks the input, file and actual tile, including repeated bytes', async t => {
  const {dir,manifest,pack,report} = await fixture(t), prefix = join(dir,'views');
  await writeFile(prefix + '.pack', pack);
  await writeFile(prefix + '.json', manifest);
  const staged = await openViewFixture(prefix, dir);
  const requests = [];
  try {
    const read = path => staged.respond(path, requests);
    await assert.rejects(read('../file'), /Unexpected/);
    await assert.rejects(read('pack/0/350000'));
    await assert.rejects(read('pack/0/' + (RANGE + 1)));
    await assert.rejects(read('pack/' + pack.length + '/1'));
    const browser = await import('data:text/javascript;base64,' + Buffer.from(staged.module).toString('base64'));
    t.mock.method(globalThis,'fetch',async url => new Response(await read(url.pathname.slice(1))));
    const protocol = browser.createEnergyNetworkProtocol({root:new URL('https://fixture.invalid/'),active:() => true});
    const tile = await protocol({url:overview}, new AbortController());
    assert.equal(layer(new Uint8Array(tile.data)).length, layer(sample(5)).length);
    assert.equal(requests.length, 5);
    const target = requests.at(-1);
    assert.equal(target.kind, 'tile');
    await read(target.path);
    const input = {requests, camera:{center:[-174.375,84.54], zoom:5, expectedBundle:'overview/5/0/0.bundle.gz'},
      active:true, protocolRequests:[overview], populated:[overview], errors:[]};
    const measured = assertViewDemand(input);
    assert.equal(measured.repeatedResponses, 1);
    assert.equal(measured.tileBytes, target.bytes * 2);
    assert.equal(measured.bytes, requests.reduce((sum,r) => sum + r.bytes, 0));
    assert.equal(measured.metadataBytes, requests.slice(0,4).reduce((sum,r) => sum + r.bytes, 0));
    assert.throws(() => assertViewDemand({...input, errors:['failure']}));
    assert.throws(() => assertViewDemand({...input, populated:[]}));
    assert.throws(() => assertViewDemand({...input, active:false}));
    const remaining = 350000 - measured.bytes;
    const retries = Array.from({length:Math.ceil(remaining / RANGE)}, (_, i) =>
      ({...target, bytes:Math.min(RANGE, remaining - i*RANGE)}));
    assert.throws(() => assertViewDemand({...input, requests:[...requests,...retries]}), /350000/);
    assert.equal(assertViewDemand({...input, active:false, requests:[], protocolRequests:[]}).bytes, 0);
  } finally {
    await staged.close();
  }
  await writeFile(prefix + '.json', JSON.stringify({...report.metadata, tilesSha256:'f'.repeat(64)}));
  await assert.rejects(openViewFixture(prefix, dir), /Wrong energy source tilesSha256/);
  await writeFile(prefix + '.json', manifest);
  pack[pack.length-1] ^= 1;
  await writeFile(prefix + '.pack', pack);
  await assert.rejects(openViewFixture(prefix, dir), /checksum mismatch/);
});
