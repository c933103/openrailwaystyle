import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DATASETS, STALE_AFTER_DAYS, datasetDate, dataAges} from '../scripts/data-ages.mjs';
import {dataAgeRows, staleNotice} from '../styles/data-ages.mjs';

const now = new Date('2026-11-02T12:00:00Z');
const files = map => async path => { const key = Object.keys(map).find(k => path.endsWith(k)); if (key === undefined) throw Object.assign(new Error('missing'), {code: 'ENOENT'}); return map[key]; };

test('historic area coverage distinguishes completed requests from shape omissions', async () => {
  const heritage = async fields => (await dataAges('.', {now, read:files({
    'data/heritage/manifest.json':JSON.stringify({built:'2026-01-10T00:00:00Z', complete:true, ...fields}),
  })})).datasets.find(row=>row.id==='heritage');
  const current = await heritage({geometryCoverage:{waysWithoutArea:12,relationsWithoutArea:3,flaggedAreas:2}});
  assert.match(current.label,/15 objects without an area/);
  assert.match(current.label,/2 areas with boundary warnings/);
  assert.equal(current.stale,true);
  assert.equal((await heritage({})).label,'Historic areas');
  assert.equal((await heritage({unassignedInnerRings:1})).label,'Historic areas (1 unassigned inner ring)');
  const single = await heritage({unassignedInnerRings:3, geometryCoverage:{waysWithoutArea:1,relationsWithoutArea:0,flaggedAreas:1}});
  assert.equal(single.label,'Historic areas (1 object without an area, 1 area with boundary warnings)');
  assert.equal((await heritage({geometryCoverage:{waysWithoutArea:0,relationsWithoutArea:0,flaggedAreas:0}})).label,'Historic areas');
});

test('the OSM database time is preferred over build times', () => {
  assert.deepEqual(datasetDate({generated: '2026-11-02T04:11:14Z', osmBase: '2026-11-02T04:07:59Z'}), {date: '2026-11-02T04:07:59.000Z', field: 'osmBase'});
  assert.deepEqual(datasetDate({built: '2026-10-30T11:09:50.636Z'}), {date: '2026-10-30T11:09:50.636Z', field: 'built'});
  assert.deepEqual(datasetDate({generated: 'not a date', built: '2026-10-30T00:00:00Z'}), {date: '2026-10-30T00:00:00.000Z', field: 'built'});
  assert.deepEqual(datasetDate({complete: false}), {date: null, field: null});
});

test('a cycle that fetches regions over weeks is dated by its start, a multi-source build by its oldest source', () => {
  // station-points-data and mainline-data manifests, as published on 2026-11-02.
  assert.deepEqual(datasetDate({started: '2026-10-11T09:59:10.212Z', updated: '2026-11-02T16:13:13.924Z'}), {date: '2026-10-11T09:59:10.212Z', field: 'started'});
  assert.deepEqual(datasetDate({sourceDate: '2026-10-23', oldestSource: '2026-10-23T20:20:51.000Z', generated: '2026-10-25T15:15:44.954Z'}), {date: '2026-10-23T20:20:51.000Z', field: 'oldestSource'});
});

test('every dataset is listed; a missing manifest is listed without a date, never guessed', async () => {
  const ages = await dataAges('styles', {now, read: files({'data/manifest.json': '{"built":"2026-10-30T11:09:50Z"}'})});
  assert.deepEqual(ages.datasets.map(d => d.id), DATASETS.map(d => d.id));
  assert.equal(ages.datasets[0].date, '2026-10-30T11:09:50.000Z');
  assert.ok(ages.datasets.slice(1).every(d => d.date === null && d.stale === false));
});

test('data older than the threshold is marked stale, and still listed', async () => {
  const old = new Date(now - (STALE_AFTER_DAYS + 1) * 86400_000).toISOString(), recent = new Date(now - (STALE_AFTER_DAYS - 1) * 86400_000).toISOString();
  const ages = await dataAges('styles', {now, read: files({'data/manifest.json': JSON.stringify({built: old}), 'level-crossings/manifest.json': JSON.stringify({generated: recent})})});
  assert.equal(ages.datasets.find(d => d.id === 'lifecycle').stale, true);
  assert.equal(ages.datasets.find(d => d.id === 'level-crossings').stale, false);
  assert.equal(ages.staleAfterDays, STALE_AFTER_DAYS);
});

test('an unreadable manifest stops the build instead of hiding the dataset', async () => {
  await assert.rejects(dataAges('styles', {now, read: files({'data/manifest.json': '{broken'})}), /data\/manifest\.json/);
});

test('the page counts the age when it is viewed, so a site that is not rebuilt still shows its data as old', () => {
  const ages = {schema: 1, staleAfterDays: 90, datasets: [
    {label: 'Level crossings', date: '2026-11-01T18:01:42.186Z', stale: false},
    {label: 'Station points', date: null, stale: false},
  ]};
  assert.deepEqual(dataAgeRows(ages, new Date('2026-11-03T12:00:00Z')).map(r => [r.text, r.stale]), [['2026-11-01 (1 day ago)', false], ['not published yet', false]]);
  // The same file, viewed two years later: the build-time flag said "not stale".
  const later = dataAgeRows(ages, new Date('2028-11-03T12:00:00Z'));
  assert.deepEqual(later.map(r => r.stale), [true, false]);
  assert.match(later[0].text, /^2026-11-01 \(732 days ago\)$/);
  assert.match(staleNotice(later, 90), /^One dataset is more than 90 days old: Level crossings\. .*rather than none/);
  assert.equal(staleNotice(dataAgeRows(ages, new Date('2026-11-03T12:00:00Z')), 90), '');
  assert.equal(dataAgeRows({...ages, datasets: [{label: 'x', date: '2026-11-03T11:00:00Z'}]}, new Date('2026-11-03T12:00:00Z'))[0].text, '2026-11-03 (today)');
  assert.throws(() => dataAgeRows({schema: 2, datasets: []}), /Unknown data dates file/);
  assert.throws(() => dataAgeRows(null), /Unknown data dates file/);
});

test('exactly the threshold is not stale; one day more is', () => {
  const at = days => dataAgeRows({schema: 1, staleAfterDays: 90, datasets: [{label: 'x', date: '2026-01-01T00:00:00Z'}]}, new Date(Date.parse('2026-01-01T00:00:00Z') + days * 86400000))[0].stale;
  assert.equal(at(90), false);
  assert.equal(at(91), true);
});

test('site.yml records the data dates after all data is assembled, before the size check; Help and the service worker carry the module', () => {
  const workflow = readFileSync(new URL('../.github/workflows/site.yml', import.meta.url), 'utf8');
  const record = workflow.indexOf('run: node scripts/data-ages.mjs styles'), size = workflow.indexOf('run: node scripts/check-site-size.mjs styles');
  const lastData = Math.max(workflow.indexOf('name: Load worldwide railway signals and energy supplies'), workflow.indexOf('styles/data/station-points/manifest.json'));
  assert.ok(lastData > 0 && record > lastData && size > record);
  const html = readFileSync(new URL('../styles/index.html', import.meta.url), 'utf8');
  assert.match(html, /<a href="#help-data-dates">Data dates<\/a>/);
  assert.match(html, /<table id="data-ages"/);
  assert.match(readFileSync(new URL('../styles/sw.js', import.meta.url), 'utf8'), /'data-ages\.mjs'/);
  assert.match(readFileSync(new URL('../styles/app.mjs', import.meta.url), 'utf8'), /from '\.\/data-ages\.mjs\?v=/);
});

test('every dataset the site deploys with a manifest is listed', () => {
  const workflow = readFileSync(new URL('../.github/workflows/site.yml', import.meta.url), 'utf8');
  for (const {manifest} of DATASETS) {
    // data/<dataset>/…: traction-data is unpacked whole into data/traction.
    const dir = manifest.split('/').slice(0, 2).join('/');
    assert.ok(manifest === 'data/manifest.json' ? workflow.includes('cp lifecycle-data/manifest.json styles/data/') : workflow.includes(`styles/${dir}`), manifest);
  }
});

test('regional railway builds retain their oldest completed stage and disclose unfinished work', async () => {
  const generated = '2026-12-27T01:08:48Z', completed = '2026-11-02T08:39:59Z';
  const stages = [{completed: generated}, {completed}, {completed, inProgress: true}, {inProgress: true}];
  const read = files({
    'service-routes/manifest.json': JSON.stringify({generated, stages}),
    'branch-lines/manifest.json': JSON.stringify({generated, stages: stages.slice(0, 2).reverse()}),
  });
  const ages = await dataAges('styles', {now: new Date('2027-02-02'), read});
  for (const id of ['service-routes', 'branch-lines']) {
    const row = ages.datasets.find(d => d.id === id);
    assert.equal(row.date, '2026-11-02T08:39:59.000Z');
    assert.equal(row.field, 'stages.completed');
    assert.equal(row.stale, true);
    assert.match(row.label, /oldest stage completion/);
    if (id === 'service-routes') {
      assert.match(row.label, /1 stage without a completion date/);
      assert.match(row.label, /1 refresh in progress/);
    } else assert.doesNotMatch(row.label, /without|progress/);
  }
});

test('undated stages leave build time identifiable and extract source times take precedence', async () => {
  const generated = '2026-12-27T01:08:48Z', oldestSource = '2026-11-26T21:21:01Z';
  const stages = [{completed: null}, {completed: 'invalid'}];
  const read = files({'service-routes/manifest.json': JSON.stringify({generated, stages})});
  const row = (await dataAges('styles', {read})).datasets.find(d => d.id === 'service-routes');
  assert.equal(row.field, 'generated');
  assert.match(row.label, /build date.*2 stages without a completion date/);
  assert.equal(datasetDate({generated, oldestSource, stages: [{completed: generated}]}).field, 'oldestSource');
});

test('deferred crossing updates retain older observations and the exact regional watermark when available', async () => {
  const generated = '2026-11-22T17:05:43Z', changesSince = '2026-11-01T22:16:09Z';
  const crossing = async extra => (await dataAges('styles', {read: files({
    'level-crossings/manifest.json': JSON.stringify({generated, changesSince, ...extra}),
  })})).datasets.find(d => d.id === 'level-crossings');
  const deferredRegions = ['-45,-90,0,-45', '0,-180,45,-135'];
  const legacy = await crossing({deferredRegions});
  assert.match(legacy.label, /build date, 2 regional updates deferred/);
  assert.equal(legacy.field, 'generated');
  const current = await crossing({deferredRegions: deferredRegions.slice(0, 1), checkedThrough: '2026-11-05T20:15:00Z'});
  assert.equal(current.date, '2026-11-05T20:15:00.000Z');
  assert.match(current.label, /oldest update watermark, 1 regional update deferred/);
  assert.match(legacy.label, /tram-specific coverage unverified/);
  const totals = {road: 50, pedestrian: 30, deferredRegions: []};
  for (const tramCrossings of [{road: 15}, {road: -1, pedestrian: 0}, {road: 40, pedestrian: 31}]) {
    assert.match((await crossing({...totals, tramCrossings})).label, /tram-specific coverage unverified/);
  }
  const full = await crossing({...totals, tramCrossings: {road: 10, pedestrian: 0}});
  assert.equal(full.label, 'Level crossings');
  assert.equal(full.field, 'generated');
  const extract = await crossing({oldestSource: changesSince});
  assert.equal(extract.field, 'oldestSource');
  assert.equal(extract.label, 'Level crossings (tram-specific coverage unverified)');
  const refreshed = await crossing({...totals, oldestSource: changesSince, tramCrossings: {road: 1, pedestrian: 1}});
  assert.equal(refreshed.label, 'Level crossings');
  assert.equal(refreshed.field, 'oldestSource');
});

test('Help dates the axle lookup and independent Power layers from their own publications', async () => {
  const built = '2026-12-23T12:59:51Z', timestamp = '2026-11-26T21:21:01Z';
  const read = files({
    'axle-load.json': JSON.stringify({updated: timestamp}),
    'power/methods-manifest.json': JSON.stringify({built, coverage: [{timestamp: built}, {timestamp}]}),
    'power/electricity-signals-manifest.json': JSON.stringify({built, coverage: [{timestamp}, {timestamp: null}]}),
    'power/manifest.json': JSON.stringify({built, oldestSource: timestamp, coverage: [{timestamp: built}]}),
    'energy-network/manifest.json': JSON.stringify({complete: false}),
  });
  const rows = (await dataAges('styles', {read})).datasets;
  const row = id => rows.find(d => d.id === id);
  assert.equal(row('axle-load').field, 'updated');
  assert.equal(row('power-methods').date, '2026-11-26T21:21:01.000Z');
  assert.equal(row('power-methods').field, 'coverage.timestamp');
  assert.match(row('electricity-signals').label, /1 region without a source date/);
  assert.equal(row('power').field, 'oldestSource');
  assert.equal(row('energy-network').date, null);
});
