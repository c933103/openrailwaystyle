import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {builderChanged, canSkipVersionPush, versionPushRuns, dueUpdates, OSM_UPDATES, OSM_UPDATE_PATHS} from '../scripts/osm-update-plan.mjs';

const modules = ['styles/bathymetry.mjs', 'styles/tile-bundles.mjs', 'styles/power-facilities.mjs'];
const original = Object.fromEntries(modules.map(path => [path, readFileSync(new URL('../' + path, import.meta.url), 'utf8')]));
const tagged = version => Object.fromEntries(modules.map(path => [path, original[path].replace(/\?v=[\w.-]+/, '?v=' + version)]));

function versions(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'Atlas versions #'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  const git = (...args) => execFileSync('git', args, {cwd, encoding:'utf8'});
  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  mkdirSync(join(cwd, 'styles'));
  function save(files) {
    for (const [path, contents] of Object.entries(files)) {
      if (contents === null) rmSync(join(cwd, path));
      else writeFileSync(join(cwd, path), contents);
    }
    git('add', '-A');
    return git('commit-tree', git('write-tree').trim(), '-m', 'Fixture').trim();
  }
  const before = save(tagged('old-1'));
  const next = tagged('new_2.3');
  return {git, save, before, next, head:save(next)};
}

test('browser version bumps leave each shared builder unchanged but edits to the modules still count', t => {
  const {before, head, next, save, git} = versions(t);
  for (const path of modules) {
    assert.notEqual(git('diff', '--name-only', before, head, '--', path), '', path);
    assert.equal(builderChanged(before, head, [path], git), false, path);
    const edited = save({...next, [path]:next[path] + '\nexport const changed = true;\n'});
    assert.equal(builderChanged(before, edited, [path], git), true, path);
    assert.equal(builderChanged(before, edited, OSM_UPDATE_PATHS, git), true, 'mixed change');
  }
  const path = 'styles/tile-bundles.mjs';
  for (const change of [
    next[path].replace('asset-request.mjs', 'other.mjs'),
    next[path].replace('waitForSignal, ', ''),
    next[path].replace('?v=new_2.3', '?v=new_2.3&format=2'),
    next[path].replace('atlas-tile-bundle-1', 'atlas-tile-bundle-2'),
    next[path].replace('\n', '\n\n'),
    null,
  ]) {
    const edited = save({...next, [path]: change});
    assert.equal(builderChanged(before, edited, [path], git), true);
    assert.equal(builderChanged(edited, head, [path], git), true);
  }
});

test('an import inside data, a mode change and an unrelated cache key all remain builder changes', t => {
  const {before, next, save, git} = versions(t);
  const path = modules[0];
  git('update-index', '--chmod=+x', path);
  const changedMode = git('commit-tree', git('write-tree').trim(), '-m', 'Mode').trim();
  assert.equal(builderChanged(before, changedMode, [path], git), true);
  const content = version => "const query = `\n" + tagged(version)[path].split('\n')[0] + "\n`;\n";
  const old = save({[path]:content('one')});
  const fresh = save({[path]:content('two')});
  assert.equal(builderChanged(old, fresh, [path], git), true);
  const other = 'styles/polar.mjs';
  const first = save({[other]:tagged('one')[path]});
  const second = save({[other]:next[path]});
  assert.equal(builderChanged(first, second, [other], git), true);
});

test('a version-only push saves the redundant cycle without dropping overdue or failed work', t => {
  const {before, head, next, git, save} = versions(t);
  const now = new Date('2026-12-24T05:46:00Z');
  const recent = Object.fromEntries(OSM_UPDATES.map(({id}) => [id, {started:'2026-12-24T03:23:00Z'}]));
  const runs = dueUpdates(now, recent);
  const event = {before, after:head};
  const skip = (overrides = {}, runner = git) => canSkipVersionPush(
    {now, runs, lastRuns:recent, rebuilt:[], event, head, ...overrides}, runner);
  assert.equal(skip(), true, 'all successful since the last scheduled boundary');
  assert.equal(skip({now:new Date('2026-12-24T09:23:00Z')}), false, 'next cycle due');
  assert.equal(skip({lastRuns:{...recent, 'branch-lines':undefined}}), false, 'no success on record');
  assert.equal(skip({lastRuns:{...recent, 'service-routes':{started:'2026-12-24T03:22:59Z'}}}), false);
  assert.equal(skip({runs:dueUpdates(now, {...recent, heritage:undefined})}), false, 'calendar catch-up');
  assert.equal(skip({rebuilt:['railway-ways']}), false, 'real builder change since last success');
  assert.equal(skip({event:null}), false, 'missing push payload');
  assert.equal(skip({event:{before:'0'.repeat(40), after:head}}), false);
  assert.equal(skip({event:{before, after:before}}), false);
  assert.equal(skip({event:{before:head, after:head}}), false);
  assert.equal(skip({}, () => { throw new Error('missing previous push'); }), false);
  const midnight = new Date('2026-12-25T00:04:00Z');
  const previousDay = Object.fromEntries(runs.map(({id}) => [id, {started:'2026-12-24T21:24:00Z'}]));
  assert.equal(skip({now:midnight, lastRuns:previousDay}), true, 'cycle spans midnight');
  const mixed = save({...next, 'styles/polar.mjs':'export const projection = 2;\n'});
  assert.equal(skip({head:mixed, event:{before, after:mixed}}), false, 'real change in this push');
  // Keep the six-hour boundary in the planner aligned with the actual schedule.
  const workflow = readFileSync(new URL('../.github/workflows/osm-updates.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes("cron: '23 3-23/6 * * *'"));
});

test('a pending calendar rebuild keeps its job without another current rail download', t => {
  const {before, head, next, git, save} = versions(t);
  const now = new Date('2026-12-24T08:16:57Z');
  const lastRuns = Object.fromEntries(OSM_UPDATES.map(({id}) => [id, {started:'2026-12-24T04:55:05Z'}]));
  const event = {before, after:head};
  const plan = (rebuilt, history = lastRuns, at = now) => ({
    now:at, head, event, lastRuns:history, rebuilt, runs:dueUpdates(at, history, {rebuilt}),
  });
  const current = plan([]);
  assert.deepEqual(versionPushRuns(current, git), []);
  const pending = plan(['heritage']);
  const retry = pending.runs.find(run => run.id === 'heritage');
  assert.ok(retry && pending.runs.some(run => run.id === 'railway-ways'));
  assert.deepEqual(versionPushRuns(pending, git), [retry]);

  const multiple = plan(['gap-tiles', 'heritage', 'lifecycle']);
  const kept = versionPushRuns(multiple, git);
  assert.deepEqual(kept.map(run => run.id), ['lifecycle', 'heritage', 'gap-tiles']);
  assert.equal(kept[2].inputs, 'gaps_only=true');
  // Friday's 03:00 deadline can fall inside the 21:23–03:23 cycle.
  const friday = new Date('2026-12-25T03:10:00Z');
  const early = Object.fromEntries(OSM_UPDATES.map(({id}) => [id, {started:'2026-12-25T00:01:00Z'}]));
  const overdue = plan(['lifecycle'], early, friday);
  assert.deepEqual(versionPushRuns(overdue, git), overdue.runs);

  const mixed = save({...next, 'styles/polar.mjs':'export const projection = 2;\n'});
  for (const input of [
    plan(['heritage', 'railway-ways']), plan(['heritage', 'branch-lines']),
    plan(['heritage', 'service-routes']), plan(['heritage', 'traction']),
    plan(['heritage'], {...lastRuns, heritage:undefined}),
    plan(['heritage'], {...lastRuns, heritage:{started:'2026-12-24T03:22:59Z'}}),
    plan(['heritage'], {...lastRuns, heritage:{started:'2026-12-24T08:17:00Z'}}),
    plan(['heritage'], {...lastRuns, 'branch-lines':undefined}),
    plan(['heritage'], {...lastRuns, lifecycle:undefined}),
    {...pending, now:new Date('2026-12-24T09:23:00Z')},
    {...pending, event:null},
    {...pending, head:mixed, event:{before, after:mixed}},
  ]) assert.deepEqual(versionPushRuns(input, git), input.runs);
  assert.deepEqual(versionPushRuns(pending, () => { throw Error('missing base'); }), pending.runs);
});
