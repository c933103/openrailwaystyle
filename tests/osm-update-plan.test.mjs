import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {parseConfig, parseFile, settings, SOURCES_FILE} from '../scripts/data-source.mjs';
import {OSM_UPDATES, OSM_UPDATE_PATHS, dueUpdates, lastDueTime, builderChanged, latestRun} from '../scripts/osm-update-plan.mjs';

const workflows = new URL('../.github/workflows/', import.meta.url);
const ids = runs => runs.map(r => r.id);
const at = iso => new Date(iso);
const ran = started => ({started, sha: 'a'.repeat(40)});
// 2026-11-02 is a Monday; 2026-11-01 a Sunday.

test('weekly and monthly due times are the latest boundary at or before now', () => {
  const lifecycle = OSM_UPDATES.find(e => e.id === 'lifecycle').due, heritage = OSM_UPDATES.find(e => e.id === 'heritage').due;
  assert.equal(lastDueTime(lifecycle, at('2026-11-02T03:23:00Z')).toISOString(), '2026-11-02T03:00:00.000Z');
  assert.equal(lastDueTime(lifecycle, at('2026-11-02T02:59:00Z')).toISOString(), '2026-10-30T03:00:00.000Z', 'before Monday 03:00 the Friday boundary applies');
  assert.equal(lastDueTime(lifecycle, at('2026-11-05T12:00:00Z')).toISOString(), '2026-11-02T03:00:00.000Z');
  assert.equal(lastDueTime(heritage, at('2026-11-03T21:23:00Z')).toISOString(), '2026-11-03T21:00:00.000Z');
  assert.equal(lastDueTime(heritage, at('2026-11-03T15:23:00Z')).toISOString(), '2026-10-03T21:00:00.000Z');
  assert.equal(lastDueTime(heritage, at('2026-01-02T00:00:00Z')).toISOString(), '2025-12-03T21:00:00.000Z', 'crosses the year');
  assert.equal(lastDueTime({every: true}, at('2026-11-02T03:23:00Z')), null);
});

test('a dataset runs once per due time, and a late or skipped run is caught up', () => {
  const recent = Object.fromEntries(OSM_UPDATES.map(e => [e.id, ran('2026-11-02T03:30:00Z')]));
  // Monday 09:23: weekly and monthly work already done since their boundary.
  assert.deepEqual(ids(dueUpdates(at('2026-11-02T09:23:00Z'), recent)), ['station-points', 'railway-ways', 'branch-lines', 'service-routes', 'traction']);
  // Monday 03:23 with Friday's lifecycle run done: lifecycle is due again.
  assert.deepEqual(ids(dueUpdates(at('2026-11-02T03:23:00Z'), {...recent, lifecycle: ran('2026-10-30T03:40:00Z')})).slice(0, 1), ['lifecycle']);
  // Sunday's run was skipped: Monday's first run still does the Sunday work.
  const missed = {...recent, crossings: ran('2026-10-25T04:00:00Z'), 'street-running': ran('2026-10-25T04:30:00Z')};
  assert.deepEqual(ids(dueUpdates(at('2026-11-02T09:23:00Z'), missed)), ['crossings', 'street-running', 'station-points', 'railway-ways', 'branch-lines', 'service-routes', 'traction']);
  // Never run: due.
  assert.ok(ids(dueUpdates(at('2026-11-02T09:23:00Z'), {})).includes('heritage'));
  // A changed builder runs its dataset outside its due time, in run order.
  assert.deepEqual(ids(dueUpdates(at('2026-11-02T09:23:00Z'), recent, {rebuilt: ['heritage', 'conveying']})),
    ['conveying', 'heritage', 'station-points', 'railway-ways', 'branch-lines', 'service-routes', 'traction']);
});

test('changes to speed resolution schedule both consumers of the shared parser', () => {
  for (const id of ['branch-lines', 'lifecycle']) {
    assert.ok(OSM_UPDATES.find(entry => entry.id === id).paths.includes('scripts/lifecycle.mjs'), id);
  }
});

test('a builder counts as changed only when its own files differ since the last successful run', () => {
  const old = '1'.repeat(40), head = '2'.repeat(40), calls = [];
  const git = (missing, files) => (...args) => {
    calls.push(args.join(' '));
    if (args[0] === 'cat-file' && missing) throw new Error('missing');
    if (args[0] === 'fetch' && missing === 'unreachable') throw new Error('fetch failed');
    return args[0] === 'diff' ? files : '';
  };
  assert.equal(builderChanged(head, head, ['a.mjs'], git(false, 'a.mjs\n')), false, 'same commit: nothing to compare');
  assert.equal(builderChanged(old, head, ['a.mjs'], git(false, '')), false);
  assert.equal(builderChanged(old, head, ['a.mjs'], git(false, 'a.mjs\n')), true);
  assert.ok(calls.at(-1).endsWith('-- a.mjs'), 'the diff is limited to the builder files');
  calls.length = 0;
  assert.equal(builderChanged(old, head, ['a.mjs'], git(true, 'a.mjs\n')), true);
  assert.deepEqual(calls.slice(0, 2), [`cat-file -e ${old}^{commit}`, `fetch --depth=1 origin ${old}`], 'a commit missing from the shallow checkout is fetched alone');
  assert.throws(() => builderChanged(old, head, ['a.mjs'], git('unreachable', '')), /fetch failed/, 'an unreachable commit fails the plan instead of guessing');
  assert.throws(() => builderChanged('bad', head, ['a.mjs'], git(false, '')), /Invalid commit/);
});

test('manual runs choose one dataset or all, in run order; lifecycle runs take changes, with no forced refresh', () => {
  const now = at('2026-11-04T12:00:00Z');
  assert.deepEqual(dueUpdates(now, {}, {only: 'lifecycle'}), [{id: 'lifecycle', workflow: 'snapshot.yml', inputs: ''}]);
  assert.deepEqual(ids(dueUpdates(now, {}, {only: 'all'})), OSM_UPDATES.filter(e => !e.pilot).map(e => e.id));
  assert.throws(() => dueUpdates(now, {}, {only: 'nonexistent'}), /Unknown dataset/);
  assert.throws(() => dueUpdates(new Date('x'), {}), /Invalid time/);
});

test('crossings extract selection skips automatic Overpass work but preserves fallback and other datasets', async () => {
  const now = at('2026-11-29T03:23:00Z');
  const file = {...parseFile(await readFile(SOURCES_FILE, 'utf8')), traction: 'overpass', 'station-points': 'overpass', 'service-routes': 'overpass'};
  const sources = settings({...file, crossings: 'extract'});
  const rebuilt = ['crossings'];
  const normal = ids(dueUpdates(now, {}, {rebuilt}));
  assert.ok(normal.includes('crossings'));
  assert.ok(normal.includes('lifecycle'), 'this change does not stop any other dataset');
  assert.deepEqual(ids(dueUpdates(now, {}, {rebuilt, sources})), normal.filter(id => id !== 'crossings'));
  assert.deepEqual(ids(dueUpdates(now, {}, {sources, only: 'crossings'})), ['crossings']);
  assert.deepEqual(ids(dueUpdates(now, {}, {sources, only: 'all'})), OSM_UPDATES.filter(e => !e.pilot).map(e => e.id));
  assert.deepEqual(ids(dueUpdates(now, {}, {rebuilt, sources: settings({...file, crossings: 'overpass'})})), normal);
  assert.deepEqual(ids(dueUpdates(now, {}, {rebuilt, sources: settings({...file, crossings: 'extract'},
    parseConfig('{"crossings":"overpass"}'))})), normal);
});

test('traction on extract skips automatic Overpass dispatch but keeps both manual paths and override', async () => {
  const now = at('2026-11-29T03:23:00Z');
  const file = {...parseFile(await readFile(SOURCES_FILE, 'utf8')), crossings: 'overpass', 'station-points': 'overpass', 'service-routes': 'overpass'};
  const rebuilt = ['traction'];
  const normal = ids(dueUpdates(now, {}, {rebuilt}));
  const extractSources = settings({...file, traction: 'extract'});
  assert.ok(normal.includes('traction'));
  assert.deepEqual(ids(dueUpdates(now, {}, {rebuilt, sources: extractSources})), normal.filter(id => id !== 'traction'));
  assert.deepEqual(ids(dueUpdates(now, {}, {sources: extractSources, only: 'traction'})), ['traction']);
  assert.deepEqual(ids(dueUpdates(now, {}, {sources: extractSources, only: 'all'})), OSM_UPDATES.filter(e => !e.pilot).map(e => e.id));
  assert.deepEqual(ids(dueUpdates(now, {}, {rebuilt,
    sources: settings({...file, traction: 'extract'}, parseConfig('{"traction":"overpass"}'))})), normal);
});

test('regional Service keeps matching maintenance without scheduling fallback acquisition', async () => {
  const now = at('2026-11-29T03:23:00Z');
  const file = parseFile(await readFile(SOURCES_FILE, 'utf8'));
  const regional = settings({...file, 'service-routes':'extract'});
  const fallback = settings({...file, 'service-routes':'extract'}, parseConfig('{"service-routes":"overpass"}'));
  const forced = settings({...file, 'service-routes':'overpass'}, parseConfig('{"service-routes":"extract"}'));
  for (const rebuilt of [[], ['service-routes'], ['branch-lines','service-routes']]) {
    const original = dueUpdates(now, {}, {sources:fallback, rebuilt});
    assert.ok(original.some(x => x.workflow === 'service-routes.yml'));
    for (const sources of [regional, forced]) {
      assert.deepEqual(dueUpdates(now, {}, {sources, rebuilt}), original.filter(x => x.id !== 'service-routes'));
    }
  }
  const {serviceMaintenanceOnly} = await import('../scripts/osm-update-plan.mjs');
  assert.equal(serviceMaintenanceOnly('due', regional), true);
  assert.equal(serviceMaintenanceOnly('due', forced), true);
  assert.equal(serviceMaintenanceOnly('due', fallback), false);
  for (const only of ['service-routes','all','branch-lines']) {
    assert.equal(serviceMaintenanceOnly(only, regional), false);
    assert.deepEqual(dueUpdates(now, {}, {only, sources:regional}), dueUpdates(now, {}, {only, sources:fallback}));
  }
  assert.deepEqual(dueUpdates(now, {}, {only:'service-routes', sources:regional}),
    [{id:'service-routes', workflow:'service-routes.yml', inputs:''}]);
  const scheduler = await readFile(new URL('osm-updates.yml', workflows), 'utf8');
  const job = scheduler.split('\n  service-maintenance:\n')[1]?.split('\n  update:\n')[0];
  assert.ok(scheduler.includes('service_maintenance: ${{ steps.plan.outputs.service_maintenance }}'));
  assert.match(job, /needs: plan/);
  assert.match(job, /github\.ref == 'refs\/heads\/main' && needs\.plan\.outputs\.service_maintenance == 'true'/);
  assert.match(job, /contents: read\n\s+actions: write/);
  assert.match(job, /persist-credentials: false/);
  assert.match(job, /run: node scripts\/maintain-data-workflows\.mjs/);
  assert.doesNotMatch(job, /overpass-meter|build-service-routes|gh workflow run|contents: write/);
});

test('the scheduler CLI sends only the effective Service source to the workflow matrix', async t => {
  const {mkdtemp,rm} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {fileURLToPath} = await import('node:url');
  const {execFileSync} = await import('node:child_process');
  const root = await mkdtemp(join(tmpdir(), 'service plan '));
  t.after(() => rm(root, {recursive:true, force:true}));
  const fixture = `globalThis.fetch = async url => {
    const path = new URL(url).pathname;
    if (!path.startsWith('/repos/test/fixture/actions/workflows/') || !path.endsWith('/runs'))
      throw Error('Unexpected workflow lookup');
    console.log('lookup ' + path.split('/').at(-2));
    return Response.json({workflow_runs:[]});
  }`;
  const cli = fileURLToPath(new URL('../scripts/osm-update-plan.mjs', import.meta.url));
  for (const [source, dataset, acquire, maintenance] of [
    ['extract', '', false, true], ['extract', 'due', false, true],
    ['overpass', 'due', true, false], ['extract', 'all', true, false],
    ['extract', 'service-routes', true, false], ['extract', 'branch-lines', false, false],
  ]) {
    const output = join(root, source + '-' + dataset);
    const log = execFileSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(fixture), cli], {
      encoding:'utf8', env:{GITHUB_REPOSITORY:'test/fixture', GH_TOKEN:'fixture', GITHUB_SHA:'a'.repeat(40),
        GITHUB_OUTPUT:output, DATA_SOURCES:JSON.stringify({'service-routes':source}), DATASET:dataset},
    });
    const values = (await readFile(output, 'utf8')).trim().split('\n');
    const runs = JSON.parse(values.find(x => x.startsWith('runs=')).slice(5));
    assert.equal(runs.some(x => x.workflow === 'service-routes.yml'), acquire);
    assert.ok(values.includes('service_maintenance=' + maintenance));
    if (maintenance) assert.doesNotMatch(log, /lookup service-routes\.yml/);
  }
});

test('station points on extract skip scheduled and builder-triggered Overpass work, but remain a manual fallback', async () => {
  const now = at('2026-11-29T03:23:00Z');
  const file = parseFile(await readFile(SOURCES_FILE, 'utf8'));
  const chosen = settings({...file, 'station-points': 'extract'});
  const override = settings({...file, 'station-points': 'extract'}, parseConfig('{"station-points":"overpass"}'));
  for (const rebuilt of [[], ['station-points']]) {
    const baseline = ids(dueUpdates(now, {}, {rebuilt, sources: override}));
    assert.ok(baseline.includes('station-points'));
    assert.ok(baseline.includes('lifecycle'), 'extract configuration does not disable the polar fallback schedule');
    assert.deepEqual(ids(dueUpdates(now, {}, {rebuilt, sources: chosen})), baseline.filter(id => id !== 'station-points'));
  }
  assert.deepEqual(dueUpdates(now, {}, {only: 'station-points', sources: chosen}),
    [{id: 'station-points', workflow: 'station-points.yml', inputs: ''}]);
  assert.deepEqual(ids(dueUpdates(now, {}, {only: 'all', sources: chosen})), OSM_UPDATES.filter(e => !e.pilot).map(e => e.id));
});

test('independent polar acquisition is a pilot with its own workflow, not an automatic duplicate', async () => {
  const now = at('2026-11-29T03:23:00Z');
  assert.deepEqual(dueUpdates(now, {}, {only:'polar'}),
    [{id:'polar', workflow:'polar-caps.yml', inputs:''}]);
  assert.ok(!ids(dueUpdates(now, {}, {rebuilt:['polar']})).includes('polar'));
  assert.ok(!ids(dueUpdates(now, {}, {only:'all'})).includes('polar'));
  const scheduler = await readFile(new URL('osm-updates.yml', workflows), 'utf8');
  const polar = await readFile(new URL('polar-caps.yml', workflows), 'utf8');
  const snapshot = await readFile(new URL('snapshot.yml', workflows), 'utf8');
  const pages = await readFile(new URL('site.yml', workflows), 'utf8');
  assert.match(scheduler, /fields\+=\(-f "scheduler_run=\$GITHUB_RUN_ID"\)/);
  assert.match(polar, /scheduler_run:\n[\s\S]+?required: true/);
  for (const workflow of [polar,snapshot]) {
    assert.match(workflow, /group: lifecycle-snapshot\n\s+cancel-in-progress: false/);
    assert.match(workflow, /path: \.polar-raw\/polar-\*/);
    assert.match(workflow, /restore-keys: polar-raw-v1-/);
  }
  assert.match(snapshot, /- name: Stage newer lifecycle polar responses for both builders/);
  assert.match(snapshot, /if: steps\.share_polar\.outputs\.changed == 'true'/);
  assert.match(polar, /node scripts\/seed-polar-imagery\.mjs/);
  assert.match(polar, /set -euo pipefail\n\s+node --import .*build-polar\.mjs 2>&1 \| tee/);
  assert.doesNotMatch(polar, /git push[^\n]*(?:--force|\+refs)/);
  assert.ok(polar.indexOf('test "$actual" = "$commit"') < polar.indexOf('gh workflow run site.yml'));
  assert.match(polar, /if: steps\.publish\.outputs\.changed == 'true'/);
  assert.match(pages, /\.source == "polar-data" and \.commit == \$commit/);
});

test('a staged collector release holds only its marked Pages push and retains both deployment checks', async () => {
  const pages = await readFile(new URL('site.yml', workflows), 'utf8');
  const guard = pages.split('\n  deploy:\n    if: ')[1].split('\n')[0];
  const publication = pages.split('\n  publish-site-tables:\n    if: ')[1].split('\n')[0];
  assert.equal(publication, "always() && github.ref == 'refs/heads/main' && github.event_name != 'pull_request' && needs.validate.result == 'success' && needs.browser-checks.result == 'success' && !(github.event_name == 'push' && contains(github.event.head_commit.message, '[hold-pages]'))");
  assert.equal(guard, publication + " && needs.publish-site-tables.result == 'success'");
  assert.equal(pages.split('[hold-pages]').length, 3);
});

test('the scheduler is the only schedule for these Overpass workflows, and starts each one by dispatch', async () => {
  const scheduler = await readFile(new URL('osm-updates.yml', workflows), 'utf8');
  assert.match(scheduler, /cron: '23 3-23\/6 \* \* \*'/);
  assert.match(scheduler, /group: osm-updates\n\s+cancel-in-progress: false/);
  assert.ok(scheduler.includes('DATA_SOURCES: ${{ vars.DATA_SOURCES }}'), 'honour the same source override as Pages');
  assert.match(scheduler, /max-parallel: 1\n\s+fail-fast: false/, 'one at a time; a failure does not stop the rest');
  // The slot is released only when GitHub reports the dataset run completed;
  // a failed status request is retried, never read as the end of the run.
  assert.doesNotMatch(scheduler, /gh run watch/);
  assert.match(scheduler, /state=\$\(gh run view "\$run" --json status,conclusion [^\n]*\) \|\| state=''/);
  assert.match(scheduler, /case "\$state" in completed\\ \*\) break;; esac/);
  assert.match(scheduler, /gh run cancel "\$run"/, 'near the time limit the run is cancelled, and still waited for');
  assert.match(scheduler, /\[ "\$conclusion" = success \]/);
  const options = /options: \[([^\]]+)\]/.exec(scheduler)[1].split(',').map(s => s.trim());
  assert.deepEqual(options, ['due', 'all', ...OSM_UPDATES.map(e => e.id)]);
  const push = /  push:\n    branches: \[main\]\n    paths:\n((?:      - .+\n)+)/.exec(scheduler)[1].trim().split('\n').map(line => line.replace(/^\s*- /, ''));
  assert.deepEqual(push, OSM_UPDATE_PATHS, 'a builder change on main starts the scheduler');
  for (const path of ['styles/map-model.mjs', '.github/workflows/aerialways.yml'])
    assert.ok(!OSM_UPDATE_PATHS.includes(path), `${path} changes too often, or only its own timing, to re-download a dataset`);
  const files = new Set(await readdir(workflows));
  for (const {workflow} of OSM_UPDATES) {
    assert.ok(files.has(workflow), workflow);
    const source = await readFile(new URL(workflow, workflows), 'utf8');
    const triggers = source.split(/^permissions:/m)[0];
    // The region extracts keep their monthly Geofabrik schedule; a scheduled
    // run must not reach the gaps job, the only part that asks Overpass.
    if (workflow === 'osm-extract.yml') {
      const gaps = source.slice(source.indexOf('\n  gaps:\n'), source.indexOf('\n  publish:\n'));
      assert.match(gaps, /\n    if: inputs\.region_ids == '' && github\.event_name != 'schedule'\n/, 'no scheduled Overpass work outside the scheduler');
    } else assert.doesNotMatch(triggers, /^\s+schedule:/m, `${workflow} must not keep its own schedule`);
    assert.doesNotMatch(triggers, /^\s+push:/m, `${workflow} must not start itself on a push, in parallel with the scheduler`);
    assert.match(triggers, /^  workflow_dispatch:/m, `${workflow} must accept the scheduler's dispatch`);
  }
  const snapshot = await readFile(new URL('snapshot.yml', workflows), 'utf8');
  assert.match(snapshot, /- name: Choose regions to refresh\n        if: inputs\.refresh == true\n/, 'regions are re-downloaded only on request: each run takes their changes');
});

test('last-run lookup takes the latest successful run of any trigger, and fails on API errors', async t => {
  const {latestRun} = await import('../scripts/osm-update-plan.mjs');
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let seen;
  globalThis.fetch = async (url, options) => {
    seen = {url: String(url), options};
    return {ok: true, json: async () => ({workflow_runs: [
      {event: 'push', run_started_at: '2026-11-02T10:00:00Z', head_sha: 'b'.repeat(40)},
      {event: 'workflow_dispatch', run_started_at: '2026-11-02T03:30:00Z', head_sha: 'c'.repeat(40)}]})};
  };
  assert.deepEqual(await latestRun('o/r', 'token', 'heritage.yml'), {started: '2026-11-02T10:00:00Z', sha: 'b'.repeat(40)}, 'a rebuild after a builder change refreshed the data too');
  assert.match(seen.url, /\/repos\/o\/r\/actions\/workflows\/heritage\.yml\/runs\?branch=main&status=success/);
  assert.equal(seen.options.redirect, 'error');
  globalThis.fetch = async () => ({ok: true, json: async () => ({workflow_runs: []})});
  assert.equal(await latestRun('o/r', 'token', 'heritage.yml'), undefined, 'never succeeded: due');
  globalThis.fetch = async () => ({ok: false, status: 502});
  await assert.rejects(latestRun('o/r', 'token', 'heritage.yml'), /HTTP 502/, 'an API failure fails the plan rather than skipping or running everything');
  globalThis.fetch = async () => ({ok: true, json: async () => ({})});
  await assert.rejects(latestRun('o/r', 'token', 'heritage.yml'), /invalid run list/);
});

test('traction fallback republishes and redeploys only when its data changed', async () => {
  const workflow = await readFile(new URL('traction-facilities.yml', workflows), 'utf8');
  const publish = workflow.split('- name: Publish validated static facility data')[1].split('- name: Redeploy')[0];
  assert.match(publish, /id: publish/);
  assert.match(publish, /diff -rq -x '\*manifest\.json' \/tmp\/traction-previous\/power power && diff -rq -x '\*manifest\.json' \/tmp\/traction-previous\/signals signals/,
    'only build times in the manifests may differ for an unchanged result');
  assert.match(publish, /echo "changed=false" >> "\$GITHUB_OUTPUT"\n\s+exit 0/);
  assert.ok(publish.indexOf('changed=false') < publish.indexOf('git push --force'), 'an unchanged result is not pushed');
  assert.match(workflow, /- name: Redeploy the site with the new facilities\n\s+if: github\.ref == 'refs\/heads\/main' && steps\.publish\.outputs\.changed == 'true'/);
});


test('shared provider calendar changes rebuild exactly its current dataset consumers', () => {
  for (const path of ['scripts/retry-after.mjs','styles/retry-after.mjs'])
  assert.deepEqual(OSM_UPDATES.filter(entry => entry.paths.includes(path)).map(entry => entry.id),
    ['lifecycle', 'crossings', 'street-running', 'conveying', 'aerialways', 'heritage', 'railway-ways', 'branch-lines', 'service-routes', 'traction', 'gap-tiles']);
  assert.deepEqual(OSM_UPDATES.filter(entry => entry.paths.includes('scripts/crossing-request.mjs')).map(entry => entry.id), ['crossings']);
  assert.deepEqual(OSM_UPDATES.filter(entry => entry.paths.includes('scripts/polar-fetch.mjs')).map(entry => entry.id), ['lifecycle']);
});

test('catalogue reader changes reach the service maintenance check alone', () => {
  assert.deepEqual(OSM_UPDATES.filter(entry => entry.paths.includes('scripts/frequency_catalogue.py'))
    .map(entry => entry.id), ['service-routes']);
});

test('a change to a shared snapshot writer rebuilds the datasets it writes', () => {
  const users = path => OSM_UPDATES.filter(entry => entry.paths.includes(path)).map(entry => entry.id);
  assert.deepEqual(users('scripts/conveying-files.mjs'), ['conveying', 'aerialways']);
  assert.deepEqual(users('scripts/street-running-files.mjs'), ['street-running']);
  assert.deepEqual(users('scripts/heritage-files.mjs'), ['heritage']);
});

test('axle-load push trigger includes its shared calendar parser without changing its schedule', async () => {
  const workflow = await readFile(new URL('axle-load.yml', workflows), 'utf8');
  const push = workflow.split('  push:')[1].split('  workflow_dispatch:')[0];
  assert.match(push, /- scripts\/retry-after\.mjs/);
  assert.match(push, /- styles\/retry-after\.mjs/);
  assert.match(workflow, /cron: '17 2 \* \* 0'/);
  assert.match(workflow, /cancel-in-progress: false/);
});

test('organized Overpass libraries trigger the same datasets as their compatibility entrypoints', () => {
  for (const name of ['overpass-adiff.mjs', 'overpass-errors.mjs', 'staged-provider-pause.mjs', 'staged-overpass.mjs']) {
    const consumers = path => OSM_UPDATES.filter(entry => entry.paths.includes(path)).map(entry => entry.id);
    const existing = consumers('scripts/' + name);
    assert.ok(existing.length, name + ' has maintenance consumers');
    assert.deepEqual(consumers('scripts/overpass/' + name), existing);
  }
});

test('gap tiles are refreshed weekly through the scheduler, counting only runs that fetched them', async () => {
  const entry = OSM_UPDATES.find(e => e.id === 'gap-tiles');
  assert.equal(entry.workflow, 'osm-extract.yml');
  assert.equal(OSM_UPDATES.at(-1), entry, 'after every dataset in the run order');
  assert.deepEqual(dueUpdates(at('2026-11-04T12:00:00Z'), {}, {only: 'gap-tiles'}), [{id: 'gap-tiles', workflow: 'osm-extract.yml', inputs: 'gaps_only=true'}]);
  // Wednesday 03:00 UTC (2026-11-04 is a Wednesday).
  assert.equal(lastDueTime(entry.due, at('2026-11-04T03:23:00Z')).toISOString(), '2026-11-04T03:00:00.000Z');
  assert.ok(ids(dueUpdates(at('2026-11-04T03:23:00Z'), {'gap-tiles': ran('2026-10-28T03:40:00Z')})).includes('gap-tiles'));
  assert.ok(!ids(dueUpdates(at('2026-11-04T09:23:00Z'), {'gap-tiles': ran('2026-11-04T03:40:00Z')})).includes('gap-tiles'));
  // A region-only run or the monthly scheduled run (regions only) does not
  // count; a full or gaps-only run started by hand or by the scheduler does.
  const run = (event, title, started) => ({event, display_title: title, run_started_at: started, head_sha: 'b'.repeat(40)});
  const list = [
    run('workflow_dispatch', 'Geofabrik region extracts: regions us/indiana', '2026-11-29T09:16:21Z'),
    run('schedule', 'Geofabrik region extracts', '2026-11-15T04:41:00Z'),
    run('workflow_dispatch', 'Geofabrik region extracts', '2026-11-11T12:00:00Z'),
  ];
  const fetcher = async url => {
    assert.match(String(url), /\/actions\/workflows\/osm-extract\.yml\/runs\?branch=main&status=success/);
    return new Response(JSON.stringify({workflow_runs: list}));
  };
  assert.deepEqual(await latestRun('o/r', 't', 'osm-extract.yml', {counts: entry.counts, fetcher}), {started: '2026-11-11T12:00:00Z', sha: 'b'.repeat(40)});
  assert.equal(await latestRun('o/r', 't', 'osm-extract.yml', {counts: entry.counts, fetcher: async () => new Response(JSON.stringify({workflow_runs: list.slice(0, 2)}))}), undefined);
  // Every other entry counts any successful run, as before.
  assert.equal((await latestRun('o/r', 't', 'osm-extract.yml', {fetcher})).started, '2026-11-29T09:16:21Z');
  const extract = await readFile(new URL('osm-extract.yml', workflows), 'utf8');
  assert.ok(extract.includes(`run-name: "\${{ inputs.region_ids && format('Geofabrik region extracts: regions {0}', inputs.region_ids) || 'Geofabrik region extracts' }}"\n`));
  assert.match(extract, /\n      gaps_only:\n        description: .+\n        type: boolean\n/);
});

test('weekly gap-tile dispatch and the manual-only polar pilot coexist', async () => {
  const scheduler = await readFile(new URL('osm-updates.yml', workflows), 'utf8');
  const choices = scheduler.match(/^\s+options: \[([^\]]+)\]/m)[1].split(',').map(s => s.trim());
  for (const dataset of ['gap-tiles', 'polar']) {
    assert.equal(choices.filter(choice => choice === dataset).length, 1);
  }
  const wednesday = at('2026-11-04T03:23:00Z');
  const due = ids(dueUpdates(wednesday, {'gap-tiles': ran('2026-10-28T03:40:00Z')},
    {rebuilt: ['polar']}));
  assert.ok(due.includes('gap-tiles'));
  assert.ok(!due.includes('polar'));
  assert.deepEqual(ids(dueUpdates(wednesday, {}, {only:'polar'})), ['polar']);
});
