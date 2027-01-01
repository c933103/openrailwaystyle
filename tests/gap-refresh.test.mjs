import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {GAP_FILTER_HASH, acquireGapTiles, nothingFetched} from '../scripts/acquire-gap-tiles.mjs';
import {publicationIndex, publishReport, readOutputs} from '../scripts/extract-release.mjs';
import {gapCycle, gapObservations, gapRetryDue, gapRetryInput, retryTiles} from '../scripts/gap-refresh.mjs';
import {dueUpdates, withGapRetry} from '../scripts/osm-update-plan.mjs';
import {extractReadiness} from '../scripts/extract-rollout.mjs';

const head = 'a'.repeat(40);
const hour = 3600_000;
const published = Date.parse('2026-11-04T05:00:00Z');
const cycle = '20261104T050000Z-73';
const pass = {generation:cycle, now:published, head, gapsOnly:true};
const retry = {generation:'20261104T113000Z-75', now:published + 6.5 * hour, head:'b'.repeat(40), gapsOnly:true, retry:cycle};
const plan = {valid:true, sourceDate:'2026-11-02', regions:[]};
const polygon = x => [[[[x,0],[x+1,0],[x+1,1],[x,1],[x,0]]]];
const tiles = Array.from({length:28}, (_,i) => ({key:String(i), polygon:polygon(i)}));
const run = {id:73, head_branch:'main', status:'completed', event:'workflow_dispatch', created_at:'2026-11-04T03:20:00Z', conclusion:'failure'};
const regionRun = {...run, id:74, display_title:'Geofabrik region extracts: regions example'};
const fail = (i, fields) => ({failed:{region:'gap/' + i, error:'service busy', ...fields}});
const cli = name => fileURLToPath(new URL('../scripts/' + name + '.mjs', import.meta.url));

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-gap-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  return dir;
}

function output(t) {
  const dir = folder(t);
  const bytes = Buffer.from('measured fixture');
  writeFileSync(join(dir, 'filtered.osm.pbf'), bytes);
  return (i, overrides) => ({dir, manifest:{region:'gap/' + i, sourceDate:'2026-11-04', sourceTimestamp:'2026-11-04T04:00:00Z',
    counts:{nodes:i, ways:0, relations:0}, filter:GAP_FILTER_HASH, filteredBytes:bytes.length,
    filteredSha256:createHash('sha256').update(bytes).digest('hex'), ...overrides}});
}

const publish = (prev, entries, p = pass, gaps = {tiles}) =>
  publicationIndex(plan, prev, entries, p.generation, gaps, p);
const partial = good => publish(null, tiles.map((_,i) => i === 14 ? fail(i) : good(i))).index;
const schedule = (index, opts = {}) => ({index, only:'due', event:'schedule', now:new Date(retry.now), repo:'test/example',
  token:'fixture', fetcher:async url => {
    assert.equal(url,'https://api.github.com/repos/test/example/actions/workflows/osm-extract.yml/runs?branch=main&event=workflow_dispatch&per_page=30');
    return Response.json({workflow_runs:[regionRun, run]});
  }, ...opts});

test('27 of 28 accepted is a partial refresh even if the workflow failed, and an empty tile is a success', async t => {
  const good = output(t);
  const index = partial(good);
  assert.deepEqual(index.missing, ['gap/14']);
  assert.equal(index.gapRefresh.statuses['gap/0'], 'empty');
  assert.equal(index.gapRefresh.statuses['gap/1'], 'fetched');
  assert.deepEqual(index.gapRefresh.pending, ['gap/14']);
  assert.equal(extractReadiness(index).ready, false);
  assert.equal(gapRetryDue(index, published + 6 * hour - 1), false);
  assert.equal(gapRetryDue(index, published + 6 * hour), true);
  assert.deepEqual(gapObservations(index).retained, {'gap/14':null});
  assert.deepEqual(gapCycle(index), {started:new Date(published).toISOString(), sha:head});
  const ordinary = [{id:'lifecycle'}];
  assert.deepEqual(await withGapRetry(ordinary, schedule(index)), [...ordinary,
    {id:'gap-tiles', workflow:'osm-extract.yml', inputs:'gaps_only=true gap_retry=' + cycle}]);
  const chosen = retryTiles(tiles, index, cycle, retry.now);
  assert.deepEqual(chosen, [tiles[14]]);
  assert.throws(() => publish(index, [good(0), good(14)], retry), /Unexpected gap retry output/);
  const recovered = publish(index, [good(14)], retry).index;
  assert.deepEqual(recovered.gapRefresh.pending, []);
  assert.equal(recovered.gapRefresh.statuses['gap/0'], 'previously-fetched');
  assert.equal(recovered.gapRefresh.statuses['gap/14'], 'fetched');
  assert.deepEqual(gapCycle(recovered), gapCycle(index));
  assert.deepEqual(await withGapRetry([], schedule(recovered)), []);
  for (const {key} of tiles) if (key !== '14') assert.deepEqual(recovered.regions['gap/'+key], index.regions['gap/'+key]);
  assert.throws(() => retryTiles(tiles, recovered, cycle, retry.now + 8 * hour), /stale/);
  assert.equal(retryTiles(tiles, recovered, '', retry.now).length, 28);
});

test('the stored coverage date survives a failed refresh and a rejected file, including interim region-only plans', t => {
  const good = output(t);
  const previous = publish(null, [good(1), good(3)], {...pass, generation:'20261101T053000Z-50'}, {tiles:[tiles[1],tiles[3]]}).index;
  const job = publish(previous, [good(0), fail(1), fail(2, {skipped:true}), good(3, {filteredSha256:'0'.repeat(64)})], pass, {tiles:tiles.slice(0,4)});
  assert.deepEqual(job.index.gapRefresh.statuses, {'gap/0':'empty','gap/1':'failed','gap/2':'skipped','gap/3':'not-accepted'});
  assert.deepEqual(job.index.regions['gap/1'], previous.regions['gap/1']);
  assert.deepEqual(job.index.regions['gap/3'], previous.regions['gap/3']);
  assert.deepEqual(job.index.missing, ['gap/2']);
  const report = publishReport({...job, indexName:'example'});
  assert.match(report,/gap\/1 \(failed\).*retained 2026-11-04T04:00:00Z/);
  assert.match(report,/gap\/2 \(skipped\).*no working copy/);
  const regional = publish(job.index, [], {generation:'20261104T060000Z-74'}, null).index;
  assert.deepEqual(regional.missing, job.index.missing);
  assert.deepEqual(regional.gapRefresh, job.index.gapRefresh);
  const scheduled = publish(regional, [], {generation:'20261104T064500Z-77', scheduled:true}, {tiles:tiles.slice(0,4)}).index;
  assert.deepEqual(scheduled.gapRefresh, job.index.gapRefresh);
  assert.deepEqual(retryTiles(tiles.slice(0,4), scheduled, cycle, retry.now), tiles.slice(1,4));
  const next = publish(scheduled, [good(2), fail(3), good(1)], retry, {tiles:tiles.slice(0,4)}).index;
  assert.deepEqual(next.gapRefresh.pending, ['gap/3']);
  assert.equal(next.gapRefresh.cycle, cycle);
  assert.deepEqual(next.missing, []);
  assert.deepEqual(gapObservations(next).retained, {'gap/3':previous.regions['gap/3'].sourceTimestamp});
  assert.throws(() => publish(scheduled, [fail(1), fail(2), fail(3)], retry, {tiles:tiles.slice(0,4)}), /No gap retry outputs/);
  assert.throws(() => publish(scheduled, [], pass), /No gap outputs/);
});

test('targeted refresh uses the current plan, observes changed filters and boundaries and cannot postpone Wednesday', async t => {
  const index = partial(output(t));
  const boundary = {...tiles[2], polygon:polygon(42)};
  const extra = {...tiles[3], key:'new'};
  index.regions['gap/6'].filter = 'old';
  assert.deepEqual(retryTiles([tiles[1],boundary,extra,tiles[6]], index, cycle, retry.now), [boundary,extra,tiles[6]]);
  assert.throws(() => retryTiles(tiles, index, cycle, published), /not due/);
  assert.throws(() => retryTiles(tiles, null, cycle, retry.now), /stale/);
  const bad = structuredClone(index);
  bad.gapRefresh.pending = [];
  assert.throws(() => gapRetryDue(bad, retry.now), /Inconsistent/);
  for (const generation of ['20260231T030000Z-41', 'invalid', cycle+' input=unexpected', '20261105T030000Z-82']) {
    bad.gapRefresh = {...index.gapRefresh, generation};
    assert.throws(() => gapRetryDue(bad, retry.now), /Invalid/);
  }
  const nextWeek = new Date('2026-11-11T03:23:00Z');
  const due = dueUpdates(nextWeek, {'gap-tiles':gapCycle(index)}).filter(x => x.id === 'gap-tiles');
  assert.deepEqual(due, [{id:'gap-tiles', workflow:'osm-extract.yml', inputs:'gaps_only=true'}]);
  assert.deepEqual(await withGapRetry(due, schedule(index, {now:nextWeek})), due);
  const old = {started:run.created_at, sha:head};
  assert.equal(gapCycle(null, old), old);
  assert.equal(gapObservations({}), undefined);
});

test('a queued or failed attempt with no replacement publication suppresses repeated retries', async t => {
  const index = partial(output(t));
  for (const history of [[], null, [regionRun], [{...run,status:'queued'}], [{...run, id:76},run],
    [{...run, id:77,status:'in_progress'},run], [{...run,head_branch:'other'}], [{...run,event:'schedule'}]])
    assert.equal(gapRetryInput(index, retry.now, history), null);
  for (const opts of [{event:'push'}, {event:'workflow_dispatch'}, {only:'all'}, {only:'gap-tiles'}])
    assert.deepEqual(await withGapRetry([],schedule(index,opts)), []);
  assert.throws(() => publish(index, [], {...retry,gapsOnly:false}), /Invalid gap/);
  const file = join(folder(t),'plan.json');
  writeFileSync(file, JSON.stringify({tiles}));
  assert.throws(() => execFileSync(process.execPath, [cli('acquire-gap-tiles'), file, folder(t)], {
    env:{GAP_RETRY:cycle}, stdio:'pipe'}), e => /Gap retry is stale/.test(e.stderr));
});

test('collector persists a long provider pause across the partial publication and scheduler', async t => {
  const dir = folder(t);
  let elapsed = 0;
  const requests = [];
  const result = await acquireGapTiles(tiles.slice(1,3), dir, {now:() => published + elapsed, clock:() => elapsed,
    wait:async ms => { elapsed += ms; }, run:async () => assert.fail('An error response has no PBF'),
    fetcher:async (_url, options) => {
      requests.push(options.body.get('data'));
      return new Response('busy', {status:429,headers:{'retry-after':'36000'}});
    }});
  assert.equal(requests.length, 1);
  assert.equal(nothingFetched(tiles.slice(1,3), result.results), true);
  const entries = readOutputs(dir);
  const {index} = publish(null, [output(t)(0), ...entries], pass, {tiles:tiles.slice(0,3)});
  assert.equal(index.gapRefresh.statuses['gap/1'], 'failed');
  assert.equal(index.gapRefresh.statuses['gap/2'], 'skipped');
  assert.equal(index.gapRefresh.retryAfter, published + 10 * hour);
  assert.deepEqual(await withGapRetry([{id:'gap-tiles'}, {id:'other'}], schedule(index)), [{id:'other'}]);
  assert.throws(() => retryTiles(tiles, index, '', retry.now), /Retry-After/);
  assert.throws(() => retryTiles(tiles, index, cycle, retry.now), /Retry-After/);
  assert.deepEqual(retryTiles(tiles.slice(0,3), index, cycle, published + 10 * hour), tiles.slice(1,3));
  assert.equal(gapRetryDue(index, published + 10 * hour), true);
});

test('scheduler entrypoint reads a partial release after a failed workflow and never runs a parallel full pass', t => {
  const dir = folder(t);
  const index = partial(output(t));
  writeFileSync(join(dir, 'index.json'), JSON.stringify(index));
  writeFileSync(join(dir, 'assets.json'), JSON.stringify({assets:[{name:'index-' + cycle + '.json'},
    ...Object.values(index.regions).map(e => ({name:e.asset}))]}));
  writeFileSync(join(dir, 'gh'), `#!/bin/sh
set -eu
case "$1 $2" in
  'release view') cat "$STORE/assets.json" ;;
  'release download') cp "$STORE/index.json" "$7/$5" ;;
  *) exit 1 ;;
esac
`, {mode:0o755});
  const fixture = `
    const RealDate = Date;
    globalThis.Date = class extends RealDate {constructor(...args) {super(...(args.length ? args : [${retry.now}]))}};
    globalThis.fetch = async url => {
      const query = new URL(url);
      const history = query.searchParams.has('event');
      const recent = ${JSON.stringify([regionRun,run])};
      return Response.json({workflow_runs:history ? recent : []});
    };`;
  for (const event of ['schedule','push']) {
    const output = join(dir, event);
    execFileSync(process.execPath, ['--import', 'data:text/javascript,'+encodeURIComponent(fixture), cli('osm-update-plan')], {
      env:{PATH:dir+':'+process.env.PATH, STORE:dir, GH_TOKEN:'fixture', GITHUB_REPOSITORY:'example/fixture',
        GITHUB_SHA:head, GITHUB_EVENT_NAME:event, GITHUB_OUTPUT:output}});
    const planned = JSON.parse(readFileSync(output,'utf8').split('\n')[0].slice(5));
    assert.deepEqual(planned.filter(r => r.id === 'gap-tiles').map(r => r.inputs),
      event === 'schedule' ? ['gaps_only=true gap_retry=' + cycle] : []);
  }
  const workflow = readFileSync(new URL('../.github/workflows/osm-extract.yml',import.meta.url),'utf8');
  assert.equal(workflow.match(/GAP_RETRY: \$\{\{ inputs\.gap_retry \}\}/g)?.length, 3);
  assert.match(workflow, /if \[ -n "\$GAP_RETRY" \] && \[ "\$EXTRACT_GAPS_ONLY" != 'true' \]/);
});

test('the shared publication step preserves unfinished dates without changing the hash of identical regional files', t => {
  const dir = folder(t);
  const git = (...args) => execFileSync('git', args, {cwd:dir, stdio:'pipe'});
  git('init', '--quiet');
  git('-c','user.email=tests@example.invalid','-c','user.name=Tests','commit','--allow-empty','-m','test tree');
  const good = output(t);
  const older = publish(null, [good(14)], {...pass,generation:'20261103T053000Z-70'}, {tiles:[tiles[14]]}).index;
  const index = publish(older, tiles.map((_,i) => i === 14 ? fail(i) : good(i))).index;
  function stamp(contents) {
    writeFileSync(join(dir, 'input.json'), JSON.stringify(contents));
    writeFileSync(join(dir, 'source.json'), JSON.stringify({schema:1,dataset:'example',source:'extract',complete:true,osmTimestamp:index.oldestTimestamp}));
    execFileSync(process.execPath, [cli('extract-pages-handoff'),'stamp','input.json'], {cwd:dir, env:{
      PATH:process.env.PATH,GITHUB_WORKSPACE:dir,GITHUB_REF:'refs/heads/main'}});
    return JSON.parse(readFileSync(join(dir,'source.json'),'utf8'));
  }
  const legacy = stamp({...index,gapRefresh:undefined});
  const marker = stamp(index);
  assert.equal(marker.inputSha256, legacy.inputSha256);
  assert.equal(legacy.gapRefresh, undefined);
  assert.deepEqual(marker.gapRefresh.retained, {'gap/14':older.regions['gap/14'].sourceTimestamp});
  assert.equal(marker.gapRefresh.statuses['gap/14'], 'failed');
});
