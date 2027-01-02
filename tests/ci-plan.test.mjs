import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {GROUPS, LOCAL_ORM_CHECKS, VALIDATED_CONTEXT, plan, matrix, validatedPull, localReferences, dataDigest, resultKey} from '../scripts/ci-plan.mjs';
import {mkdtemp, mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, matchesGlob} from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = file => existsSync(root + file) ? readFileSync(root + file, 'utf8') : null;
const groupsFor = changed => plan(changed, read).groups.map(({group, checks}) => `${group}:${checks.length}`);
const everything = GROUPS.map(({group, checks}) => `${group}:${checks.length}`);

test('every browser check is in fixture-safe site/diagnostic CI or explicitly local-only', () => {
  const checks = readdirSync(root + 'scripts').filter(name => /^check-.*-browser\.mjs$/.test(name)).sort();
  const ci=GROUPS.flatMap(g=>g.checks),local=LOCAL_ORM_CHECKS;
  // This one-shot experiment needs fresh browser processes for both arms,
  // rather than the site's shared browser runner. It has a separate guarded
  // pull-request workflow; do not add it to recurring production-site checks.
  const diagnostic=['check-controls-painter-browser.mjs'];
  const anchorAcceptance=['check-station-anchor-reader-browser.mjs'];
  // This evidence replay compares a pinned historical reader with the candidate
  // and remains an explicit local one-shot check rather than recurring site CI.
  const localOneShot=['check-mainline-canvas-demand-browser.mjs'];
  const workflow=read('.github/workflows/controls-painter-diagnostic.yml');
  assert.match(workflow,/pull_request:/);
  assert.match(workflow,/node scripts\/check-controls-painter-browser\.mjs/);
  assert.match(workflow,/if: always\(\)/);
  // The station-anchor reader likewise needs the dedicated cross-engine
  // loopback matrix (not an extra Chromium-only site-check dispatch).
  const anchors=read('.github/workflows/station-anchor-fixtures.yml');
  assert.match(anchors,/pull_request:/);
  assert.match(anchors,/engine: \[chromium, firefox, webkit\]/);
  assert.match(anchors,/TEST_ENGINE: \$\{\{ matrix\.engine \}\}/);
  assert.match(anchors,/node scripts\/check-station-anchor-reader-browser\.mjs/);
  assert.match(anchors,/if-no-files-found: error/);
  assert.deepEqual([...ci,...local,...diagnostic,...anchorAcceptance,...localOneShot].sort(),checks);
  assert.equal(new Set([...ci,...local,...diagnostic,...anchorAcceptance,...localOneShot]).size,checks.length,'each browser test belongs to exactly one set');
  assert.ok(GROUPS.some(g=>g.checks.includes('check-orm-fixture-browser.mjs')));
});

test('Firefox verification remains selected with its engine dependency and a live deployment check', () => {
  const script = 'check-published-no-webgl-browser.mjs';
  assert.deepEqual(plan(['scripts/'+script], read).groups, [{group:'controls', checks:[script]}]);
  const workflow = read('.github/workflows/site.yml');
  assert.ok(workflow.includes("contains(matrix.checks, '" + script + "')"));
  assert.ok(workflow.includes('run: node scripts/' + script));
});

test('Firefox Canvas basemap fixture is wired to hosted CI and its engine', () => {
  const gate = 'check-flat-basemaps-firefox-browser.mjs';
  assert.deepEqual(plan(['scripts/' + gate], read).groups, [{group: 'controls', checks: [gate]}]);
  assert.ok(read('.github/workflows/site.yml').includes("contains(matrix.checks, '" + gate + "')"));
});

test('anything the site is built from runs every check', () => {
  for (const file of ['styles/app.mjs', 'styles/world.style.json', 'package-lock.json', '.github/workflows/site.yml', 'scripts/serve.mjs', 'scripts/browser.mjs', 'scripts/run-browser-checks.mjs', 'scripts/build-browser.mjs', 'scripts/rebuild-service-frequency.mjs', 'scripts/ci-plan.mjs'])
    assert.deepEqual(groupsFor([file]), everything, file);
  assert.deepEqual(groupsFor(null), everything, 'nothing to compare against');
});

test('preview IVS replay code and face data are not site build inputs', () => {
  for (const file of ['runtime.mjs','production.mjs','faces.json'])
    assert.deepEqual(groupsFor(['scripts/atlas-637-ivs/'+file]), [], file);
  assert.deepEqual(groupsFor(['scripts/check-ivs-preview-off-browser.mjs']), ['rail-fixture:1']);
});

test('tests, docs, other pipelines and style sources (checked through the committed style) run no browser checks', () => {
  for (const changed of [['tests/platform-length.test.mjs'], ['docs/data-maintenance.md', 'scripts/build-heritage.mjs', 'tests/heritage.test.mjs'], ['styles/fonts/README.md'], ['scripts/style/layers/stations.mjs'], ['.github/workflows/heritage.yml']])
    assert.deepEqual(groupsFor(changed), [], changed.join(', '));
});

test('a check, its helpers and its fixtures run only the checks that use them', () => {
  assert.deepEqual(groupsFor(['scripts/check-polar-browser.mjs']), ['context:1']);
  for(const file of ['scripts/heritage-data.mjs','scripts/build-extract-energy-network.mjs'])assert.deepEqual(groupsFor([file]),['infrastructure:2'],'the Power fixtures use the real energy tile and bundle builders');
  assert.deepEqual(groupsFor(['tests/fixtures/stations-before-density.json']), [],'local-only station density check is not dispatched in public CI');
  for(const check of LOCAL_ORM_CHECKS)assert.deepEqual(groupsFor([`scripts/${check}`]),[],check+' stays local-only');
  const helper = plan(['scripts/click-visible-control.mjs'], read).groups.flatMap(g => g.checks);
  assert.ok(helper.length && helper.every(check => read(`scripts/${check}`).includes('click-visible-control.mjs')), helper.join(', '));
  const frequency = GROUPS.find(g => g.group === 'frequency');
  for (const check of frequency.checks) {
    const checks = check === 'check-paris-service-geometry-browser.mjs'
      ? ['check-paris-service-geometry-browser.mjs', 'check-normandy-service-geometry-browser.mjs'] : [check];
    assert.deepEqual(plan([`scripts/${check}`], read).groups, [{...frequency, checks}], 'frequency fixture preparation is retained for each selected check and its dependent wrapper');
  }
  assert.deepEqual(groupsFor(['scripts/service-geometry-browser-fixture.mjs']), ['frequency:1']);
  for(const path of ['scripts/service-status-browser-fixture.mjs','tests/fixtures/service-status.json'])
    assert.deepEqual(groupsFor([path]),['controls:1'],'status helper and fixture stay in the guarded service-frequency entry point in controls');
  assert.deepEqual(groupsFor(['scripts/paris-service-geometry-fixture.mjs']), ['frequency:2']);
  for (const path of ['scripts/assemble-global-frequency.mjs', 'scripts/read-frequency-feed.mjs'])
    assert.deepEqual(groupsFor([path]), ['frequency:2'], `Paris production CLI dependency ${path} selects its browser gate`);
  assert.deepEqual(groupsFor(['scripts/service-geometry-test-framing.mjs']), ['frequency:2']);
  assert.deepEqual(groupsFor(['scripts/service-geometry-test-clock.mjs']), ['frequency:2']);
  assert.deepEqual(groupsFor(['scripts/normandy-service-geometry-fixture.mjs']), ['frequency:1']);
  for (const name of ['normandy-20261005.json.gz', 'normandy-20261005-12-2074-1408.pbf.gz', 'normandy-20261005-12-2074-1409.pbf.gz', 'normandy-metadata.json', 'normandy-probes.json'])
    assert.deepEqual(groupsFor([`tests/fixtures/service-geometry/${name}`]), ['frequency:1'], `Historical Normandy input ${name} selects its browser gate`);
  for (const name of ['paris-osm-01.ndjson', 'paris-osm-02.ndjson', 'paris-metadata.json', 'paris-adversary.json'])
    assert.deepEqual(groupsFor([`tests/fixtures/service-geometry/${name}`]), ['frequency:2'], `Paris fixture ${name} selects its deterministic browser gate`);
});

test('deployed fixture follows its delegated checker and archive dependency in safe CI',()=>{
  for(const file of ['scripts/check-orm-fixture-browser.mjs','scripts/rail-recovery-browser-fixture.mjs','scripts/pmtiles-browser-fixture.mjs'])
    assert.ok(plan([file],read).groups.find(g=>g.group==='rail-fixture')?.checks.includes('check-deployed-fixture-browser.mjs'),file);
});

test('local references cover imports, dynamic imports and files read through new URL, without query strings', () => {
  assert.deepEqual(localReferences(`import a from './a.mjs';import('../styles/b.mjs?v=1');readFile(new URL('../tests/fixtures/c.json',import.meta.url));fetch(\`\${x}/d\`)`, 'scripts/check-x-browser.mjs').sort(),
    ['scripts/a.mjs', 'styles/b.mjs', 'tests/fixtures/c.json']);
});

test('the matrix lists each job with its checks and preparation', () => {
  assert.deepEqual(matrix([{group: 'map', checks: ['check-map-browser.mjs']}, {group: 'frequency', checks: ['check-world-frequency-browser.mjs'], prepare: 'x'}]),
    {include: [{group: 'map', checks: 'check-map-browser.mjs', prepare: ''}, {group: 'frequency', checks: 'check-world-frequency-browser.mjs', prepare: 'x'}]});
});

test('a push reuses a pull request result only for the same code and data, from its newest status', async () => {
  const k1 = resultKey('t1', 'd'.repeat(64)), old = resultKey('t1', 'e'.repeat(64));
  const responses = {
    'commits/m1/pulls': [{number: 7, merged_at: '2026-10-05T00:00:00Z', head: {sha: 'h7'}}, {number: 8, merged_at: null, head: {sha: 'h8'}}],
    'commits/h7/statuses?per_page=100': [{context: VALIDATED_CONTEXT, state: 'success', description: k1}, {context: VALIDATED_CONTEXT, state: 'success', description: old}, {context: 'other', state: 'success', description: k1}],
    'commits/m2/pulls': [{number: 9, merged_at: '2026-10-05T00:00:00Z', head: {sha: 'h9'}}],
    'commits/h9/statuses?per_page=100': [{context: VALIDATED_CONTEXT, state: 'failure', description: k1}, {context: VALIDATED_CONTEXT, state: 'success', description: k1}],
  };
  const requests = [];
  const fetcher = async (url, {headers}) => { requests.push(headers.authorization); const path = url.replace('https://api.github.com/repos/o/r/', ''); return {ok: path in responses, status: path in responses ? 200 : 404, json: async () => responses[path]}; };
  assert.equal(await validatedPull({repo: 'o/r', sha: 'm1', key: k1, token: 'k', fetcher}), 7);
  assert.equal(await validatedPull({repo: 'o/r', sha: 'm1', key: old, token: 'k', fetcher}), null, 'only the newest status counts');
  assert.equal(await validatedPull({repo: 'o/r', sha: 'm1', key: resultKey('t1', 'f'.repeat(64)), token: 'k', fetcher}), null, 'the same code with other data runs the checks');
  assert.equal(await validatedPull({repo: 'o/r', sha: 'm1', key: resultKey('t2', 'd'.repeat(64)), token: 'k', fetcher}), null, 'other code runs the checks');
  assert.equal(await validatedPull({repo: 'o/r', sha: 'm2', key: k1, token: 'k', fetcher}), null, 'a newer failure wins');
  await assert.rejects(validatedPull({repo: 'o/r', sha: 'missing', key: k1, token: 'k', fetcher}), /404/);
  assert.ok(requests.every(value => value === 'Bearer k'));
  assert.ok(resultKey('a'.repeat(40), 'b'.repeat(64)).length <= 140, 'fits a status description');
});

test('the data digest follows every file name and byte of the assembled data', async () => {
  const make = async files => { const dir = await mkdtemp(join(tmpdir(), 'site-data-')); for (const [name, body] of Object.entries(files)) { await mkdir(join(dir, name, '..'), {recursive: true}); await writeFile(join(dir, name), body); } return dataDigest(dir); };
  const base = {'manifest.json': '{}', 'lifecycle/7/1/2.pbf.gz': 'tile', 'heritage/8/1/2.bundle.gz': 'bundle'};
  const digest = await make(base);
  assert.equal(await make(base), digest, 'the same data gives the same digest wherever it is assembled');
  assert.notEqual(await make({...base, 'heritage/8/1/2.bundle.gz': 'bundlf'}), digest, 'a changed byte');
  assert.notEqual(await make({...base, 'heritage/8/1/3.bundle.gz': 'bundle'}), digest, 'an added file');
  const {['manifest.json']: _, ...without} = base;
  assert.notEqual(await make({...without, 'manifest2.json': '{}'}), digest, 'a renamed file');
});

// Organization retains existing entrypoints, and closure follows their re-exports.
test('organized diagnostic and check helpers retain their exact browser CI selection', () => {
  for (const [oldPath, newPath] of [
    ['controls-cpu-profile.mjs', 'diagnostics/controls-cpu-profile.mjs'],
    ['controls-settlement-trace.mjs', 'diagnostics/controls-settlement-trace.mjs'],
    ['mainline-outage-check.mjs', 'checks/mainline-outage-check.mjs'],
  ]) {
    const expected = groupsFor(['scripts/' + oldPath]);
    assert.ok(expected.length, oldPath + ' is used by a browser check');
    assert.deepEqual(groupsFor(['scripts/' + newPath]), expected);
  }
});

test('organized browser primitives preserve every existing CI consumer', () => {
  for (const [name, group] of [['browser-map-ready.mjs', 'checks'], ['browser-response-cache.mjs', 'checks'], ['mainline-browser-deadlines.mjs', 'checks'], ['orm-vector-fixture.mjs', 'checks'], ['pmtiles-browser-fixture.mjs', 'checks'], ['rail-fixture-readiness.mjs', 'checks'], ['terrain-3d-browser-fixture.mjs', 'checks'], ['click-visible-control.mjs', 'checks'], ['wait-until.mjs', 'checks'], ['browser-timing.mjs', 'diagnostics']]) {
    const expected = groupsFor(['scripts/' + name]);
    assert.deepEqual(groupsFor(['scripts/' + group + '/' + name]), expected);
  }
});

test('organized painter helpers preserve existing CI consumers', () => {
 for (const name of ['controls-painter-probe.mjs','controls-painter-fixture.mjs','controls-painter-terrain-replay.mjs']) {
  assert.deepEqual(groupsFor(['scripts/diagnostics/'+name]), groupsFor(['scripts/'+name]));
 }
});

test('organized browser fixtures preserve existing CI consumers', () => {
 for (const name of ['atlas-app-browser-fixture.mjs', 'bathymetry-browser-fixture.mjs', 'browser-network-guard.mjs', 'browser-policy.mjs', 'browser-renderer-fixture.mjs', 'normandy-service-geometry-fixture.mjs', 'rail-recovery-browser-fixture.mjs', 'required-browser-libraries.mjs', 'service-geometry-browser-fixture.mjs', 'service-provenance-fixture.mjs', 'service-status-browser-fixture.mjs', 'station-density-comparison.mjs', 'wuhan-rail-browser.mjs']) {
  assert.deepEqual(groupsFor(['scripts/checks/'+name]), groupsFor(['scripts/'+name]));
 }
});

test('static diagnostic workflow filters retain coverage for relocated helpers', () => {
 const workflow=read('.github/workflows/mainline-tests.yml').split('permissions:')[0];
 const filters=[...workflow.matchAll(/paths: \[([^\n]+)\]/g)].map(match=>[...match[1].matchAll(/'([^']+)'/g)].map(value=>value[1]));
 assert.equal(filters.length,2,'PR and push filters are both checked');
 for(const patterns of filters)for(const folder of ['checks','diagnostics','extract','overpass'])
  for(const name of readdirSync(root+'scripts/'+folder)){
   const oldPath='scripts/'+name,newPath='scripts/'+folder+'/'+name;
   if(patterns.some(pattern=>matchesGlob(oldPath,pattern)))
    assert.ok(patterns.some(pattern=>matchesGlob(newPath,pattern)),newPath+' retains '+oldPath+' workflow coverage');
  }
});

test('native512 terrain acceptance remains independently selected alongside original256 checks',()=>{
 const checks=plan(['scripts/checks/terrain-3d-browser-fixture.mjs'],read).groups.flatMap(g=>g.checks);
 assert.ok(checks.includes('check-terrain-3d-browser.mjs'));
 assert.ok(checks.includes('check-terrain-native-browser.mjs'));
 assert.match(read('scripts/check-terrain-native-browser.mjs'),/--native512/);
});
