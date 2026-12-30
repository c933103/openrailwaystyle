import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {buildExtractLifecycle, checkPolar, isGaugeWay, isLifecycleWay, lifecycleFeatures, LIFECYCLE_TRACKS, MISSING_PARTS, POLAR_CAPS, polarFiles} from '../scripts/build-extract-lifecycle.mjs';
import {createHash} from 'node:crypto';
import {encodeLoadingGauges} from '../styles/loading-gauge-list.mjs';
import {loadingQuery} from '../scripts/loading-gauge-evidence.mjs';
import {fileURLToPath} from 'node:url';
import {lifecycleRegression, stateCounts, writeLifecycleSnapshot} from '../scripts/lifecycle-files.mjs';
import {STATES, toGeoJSON} from '../scripts/lifecycle.mjs';
import {toFeatures as operatingTracks} from '../scripts/branch-lines.mjs';
import {checkMarker} from '../scripts/data-source.mjs';

const report = (extra = {}) => ({schema: 1, index: '20261111T121854Z-42996345331', regions: 175, oldestTimestamp: '2026-11-03T21:24:23Z', newestTimestamp: '2026-11-11T10:58:20Z', missingNodeRefs: 0, missingRegions: [], ...extra});
const meta = {version: 2, timestamp: '2026-10-01T00:00:00Z'};
// A way as readElements gives it: with node ids, bounds and its edit metadata.
const way = (id, coords, tags) => {
  const geometry = coords.map(([lon, lat]) => ({lat, lon}));
  return {type: 'way', id, ...meta, nodes: coords.map((_, i) => id * 10 + i),
    bounds: {minlat: Math.min(...geometry.map(p => p.lat)), minlon: Math.min(...geometry.map(p => p.lon)), maxlat: Math.max(...geometry.map(p => p.lat)), maxlon: Math.max(...geometry.map(p => p.lon))},
    geometry, tags};
};
// The Korean regression line, more than a degree long.
const NAMBU = way(1, [[128.1, 35.1], [128.2, 36.3]], {railway: 'construction', construction: 'rail', name: '남부내륙선'});
const ELEMENTS = [
  NAMBU,
  way(2, [[2.3, 48.8], [2.31, 48.81]], {railway: 'abandoned', name: 'Petite Ceinture', 'name:en': 'Little Belt', maxspeed: '40'}),
  way(3, [[2.4, 48.9], [2.41, 48.91]], {'disused:railway': 'tram', bridge: 'yes'}),
  way(4, [[2.5, 48.7], [2.51, 48.71]], {'proposed:railway': 'subway', railway: 'proposed'}),
  way(5, [[2.6, 48.6], [2.61, 48.61]], {railway: 'rail', 'disused:railway': 'rail'}), // selected; active track, dropped by toGeoJSON
  way(6, [[2.7, 48.5], [2.71, 48.51]], {railway: 'construction', construction: 'highway'}), // selected; not a railway kind, dropped
  way(7, [[2.8, 48.4], [2.81, 48.41]], {'abandoned:railway': 'yard'}), // not a track value
  way(8, [[2.9, 48.3], [2.91, 48.31]], {railway: 'Abandoned'}), // case matters
  way(9, [[3.0, 48.2], [3.01, 48.21]], {railway: 'abandoned;rail'}), // not exactly a state
  way(10, [[3.1, 48.1], [3.11, 48.11]], {'historic:railway': 'rail'}), // explicit historical track type
  way(19, [[3.2, 48.0], [3.21, 48.01]], {'historic:railway': 'station'}), // other historic objects stay out
  // The loading-gauge list's ways.
  way(13, [[8.5, 47.3], [8.51, 47.31]], {railway: 'rail', loading_gauge: ' GC '}),
  way(14, [[8.6, 47.4], [8.61, 47.41]], {railway: 'subway', loading_gauge: 'DE:BOStrab', usage: 'main'}),
  way(15, [[8.7, 47.5], [8.71, 47.51]], {railway: 'tram', loading_gauge: 'G1'}), // loading evidence on tram tracks
  way(16, [[8.8, 47.6], [8.81, 47.61]], {railway: 'narrow_gauge', 'loading_gauge:note': 'x'}), // another key
  way(17, [[8.9, 47.7], [8.91, 47.71]], {railway: 'funicular', loading_gauge: '  '}), // blank: left out of the list, as the encoder leaves it
  way(18, [[9.0, 47.8], [9.01, 47.81]], {railway: 'light_rail', loading_gauge: ''}), // empty: [loading_gauge] matches it
  {type: 'node', id: 11, ...meta, lat: 1, lon: 1, tags: {railway: 'abandoned'}},
  {type: 'relation', id: 12, ...meta, members: [], tags: {railway: 'abandoned'}},
];
const SELECTED = [1, 2, 3, 4, 5, 6, 10];
const GAUGES = [13, 14, 15, 17, 18];
const pick = ({type, id, tags, geometry}) => ({type, id, tags, geometry});
// The answer to regionQuery over the world (`out tags geom`).
const OVERPASS = {elements: ELEMENTS.filter(e => SELECTED.includes(e.id)).map(pick)};

const fakeRead = (pool = ELEMENTS) => async (pbf, {keep, onElement, onWayTags}) => {
  for (const e of pool) if (e.type === 'way') onWayTags?.(e.id, e.version, e.tags);
  const kept = pool.filter(e => keep({type: e.type, id: e.id, tags: e.tags}));
  for (const e of kept) await onElement(structuredClone(e));
  return {read: pool.length, kept: kept.length, withoutGeometry: 0};
};

test('supplementary loading evidence survives independently of the profile on eligible ways only', async () => {
  const {encodeEvidence, loadingRows} = await import('../scripts/loading-gauge-evidence.mjs');
  const width = {'loading_gauge:maxwidth':'2500'};
  const pool = [
    {type:'way',id:21,tags:{railway:'subway', ...width,'loading_gauge:maxheight':'3500'}},
    {type:'way',id:22,tags:{railway:'rail',loading_gauge:' W6A, W7 ','loading_gauge:ref':'A\n"B",\tC'}},
    {type:'way',id:23,tags:{railway:'monorail','loading_gauge:combined_traffic:2':'80','loading_gauge:combined_traffic:3':'410'}},
    {type:'way',id:24,tags:{railway:'rail','loading_gauge:ref':'   '}},
    {type:'node',id:25,tags:{railway:'rail', ...width}},
    {type:'way',id:26,tags:{railway:'tram', ...width}},
    {type:'way',id:27,tags:{railway:'abandoned', ...width}},
    {type:'way',id:28,tags:{railway:'rail', 'loading_gauge:other':'1'}},
    {type:'relation',id:29,tags:{railway:'rail', ...width}},
  ];
  const {features,gauges,qualifiers,counts} = await lifecycleFeatures('x',{read:fakeRead(pool)});
  assert.deepEqual(features,[]);
  assert.deepEqual(pool.filter(isGaugeWay).map(e=>e.id),[21,22,23,24,26]);
  assert.deepEqual(gauges,[[22,'W6A, W7']]);
  assert.equal(counts.kept,6); // includes the former railway, without geometry
  assert.deepEqual(qualifiers.map(([id,tags])=>[id,JSON.parse(tags)]),[
    [21,{...width,'loading_gauge:maxheight':'3500'}],
    [22,{'loading_gauge:ref':'A\n"B",\tC'}],
    [23,{'loading_gauge:combined_traffic:2':'80','loading_gauge:combined_traffic:3':'410'}],
    [26,width],
  ]);
  const csv = loadingRows('21,,,2500,3500,,,,way,\n22," W6A, W7 ","A\n""B"",\tC",,,,,,way,\n' +
    '23,,,,,,80,410,way,\n24,,   ,,,,,,way,\n26,,,2500,,,,,way,\n0,,,,,,,,count,5\n');
  assert.deepEqual(encodeEvidence(gauges,qualifiers),encodeEvidence(csv.gauges,csv.qualifiers));
  const {qualifiers: extra,...primary} = encodeEvidence(gauges,qualifiers);
  assert.ok(extra);
  assert.deepEqual(primary,encodeLoadingGauges(gauges));
});

test('the selection is regionQuery\'s: railway states and alternative alignment observations, ways only', async () => {
  assert.deepEqual(LIFECYCLE_TRACKS, ['rail', 'narrow_gauge', 'light_rail', 'subway', 'tram', 'monorail', 'funicular', 'miniature', 'preserved']);
  const source = await readFile(new URL('../scripts/build-snapshot.mjs', import.meta.url), 'utf8');
  assert.match(source, /function regionQuery\(box, includeFlags = true, tracks = TRACKS\.join\('\|'\)\)/,
    'the full Overpass query uses the same track inventory as the extract');
  assert.deepEqual(ELEMENTS.filter(isLifecycleWay).map(e => e.id), SELECTED);
  for (const state of STATES) {
    assert.ok(isLifecycleWay({type: 'way', tags: {railway: state}}), state);
    for (const track of LIFECYCLE_TRACKS) assert.ok(isLifecycleWay({type: 'way', tags: {[`${state}:railway`]: track}}), `${state}:railway=${track}`);
  }
});

test('positive lifecycle flags move identified tracks out of operating overlays and into the matching state', async () => {
  const coords = [[2,48],[2.01,48.01]];
  for (const railway of LIFECYCLE_TRACKS) for (const state of STATES) {
    const input = way(123, coords, {railway, usage:'branch', [state]:'yes', name:'West'});
    assert.equal(isLifecycleWay(input), true, railway + ' ' + state);
    const {features} = await lifecycleFeatures('x',{read:fakeRead([input])});
    assert.deepEqual(features,toGeoJSON({elements:[input]}).features);
    assert.equal(features.length,1);
    assert.equal(features[0].properties.state,state);
    assert.equal(features[0].properties.feature,railway);
    assert.deepEqual(features[0].geometry.coordinates,coords);
    assert.equal(operatingTracks({elements:[input]}).length,0);
  }
  const input = way(585984947, coords, {railway:'subway',demolished:'yes',end_date:'1942-10-05'});
  assert.equal(toGeoJSON({elements:[input]}).features[0].properties.state,'demolished');
  const supported = way(2, coords, {railway:'subway',construction:'yes','construction:railway':'subway'});
  assert.equal(toGeoJSON({elements:[supported]}).features[0].properties.feature,'subway');
});

test('historical prefixes, negative flags and ambiguous positives cannot establish a new state', () => {
  for(const other of [
    {'disused:railway':'rail'}, {disused:'no'}, {construction:'rail'}, {abandoned:'Yes'},
    {disused:'yes',abandoned:'yes'}, {disused:'yes',highway:'track'},
    {abandoned:'yes','abandoned:railway':'narrow_gauge'},
  ]) {
    const input = way(4, [[2,48],[2.01,48.01]], {railway:'rail',usage:'branch',...other});
    assert.deepEqual(toGeoJSON({elements:[input]}).features,[],JSON.stringify(other));
    const flagged = STATES.some(state => other[state] === 'yes');
    assert.equal(operatingTracks({elements:[input]}).length,flagged ? 0 : 1);
  }
  for(const railway of ['platform','station','level_crossing']) {
    assert.equal(isLifecycleWay({type:'way',tags:{railway,disused:'yes'}}),false);
  }
});

test('lifecycle extract counts unresolved track flags separately from missing geometry', async () => {
  const coords = [[2,48],[2.01,48.01]];
  const {features,counts} = await lifecycleFeatures('x',{read:fakeRead([
    way(1,coords,{railway:'rail',disused:'yes'}),
    way(2,coords,{railway:'rail',disused:'yes',abandoned:'yes'}),
    way(3,coords,{railway:'rail','disused:railway':'rail'}),
  ])});
  assert.deepEqual(features.map(f=>f.id),[1]);
  assert.deepEqual(counts,{read:3,kept:3,waysWithoutGeometry:0,flaggedTracks:2,ambiguousFlags:1});
});

test('the same features as from the Overpass answer', async () => {
  const {features, counts} = await lifecycleFeatures('assembled.osm.pbf', {read: fakeRead()});
  assert.deepEqual(features, toGeoJSON(OVERPASS).features);
  assert.deepEqual(features.map(f => f.id), [1, 2, 3, 4, 10]);
  assert.equal(features.at(-1).properties.lifecycle_source, 'historic:railway=rail');
  assert.deepEqual(counts, {read: ELEMENTS.length, kept: SELECTED.length + GAUGES.length, waysWithoutGeometry: 0});
  // Way ids in order whatever order the ways are read in.
  const shuffled = await lifecycleFeatures('x', {read: fakeRead([...ELEMENTS].reverse())});
  assert.deepEqual(shuffled.features, features);
});

test('the snapshot in the Overpass layout, with source.json naming what is not made yet', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'extract-lifecycle-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const out = join(dir, 'lifecycle');
  const manifest = await buildExtractLifecycle('x', report(), out, {read: fakeRead(), now: () => new Date('2026-11-17T00:00:00Z')});
  const data = toGeoJSON(OVERPASS);
  assert.deepEqual(JSON.parse(gunzipSync(await readFile(join(out, 'snapshot', 'lifecycle.geojson.gz')))), data);
  const written = JSON.parse(await readFile(join(out, 'snapshot', 'manifest.json'), 'utf8'));
  const {tiles, ...rest} = manifest;
  assert.deepEqual(written, rest);
  assert.deepEqual(written.controlTags, {schema:1, parts:64, ways:12, withControlKeys:0});
  assert.deepEqual(written.ownerTags, {schema:1, parts:64, ways:12, withOwner:0, relations:0, memberships:0});
  const owners = join(out, 'snapshot', 'owner-tags');
  assert.equal((await readdir(owners)).length, 64);
  const controls = join(out, 'snapshot', 'control-tags');
  assert.equal((await readdir(controls)).length, 64);
  for (const [id,stage] of [[1,'construction'],[3,'disused'],[5,'present'],[10,'former'],[15,'present']]) {
    const part = JSON.parse(gunzipSync(await readFile(join(controls, id + '.json.gz'))));
    const section = stage === 'former' ? part.former : part;
    assert.deepEqual(section.ways, [id,2,0]);
    assert.deepEqual(section.dictionary, [[['stage',stage]]]);
    assert.equal(part.index, written.extract.index);
    const owner = JSON.parse(gunzipSync(await readFile(join(owners, id + '.json.gz'))));
    assert.equal(owner.kind, 'owner-tags');
    const ownerSection = stage === 'former' ? owner.former : owner;
    assert.deepEqual(ownerSection.ways, section.ways);
    assert.deepEqual(ownerSection.dictionary[0][0], ['stage',stage]);
    if (stage === 'former') {
      assert.deepEqual([part.count,owner.count],[0,0]);
      assert.deepEqual([part.dictionary,owner.dictionary],[[],[]]);
    }
    assert.deepEqual(owner.relations, []);
    assert.equal(owner.index, written.extract.index);
  }
  assert.deepEqual(Object.keys(written).slice(0, 5), ['coverage', 'built', 'source', 'licence', 'parts'], 'the Overpass manifest\'s fields first');
  assert.equal(written.coverage, 'world', 'what the site\'s data check reads');
  assert.deepEqual(written.parts, [{bbox: [-90, -180, 90, 180], timestamp: '2026-11-03T21:24:23Z', features: 5}]);
  assert.deepEqual([written.features, written.states, written.regression], [5, stateCounts(data.features), lifecycleRegression(data.features)]);
  assert.deepEqual([written.oldestSource, written.complete], ['2026-11-03T21:24:23Z', true]);
  const lines = (await readFile(join(out, 'snapshot', 'tiles.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(lines.length, tiles);
  assert.ok(lines.every(([z]) => z >= 5 && z <= 10));
  assert.ok(lines.some(([z, x, y]) => z === 7 && x === 109 && y === 50), 'the Korean tile the site\'s data check asks for');
  const marker = await readFile(join(out, 'source.json'), 'utf8');
  assert.deepEqual(JSON.parse(marker), {schema: 1, dataset: 'lifecycle', source: 'extract', complete: false, missing: ['polar'], osmTimestamp: '2026-11-03T21:24:23Z'});
  assert.deepEqual(MISSING_PARTS, ['polar']);
  assert.equal(written.loadingGauges, 5, 'every selected way, as the Overpass CSV has a row for each');
  assert.match(checkMarker(marker, 'lifecycle'), /not complete/, 'the site keeps rail-data');
});

// The polar caps (build-polar.mjs: ETOPO and Overpass features beyond 85°,
// none in the extract filter) are taken unchanged from rail-data, and only
// when every file their indexes need is there.
const COMMIT = 'a'.repeat(40);
const SATELLITE = Buffer.from('satellite jpeg bytes');
const capIndex = (cap, {satellite = true} = {}) => ({cap, radius: 550,
  units: Object.fromEntries(['metric', 'imperial'].map(units => [units, [{from: 0, n: 1, tiles: cap === 'south' ? ['0-0'] : []}, {from: 9, n: 2, tiles: ['0-0', '1-1']}, {from: 11, n: 4, tiles: ['2-3']}]])),
  relief: {size: 741}, depth: {format: 'rg8-metres-water-mask-v1'}, carto: {from: 10, n: 4, tiles: ['1-1', '2-2']},
  ...(satellite ? {satellite: {format: 'gibs-blue-marble-polar-v1', sha256: createHash('sha256').update(SATELLITE).digest('hex')}} : {})});
// A complete pair in build-polar.mjs's layout: 28 files the indexes need,
// plus SATELLITE-SOURCES.md, which nothing needs.
async function polarDir(dir, {satellite = true} = {}) {
  const polar = join(dir, 'rail-polar');
  await mkdir(polar, {recursive: true});
  await writeFile(join(polar, 'SATELLITE-SOURCES.md'), 'sources');
  for (const cap of ['north', 'south']) {
    const index = capIndex(cap, {satellite});
    await writeFile(join(polar, `${cap}-index.json`), JSON.stringify(index));
    for (const name of polarFiles(cap, index).slice(1)) await writeFile(join(polar, name), name.endsWith('-satellite.jpg') ? SATELLITE : `${name} bytes`);
  }
  return polar;
}
test('with the polar caps from rail-data the build is complete, and they are copied unchanged with their commit', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'extract-lifecycle-polar-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const polar = await polarDir(dir), out = join(dir, 'lifecycle');
  const manifest = await buildExtractLifecycle('x', report(), out, {read: fakeRead(), now: () => new Date('2026-11-23T08:00:00Z'), polar: {dir: polar, commit: COMMIT}});
  assert.deepEqual(manifest.polar, {from: 'rail-data', commit: COMMIT, files: 28, copied: '2026-11-23T08:00:00.000Z'});
  const copied = (await readdir(join(out, 'snapshot', 'polar'))).sort();
  assert.deepEqual(copied, (await readdir(polar)).sort(), 'every file, the unneeded one too');
  assert.equal(await readFile(join(out, 'snapshot', 'polar', 'north-carto-2-2.json'), 'utf8'), 'north-carto-2-2.json bytes');
  assert.deepEqual(JSON.parse(await readFile(join(out, 'snapshot', 'manifest.json'), 'utf8')).polar, manifest.polar);
  const marker = await readFile(join(out, 'source.json'), 'utf8');
  assert.deepEqual(JSON.parse(marker), {schema: 1, dataset: 'lifecycle', source: 'extract', complete: true, osmTimestamp: '2026-11-03T21:24:23Z'});
  assert.equal(checkMarker(marker, 'lifecycle'), null, 'the site may take it once DATA_SOURCES selects it');
  // An assembly that does not cover the world stays not complete, caps or not.
  const partial = join(dir, 'partial');
  await buildExtractLifecycle('x', report({missingRegions: ['gap/0_0_45_45']}), partial, {read: fakeRead(), polar: {dir: polar, commit: COMMIT}});
  assert.equal(JSON.parse(await readFile(join(partial, 'source.json'), 'utf8')).complete, false);
});
test('the files the polar indexes need: each contour band\'s and Carto tile, relief, features, and depth and satellite only when indexed', () => {
  const north = polarFiles('north', capIndex('north'));
  assert.deepEqual(north.slice(0, 3), ['north-index.json', 'north-relief.png', 'north-features.json']);
  assert.ok(north.includes('north-metric-1-1-1.json') && north.includes('north-imperial-2-2-3.json'), 'named by the band\'s position, as build-polar writes them');
  assert.ok(!north.some(name => name.startsWith('north-metric-0-')), 'an empty band needs no tile');
  assert.ok(polarFiles('south', capIndex('south')).includes('south-metric-0-0-0.json'));
  assert.ok(north.includes('north-carto-1-1.json') && north.includes('north-depth.png') && north.includes('north-satellite.jpg'));
  assert.ok(!polarFiles('north', capIndex('north', {satellite: false})).includes('north-satellite.jpg'), 'satellite imagery is optional in build-polar');
  assert.throws(() => polarFiles('north', capIndex('south')), /names cap "south"/);
  assert.throws(() => polarFiles('north', {...capIndex('north'), carto: undefined}), /no Carto tiles/);
  assert.throws(() => polarFiles('north', {...capIndex('north'), units: {metric: []}}), /no metric contour bands/);
});
test('polar caps missing one indexed tile, with an empty file, a wrong satellite image or no commit are refused, and no complete marker is written', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'extract-lifecycle-polar-bad-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  assert.deepEqual(POLAR_CAPS, ['north', 'south']);
  const broken = async (name, change) => {
    const polar = await polarDir(join(dir, name));
    await change(polar);
    const out = join(dir, `${name}-out`);
    await assert.rejects(buildExtractLifecycle('x', report(), out, {read: () => assert.fail('nothing read'), polar: {dir: polar, commit: COMMIT}}));
    await assert.rejects(readFile(join(out, 'source.json')), {code: 'ENOENT'}, 'no marker at all, let alone a complete one');
    return polar;
  };
  const tile = await broken('tile', polar => rm(join(polar, 'south-imperial-2-2-3.json')));
  await assert.rejects(checkPolar(tile, COMMIT), /lack south-imperial-2-2-3\.json, which the south index needs/);
  const carto = await broken('carto', polar => rm(join(polar, 'north-carto-1-1.json')));
  await assert.rejects(checkPolar(carto, COMMIT), /lack north-carto-1-1\.json/);
  const empty = await broken('empty', polar => writeFile(join(polar, 'north-relief.png'), ''));
  await assert.rejects(checkPolar(empty, COMMIT), /north-relief\.png is empty/);
  const index = await broken('index', polar => rm(join(polar, 'south-index.json')));
  await assert.rejects(checkPolar(index, COMMIT), /lack a readable south-index\.json/);
  const image = await broken('image', polar => writeFile(join(polar, 'north-satellite.jpg'), 'other bytes'));
  await assert.rejects(checkPolar(image, COMMIT), /north-satellite\.jpg does not match/);
  const good = await polarDir(join(dir, 'good'));
  await assert.rejects(checkPolar(good, 'main'), /need their rail-data commit/);
  await assert.rejects(checkPolar(good, undefined), /need their rail-data commit/);
  assert.equal(await checkPolar(good, COMMIT), 28);
  assert.equal(await checkPolar(await polarDir(join(dir, 'no-satellite'), {satellite: false}), COMMIT), 26, 'without satellite imagery in the indexes, none is needed');
});
test('the workflow step takes rail-data\'s polar caps with their commit, and nothing when the branch or the caps are absent', async t => {
  const workflow = await readFile(new URL('../.github/workflows/osm-assemble.yml', import.meta.url), 'utf8');
  const command = workflow.split('      - name: Take the polar caps from rail-data\n        run: |\n')[1].split('\n      - ')[0]
    .split('\n').map(line => line.replace(/^          /, '')).join('\n');
  const git = (cwd, ...args) => { const r = spawnSync('git', args, {cwd, encoding: 'utf8'}); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const setup = async files => {
    const dir = await mkdtemp(join(tmpdir(), 'extract-lifecycle-take-'));
    t.after(() => rm(dir, {recursive: true, force: true}));
    const origin = join(dir, 'origin');
    await mkdir(origin);
    git(origin, 'init', '-q', '-b', 'main');
    git(origin, 'config', 'user.email', 'fixture@example.invalid'); git(origin, 'config', 'user.name', 'fixture');
    await writeFile(join(origin, 'README'), 'main');
    git(origin, 'add', '.'); git(origin, 'commit', '-q', '-m', 'main');
    let commit;
    if (files) {
      git(origin, 'checkout', '-q', '--orphan', 'rail-data');
      git(origin, 'rm', '-q', '-rf', '.');
      for (const [name, text] of Object.entries(files)) { await mkdir(join(origin, name, '..'), {recursive: true}); await writeFile(join(origin, name), text); }
      git(origin, 'add', '.'); git(origin, 'commit', '-q', '-m', 'rail-data');
      commit = git(origin, 'rev-parse', 'HEAD');
      git(origin, 'checkout', '-q', 'main');
    }
    const work = join(dir, 'work');
    git(dir, 'clone', '-q', origin, work);
    const env = join(dir, 'github-env');
    await writeFile(env, '');
    const result = spawnSync('bash', ['-e', '-c', command.replaceAll('/tmp/', `${dir}/tmp/`)], {cwd: work, encoding: 'utf8', env: {...process.env, GITHUB_ENV: env}});
    return {dir, commit, result, env: await readFile(env, 'utf8')};
  };
  const taken = await setup({'polar/north-index.json': '{}', 'polar/south-index.json': '{}', 'manifest.json': '{}'});
  assert.equal(taken.result.status, 0, taken.result.stderr);
  assert.equal(taken.env, `POLAR_COMMIT=${taken.commit}\n`);
  assert.deepEqual((await readdir(join(taken.dir, 'tmp', 'rail-polar', 'polar'))).sort(), ['north-index.json', 'south-index.json']);
  const noCaps = await setup({'manifest.json': '{}'});
  assert.equal(noCaps.result.status, 0, noCaps.result.stderr);
  assert.equal(noCaps.env, '', 'no caps: the build stays not complete');
  const noBranch = await setup();
  assert.equal(noBranch.result.status, 0, noBranch.result.stderr);
  assert.equal(noBranch.env, '');
});
test('the loading-gauge list: the Overpass build\'s selection and the same file it writes from the same ways', async t => {
  assert.deepEqual(ELEMENTS.filter(isGaugeWay).map(e => e.id), GAUGES);
  // Check the generated union against an independent list, including the
  // original six-mode profile selector and a count for the entire union.
  const keys = ['loading_gauge', 'loading_gauge:ref', 'loading_gauge:maxwidth', 'loading_gauge:maxheight',
    'loading_gauge:combined_traffic', 'loading_gauge:combined_traffic:2', 'loading_gauge:combined_traffic:3'];
  const rail = 'way[railway~"^(rail|narrow_gauge|light_rail|subway|monorail|funicular|tram|miniature|preserved)$"]' +
    '[proposed!="yes"][construction!="yes"][disused!="yes"][abandoned!="yes"][razed!="yes"][demolished!="yes"][removed!="yes"]';
  const fields = keys.map(key => '"' + key + '"');
  assert.equal(loadingQuery, '[out:csv(::id,' + fields.join(',') + ',::type,::count;false;",")][timeout:240];(' +
    fields.map(column => rail + '[' + column + '];').join('') + ');out;out count;');
  const {gauges} = await lifecycleFeatures('x', {read: fakeRead()});
  assert.deepEqual(gauges, [[13, 'GC'], [14, 'DE:BOStrab'], [15, 'G1'], [17, ''], [18, '']]);
  // The real Overpass build, on its CSV answer for the same ways (::id, loading_gauge).
  const root = await mkdtemp(join(tmpdir(), 'gauge-overpass-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const csv = ELEMENTS.filter(isGaugeWay).map(e => `${e.id}\t${e.tags.loading_gauge}`).join('\n') + '\n';
  await writeFile(join(root, 'fake.mjs'), `globalThis.setTimeout=(f)=>{f();return 0;};globalThis.fetch=async()=>new Response(${JSON.stringify(csv)});`);
  const run = spawnSync(process.execPath, ['--import', './fake.mjs', fileURLToPath(new URL('../scripts/build-loading-gauge-list.mjs', import.meta.url))], {cwd: root, encoding: 'utf8'});
  assert.equal(run.status, 0, run.stderr);
  const overpass = await readFile(join(root, 'snapshot', 'loading-gauge.json'), 'utf8');
  const dir = await mkdtemp(join(tmpdir(), 'extract-lifecycle-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await buildExtractLifecycle('x', report(), join(dir, 'l'), {read: fakeRead()});
  assert.equal(await readFile(join(dir, 'l', 'snapshot', 'loading-gauge.json'), 'utf8'), overpass);
  assert.equal(overpass, JSON.stringify(encodeLoadingGauges([[13, 'GC'], [14, 'DE:BOStrab'], [15, 'G1']])));
});

test('the regression line is required; a bad report is refused; a rebuild leaves nothing stale', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'extract-lifecycle-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await assert.rejects(buildExtractLifecycle('x', report(), join(dir, 'a'), {read: fakeRead(ELEMENTS.slice(1))}), /남부내륙선 missing/);
  const short = {...NAMBU, geometry: [{lat: 35.1, lon: 128.1}, {lat: 35.2, lon: 128.2}]};
  await assert.rejects(buildExtractLifecycle('x', report(), join(dir, 'a'), {read: fakeRead([short, ...ELEMENTS.slice(1)])}), /extent appears incomplete/);
  await assert.rejects(readdir(join(dir, 'a')), /ENOENT/, 'nothing written');
  await assert.rejects(buildExtractLifecycle('x', {...report(), schema: 2}, join(dir, 'b'), {read: () => assert.fail('nothing read')}), /Not an assembly report/);
  await assert.rejects(buildExtractLifecycle('x', report({missingNodeRefs: 3}), join(dir, 'b'), {read: () => assert.fail('nothing read')}), /missing 3 way nodes/);
  const partial = await buildExtractLifecycle('x', report({olderFilter: ['gap/0_0_45_45']}), join(dir, 'c'), {read: fakeRead()});
  assert.equal(partial.complete, false);
  await writeFile(join(dir, 'c', 'snapshot', 'stale.pmtiles'), 'old');
  await buildExtractLifecycle('x', report(), join(dir, 'c'), {read: fakeRead()});
  assert.deepEqual((await readdir(join(dir, 'c', 'snapshot'))).sort(), ['control-tags', 'lifecycle.geojson.gz', 'loading-gauge.json', 'manifest.json', 'owner-tags', 'speed-tags', 'stage-gauges', 'tiles.jsonl']);
});

test('the Overpass build writes through the same writer', async t => {
  const source = await readFile(new URL('../scripts/build-snapshot.mjs', import.meta.url), 'utf8');
  assert.match(source, /import \{lifecycleRegression, stateCounts, writeLifecycleSnapshot\} from '\.\/lifecycle-files\.mjs';/);
  assert.match(source, /await writeLifecycleSnapshot\('snapshot',data,manifest\)/);
  assert.doesNotMatch(source, /geojsonvt\(/, 'no second tiling of its own');
  const dir = await mkdtemp(join(tmpdir(), 'lifecycle-files-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const data = toGeoJSON(OVERPASS);
  const count = await writeLifecycleSnapshot(join(dir, 's'), data, {a: 1});
  assert.equal(await readFile(join(dir, 's', 'manifest.json'), 'utf8'), '{\n  "a": 1\n}\n');
  assert.equal((await readFile(join(dir, 's', 'tiles.jsonl'), 'utf8')).trim().split('\n').length, count);
});

test('the assembly workflow builds and packs it after the axle-load lookup, and publishes it only to its own branch, only on main', async () => {
  const workflow = await readFile(new URL('../.github/workflows/osm-assemble.yml', import.meta.url), 'utf8');
  const build = workflow.indexOf('scripts/build-extract-lifecycle.mjs assembled.osm.pbf assembled.osm.pbf.json lifecycle-extract');
  assert.ok(build > workflow.indexOf('- name: Publish axle-load-extract-data'));
  assert.ok(workflow.indexOf('(cd lifecycle-extract && python ../scripts/pack-snapshot.py)') > build);
  assert.match(workflow, /- name: Publish lifecycle-extract-data\n\s+if: github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /split -b 80M -d -a 3 "\$GITHUB_WORKSPACE\/lifecycle-extract\/snapshot\/lifecycle\.pmtiles" lifecycle\.pmtiles\.part-/);
  assert.match(workflow, /git add manifest\.json loading-gauge\.json source\.json lifecycle\.pmtiles\.part-\* lifecycle\.geojson\.gz\.part-\*/);
  assert.match(workflow, /cp -r .*lifecycle-extract\/snapshot\/owner-tags" owner-tags\s+git add owner-tags/);
  assert.match(workflow, /cp -r .*lifecycle-extract\/snapshot\/control-tags" control-tags\s+git add control-tags/);
  const pages = await readFile(new URL('../.github/workflows/site.yml', import.meta.url), 'utf8');
  assert.match(pages, /if \[ -d lifecycle-data\/owner-tags \]; then cp -r lifecycle-data\/owner-tags styles\/data\//);
  assert.match(pages, /if \[ -d lifecycle-data\/control-tags \]; then cp -r lifecycle-data\/control-tags styles\/data\//);
  assert.match(workflow, /git push --force origin HEAD:lifecycle-extract-data/);
  assert.doesNotMatch(workflow, /HEAD:(refs\/heads\/)?rail-data\b/, 'the Overpass branch is never written');
  // The polar caps: read from rail-data before the build, with their commit,
  // and published with the rest when found.
  const take = workflow.indexOf('- name: Take the polar caps from rail-data');
  assert.ok(take > 0 && take < build, 'taken before the build');
  assert.ok(workflow.includes('lifecycle-extract ${POLAR_COMMIT:+/tmp/rail-polar/polar "$POLAR_COMMIT"}'));
  assert.match(workflow, /git archive FETCH_HEAD polar \| tar -x -C \/tmp\/rail-polar\n\s+echo "POLAR_COMMIT=\$\(git rev-parse FETCH_HEAD\)" >> "\$GITHUB_ENV"/);
  assert.match(workflow, /cp -r "\$GITHUB_WORKSPACE\/lifecycle-extract\/snapshot\/polar" polar\n\s+git add polar/);
});

const osmium = spawnSync('osmium', ['--version'], {encoding: 'utf8'});
test('with osmium, from a real extract file: the same features', {skip: osmium.status !== 0 && 'osmium is not installed'}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'extract-lifecycle-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const x = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const tags = t => Object.entries(t || {}).map(([k, v]) => `<tag k="${x(k)}" v="${x(v)}"/>`).join('');
  const at = `version="${meta.version}" timestamp="${meta.timestamp}"`;
  const ways = ELEMENTS.filter(e => e.type === 'way');
  await writeFile(join(dir, 'in.osm'), '<?xml version="1.0" encoding="UTF-8"?><osm version="0.6">'
    + ways.flatMap(w => w.nodes.map((id, i) => `<node id="${id}" ${at} lat="${w.geometry[i].lat}" lon="${w.geometry[i].lon}"/>`)).join('')
    + `<node id="11" ${at} lat="1" lon="1">${tags({railway: 'abandoned'})}</node>`
    + ways.map(w => `<way id="${w.id}" ${at}>${w.nodes.map(n => `<nd ref="${n}"/>`).join('')}${tags(w.tags)}</way>`).join('')
    + `<relation id="12" ${at}>${tags({railway: 'abandoned'})}</relation></osm>`);
  assert.equal(spawnSync('osmium', ['sort', join(dir, 'in.osm'), '-o', join(dir, 'in.osm.pbf')]).status, 0);
  const real = await lifecycleFeatures(join(dir, 'in.osm.pbf')), fake = await lifecycleFeatures('x', {read: fakeRead()});
  assert.deepEqual(real.features, toGeoJSON(OVERPASS).features);
  assert.deepEqual(real.gauges, fake.gauges);
});

test('stage-qualified track observations keep their type across modes and reject ambiguous and reopened ways', async () => {
  let id=10;
  const check=async (tags,expected)=>{
    const input=way(++id,[[2,48],[2.01,48.01]],tags);
    const {features}=await lifecycleFeatures('x',{read:fakeRead([input])});
    assert.deepEqual(features,toGeoJSON({elements:[input]}).features);
    assert.deepEqual(features.map(f=>[f.properties.state,f.properties.feature]),expected,JSON.stringify(tags));
  };
  for(const mode of ['miniature','preserved'])for(const state of STATES){
    const expected=[[state,mode]];
    await check({railway:state,[state]:mode},expected);
    await check({[state+':railway']:mode},expected);
    await check({railway:mode,[state]:'yes'},expected);
    await check({railway:mode,[state+':railway']:'rail'},[]);
    await check({railway:mode,[state]:'yes',highway:'service'},[]);
    await check({railway:mode,[state]:'yes',[state+':railway']:'rail'},[]);
    await check({railway:mode,[state]:'yes',[state==='proposed'?'abandoned':'proposed']:'yes'},[]);
  }
  await check({railway:'construction',construction:'monument'},[]);
  await check({railway:'preserved'},[]);
  await check({railway:'miniature'},[]);
});
