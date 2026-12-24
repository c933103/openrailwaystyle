import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gzipSync} from 'node:zlib';
import encode from 'vt-pbf';
import {stageStationTiles} from '../scripts/stage-station-tiles.mjs';
import {encodeBundle} from '../styles/tile-bundles.mjs';
import {prepareWorldStationOverlay, WORLD_STATION_PROTOCOL} from '../styles/station-world.mjs';
import {COVERAGE_BYTES, createStationTileReader, STATION_TILE_LIMIT, stationTileOffset} from '../styles/station-tiles.mjs';

const root = new URL('https://atlas.invalid/data/station-points/');
const generation = 'a'.repeat(64);
const station = id => Buffer.from(encode.fromGeojsonVt({atlas_station_points: {
  features:[{type:1, id, geometry:[[2048,2048]], tags:{id:'node-'+id, state:'present', feature:'station'}}]
}}, {version:2}));
const points = new Map([['3/0/0',station(1)], ['4/1/1',station(2)], ['7/15/0',station(3)]]);
const bundle = gzipSync(encodeBundle(points));
const manifest = {schema:1, complete:true, license:'ODbL-1.0', minzoom:3, maxzoom:7, stations:3,
  tiles:3, bundles:1, polar:0, pendingRegions:0, completedRegions:32};
const index = {zoom:3, bundles:['0/0']};
const layout = keys => {
  const bits = Buffer.alloc(COVERAGE_BYTES);
  for (const key of keys) {
    const i = stationTileOffset(...key.split('/').map(Number));
    bits[i >> 3] |= 1 << (i & 7);
  }
  return {generation, coverage:bits.toString('base64')};
};
const tiled = {...index, tilesV1:layout(points.keys())};
const pathFor = key => 'tiles/' + generation + '/' + key + '.pbf.gz';
const tick = () => new Promise(resolve => setImmediate(resolve));

async function stage(t, {payload = bundle, meta = manifest, listing = index} = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'atlas-station-tiles-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  await mkdir(join(dir, '3/0'), {recursive:true});
  await writeFile(join(dir, '3/0/0.bundle.gz'), payload);
  await writeFile(join(dir, 'index.json'), JSON.stringify(listing));
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(meta));
  return {dir, read:name => readFile(join(dir,name))};
}

async function reader({listing = tiled, release = manifest, load, factory = createStationTileReader} = {}) {
  const calls = [], warnings = [];
  const fetcher = async (url, options) => {
    const path = String(url).slice(root.href.length);
    assert.ok(String(url).startsWith(root.href));
    if (path === 'manifest.json') return Response.json(release);
    if (path === 'index.json') return Response.json(listing);
    calls.push(path);
    if (load) return load(path,options);
    if (path === '3/0/0.bundle.gz') return new Response(bundle);
    for (const [key, bytes] of points) {
      if (path === pathFor(key)) return new Response(gzipSync(bytes));
    }
    throw Error('Unexpected station path ' + path);
  };
  const source = await prepareWorldStationOverlay({root,fetcher,createStationTileReader:factory,logger:{warn:s => warnings.push(s)}});
  assert.ok(source);
  let tile;
  source.register({addProtocol(scheme, handler) {
    assert.equal(scheme,WORLD_STATION_PROTOCOL);
    tile = async (key,controller = new AbortController()) =>
      (await handler({url:scheme+'://'+key},controller)).data;
  }});
  return {tile,calls,warnings};
}

test('the station index assigns a distinct bit to every valid z3–7 coordinate', () => {
  let n = 0;
  for (let z=3; z<=7; z++) for (let y=0; y<2**z; y++) for (let x=0; x<2**z; x++) {
    assert.equal(stationTileOffset(z,x,y),n++);
  }
  assert.equal(n,COVERAGE_BYTES * 8);
  assert.equal(n,21824);
});

test('site staging preserves the old assets and every individual station tile byte', async t => {
  const {dir,read} = await stage(t);
  const result = await stageStationTiles(dir);
  assert.equal(result.tiles,3);
  assert.match(result.generation,/^[a-f0-9]{64}$/);
  assert.deepEqual(await read('3/0/0.bundle.gz'),bundle);
  assert.deepEqual(JSON.parse(await read('manifest.json')),manifest);
  const listing = JSON.parse(await read('index.json'));
  assert.deepEqual(listing,{...index,tilesV1:{...tiled.tilesV1,generation:result.generation}});
  const {tile,calls} = await reader({listing,load:async name => new Response(await read(name))});
  for (const [key,value] of points) assert.deepEqual(Buffer.from(await tile(key)),value);
  assert.equal((await tile('5/0/1')).byteLength,0);
  assert.equal((await tile('7/127/127')).byteLength,0);
  assert.equal(calls.length,3);
  assert.ok(calls.every(key => key.startsWith('tiles/'+result.generation+'/')));
  const legacy = await reader({listing, factory:null});
  for (const [key,value] of points) assert.deepEqual(Buffer.from(await legacy.tile(key)),value);
  assert.deepEqual(legacy.calls,['3/0/0.bundle.gz']);
  await assert.rejects(stageStationTiles(dir),/already staged/);
  const repeat = await stage(t);
  assert.deepEqual(await stageStationTiles(repeat.dir),result);
  const changed = await stage(t,{payload:gzipSync(encodeBundle([...points].map(([k])=>[k,station(42)])))});
  assert.notEqual((await stageStationTiles(changed.dir)).generation,result.generation);
});

test('station staging never advertises a partial, misplaced or corrupt generation', async t => {
  for (const bad of [
    {meta:{...manifest,complete:false}}, {meta:{...manifest,tiles:4}},
    {listing:{...index,bundles:[['0/0']]}}, {listing:{...index,bundles:['0/..']}}, {payload:bundle.subarray(0,-3)},
    {payload:gzipSync(encodeBundle([['3/0/0',station(1)],['4/1/1',station(2)],['7/16/0',station(3)]]))},
    {payload:gzipSync(encodeBundle([['3/0/0',Buffer.from([26,0])]]))},
    {payload:gzipSync(encodeBundle([...points, ['3/0/0',station(4)]]))},
  ]) {
    const {dir,read} = await stage(t,bad);
    const before = await read('index.json');
    await assert.rejects(stageStationTiles(dir));
    assert.deepEqual(await read('index.json'),before);
  }
  const workflow = await readFile(new URL('../.github/workflows/site.yml',import.meta.url),'utf8');
  const command = workflow.indexOf('node scripts/stage-station-tiles.mjs styles/data/station-points');
  assert.ok(command > workflow.indexOf('Verified station snapshot') && command < workflow.indexOf('node scripts/ci-plan.mjs key'));
});

test('absent or invalid optional coverage retains the verified z3 bundles', async () => {
  for (const tilesV1 of [undefined, {...tiled.tilesV1,generation:'../../'}, {...tiled.tilesV1,coverage:'bad'},
    layout(['3/0/0']), layout(['3/0/0','4/1/1','7/127/127'])]) {
    const {tile,calls,warnings} = await reader({listing:{...index,tilesV1}});
    assert.deepEqual(Buffer.from(await tile('7/15/0')),points.get('7/15/0'));
    assert.deepEqual(calls,['3/0/0.bundle.gz']);
    assert.equal(warnings.length,tilesV1 ? 1 : 0);
  }
});

test('parallel station requests share one transfer and return independent buffers', async () => {
  const {tile,calls} = await reader();
  const key = '4/1/1';
  const [a,b] = await Promise.all([tile(key),tile(key)]);
  structuredClone(a,{transfer:[a]});
  assert.equal(a.byteLength,0);
  assert.deepEqual(Buffer.from(b),points.get(key));
  assert.deepEqual(Buffer.from(await tile(key)),points.get(key));
  await assert.rejects(tile('7/128/0'),/Invalid/);
  assert.deepEqual(calls,[pathFor(key)]);
});

test('HTTP gzip can wrap either raw station tile bytes or a gzip file', async () => {
  const key = '4/1/1', expected = points.get(key);
  for (const body of [expected, gzipSync(expected)]) {
    const {tile,calls} = await reader({load: () => new Response(body, {headers:{'content-encoding':'gzip'}})});
    assert.deepEqual(Buffer.from(await tile(key)), expected);
    assert.deepEqual(calls, [pathFor(key)]);
  }
});

test('an expired generation falls back to real bundle bytes and never invents absence', async () => {
  for (const status of [404,410]) {
    const {tile,calls} = await reader({load: path => path.endsWith('.bundle.gz')
      ? new Response(bundle) : new Response(null,{status})});
    const key = '7/15/0';
    assert.deepEqual(Buffer.from(await tile(key)),points.get(key));
    assert.deepEqual(calls,[pathFor(key),'3/0/0.bundle.gz']);
  }
  const empty = gzipSync(encodeBundle([]));
  const {tile} = await reader({load: path => path.endsWith('.bundle.gz')
    ? new Response(empty) : new Response(null,{status:404})});
  await assert.rejects(tile('4/1/1'),{status:404});
});

test('cancelled station transfers stop only when their last reader leaves', async () => {
  const transfers = [];
  const {tile} = await reader({load: (path,{signal,redirect}) => {
    assert.equal(redirect,'error');
    return new Promise(resolve => transfers.push({resolve,signal}));
  }});
  const a = new AbortController(), b = new AbortController(), key = '4/1/1';
  const first = assert.rejects(tile(key,a),{name:'AbortError'});
  const second = assert.rejects(tile(key,b),{name:'AbortError'});
  assert.equal(transfers.length,1);
  a.abort();
  await first;
  assert.equal(transfers[0].signal.aborted,false);
  b.abort();
  await second;
  assert.equal(transfers[0].signal.aborted,true);
  const now = tile(key);
  transfers[1].resolve(new Response(gzipSync(points.get(key))));
  assert.deepEqual(Buffer.from(await now),points.get(key));
  transfers[0].resolve(new Response(gzipSync(station(999))));
  await tick();
  assert.deepEqual(Buffer.from(await tile(key)),points.get(key));
  assert.equal(transfers.length,2);
});

test('a deadline includes the body and queue, and a later visit can retry', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const requests = [];
  const keys = Array.from({length:7},(_,i)=>'7/'+i+'/0');
  const {tile} = await reader({listing:{...index,tilesV1:layout(keys)},release:{...manifest,tiles:7},
    load:(path,{signal})=>{
      requests.push(signal);
      if (requests.length > 6) return new Response(gzipSync(station(1)));
      return new Response(new ReadableStream({start(c) { c.enqueue(Uint8Array.of(31,139)); }}));
    }});
  const all = keys.map(key => assert.rejects(tile(key),{name:'TimeoutError'}));
  await tick();
  assert.equal(requests.length,6);
  t.mock.timers.tick(20000);
  await Promise.all(all);
  assert.ok(requests.every(signal => signal.aborted));
  assert.equal(requests.length,6,'an expired queued reader starts no request');
  assert.deepEqual(Buffer.from(await tile(keys[0])),station(1));
});

test('HTTP errors and invalid station bytes neither poison the cache nor trigger a large fallback', async () => {
  for (const reply of [
    () => new Response(null,{status:502}), () => new Response(null,{status:204}),
    () => new Response(gzipSync(station(1)),{status:206}), () => new Response('not gzip'),
    () => new Response(gzipSync(station(1)).subarray(0,-4)), () => new Response(gzipSync('')),
    () => new Response(gzipSync('<html>proxy error</html>')),
    () => new Response('not a tile',{headers:{'content-encoding':'gzip'}}),
    () => new Response(gzipSync(encode.fromGeojsonVt({other:{features:[{type:1,geometry:[[1,1]],tags:{}}]}}))),
    () => new Response(gzipSync(station(1).subarray(0,-1))),
    () => new Response(gzipSync(Buffer.concat([station(1), Buffer.from([26,42])]))),
    () => new Response(gzipSync(station(1)),{headers:{'content-length':String(2*STATION_TILE_LIMIT)}}),
    () => new Response(gzipSync(Buffer.alloc(STATION_TILE_LIMIT+1)))
  ]) {
    let first = true;
    const {tile,calls} = await reader({load:() => {
      if (first) { first=false; return reply(); }
      return new Response(gzipSync(station(1)));
    }});
    const key='3/0/0';
    await assert.rejects(tile(key));
    assert.deepEqual(Buffer.from(await tile(key)),station(1));
    assert.deepEqual(calls,[pathFor(key),pathFor(key)]);
  }
});

test('an interrupted station preflight retains the original markers', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  for (const missing of ['manifest.json','index.json']) {
    const requests = [], warnings = [];
    const reading = prepareWorldStationOverlay({root,fetcher:async (url,{signal})=>{
      requests.push(signal);
      if (url.pathname.endsWith(missing)) return new Response(new ReadableStream({}));
      return Response.json(manifest);
    },logger:{warn:(...args)=>warnings.push(args)}});
    await tick();
    t.mock.timers.tick(20000);
    assert.equal(await reading,null);
    assert.equal(requests.length,missing==='manifest.json'?1:2);
    assert.ok(requests.at(-1).aborted);
    assert.equal(warnings.length,1);
  }
});

test('unknown-length and oversized station metadata cancel the body before activation', async () => {
  for (const headers of [{},{'content-length':'65537'}]) {
    let cancelled=false;
    const result = await prepareWorldStationOverlay({root,logger:{},fetcher:async ()=>
      new Response(new ReadableStream({
        start(c){ c.enqueue(new Uint8Array(65000)); c.enqueue(new Uint8Array(537)); },
        cancel(){ cancelled=true; }
      }),{headers})});
    assert.equal(result,null);
    assert.ok(cancelled);
  }
});
