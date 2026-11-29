// A region whose request never got a connection is tried once more on a new
// runner, in the same osm-extract.yml run (#330). Geofabrik refuses some
// runner addresses outright: on 2026-11-28 16 of 147 jobs were refused on
// every server address at their first request while other runners
// downloaded in the same second.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {acquireRegion, connectFailure} from '../scripts/acquire-region-extract.mjs';
import {extractMatrix, retryMatrix} from '../scripts/extract-run.mjs';

const URL_OF = id => `https://download.geofabrik.de/${id}-261101.osm.pbf`;
const region = (id, bytes) => ({id, url: URL_OF(id), bytes, sourceDate: '2026-11-01'});
const plan = regions => ({valid: true, problems: [], sourceDate: '2026-11-01', maxBytes: 8 * 1024 ** 3, regions});
const temp = () => mkdtempSync(join(tmpdir(), 'extract-retry-'));

// A local port with nothing listening: a real refused connection.
async function closedPort() {
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise(resolve => server.on('listening', resolve));
  const {port} = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

test('a refused connection is a connect failure; an answer or a dropped download is not', async () => {
  const port = await closedPort();
  const refused = await fetch(`http://127.0.0.1:${port}/`).catch(error => error);
  assert.equal(refused.cause?.code, 'ECONNREFUSED');
  assert.ok(connectFailure(refused));
  // Node's own shape across several addresses: an AggregateError cause.
  const aggregate = Object.assign(new AggregateError([new Error('a'), new Error('b')]), {code: 'ECONNREFUSED'});
  assert.ok(connectFailure(new TypeError('fetch failed', {cause: aggregate})));
  for (const code of ['ENETUNREACH', 'EHOSTUNREACH', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT']) {
    assert.ok(connectFailure(new TypeError('fetch failed', {cause: {code}})), code);
  }
  // A connection that was made: reset, closed mid-body, or answered.
  assert.equal(connectFailure(new TypeError('fetch failed', {cause: {code: 'ECONNRESET'}})), false);
  assert.equal(connectFailure(new TypeError('fetch failed', {cause: {code: 'UND_ERR_SOCKET'}})), false);
  assert.equal(connectFailure(new TypeError('terminated', {cause: {code: 'ECONNREFUSED'}})), false);
  assert.equal(connectFailure(new Error('https://download.geofabrik.de/x: HTTP 503')), false);
  assert.equal(connectFailure(undefined), false);
});

test('a region refused at its first request fails before anything is written', async () => {
  const port = await closedPort(), dir = temp();
  try {
    const fetcher = (_url, init) => fetch(`http://127.0.0.1:${port}/`, init);
    const error = await acquireRegion(region('europe/liechtenstein', 9), dir, {fetcher}).catch(e => e);
    assert.ok(connectFailure(error));
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('the command marks a refused region `connect` in failed.json, and an HTTP error not', async () => {
  const port = await closedPort(), dir = temp();
  try {
    writeFileSync(join(dir, 'region.json'), JSON.stringify(region('europe/liechtenstein', 9)));
    writeFileSync(join(dir, 'refused.mjs'), `const real = globalThis.fetch; globalThis.fetch = (url, init) => real('http://127.0.0.1:${port}/', init);`);
    writeFileSync(join(dir, 'http503.mjs'), `globalThis.fetch = async () => new Response('no', {status: 503});`);
    const failed = hook => {
      const out = spawnSync(process.execPath, ['--import', join(dir, hook), 'scripts/acquire-region-extract.mjs', join(dir, 'region.json'), join(dir, hook + '-out')], {encoding: 'utf8'});
      assert.notEqual(out.status, 0);
      return JSON.parse(readFileSync(join(dir, hook + '-out', 'failed.json'), 'utf8'));
    };
    assert.deepEqual(failed('refused.mjs'), {region: 'europe/liechtenstein', error: 'fetch failed: ECONNREFUSED', connect: true});
    assert.deepEqual(failed('http503.mjs'), {region: 'europe/liechtenstein', error: `${URL_OF('europe/liechtenstein')}: HTTP 503`});
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('the retry matrix takes only entries of this run\'s matrix, once each, largest first', () => {
  const planned = extractMatrix(plan([region('asia/japan', 5), region('canada', 7), region('europe/italy', 6)]));
  const [canada, italy, japan] = planned;
  assert.deepEqual(retryMatrix(planned, []), []);
  // Key order may differ after a JSON round trip; the entry is the same.
  const reordered = Object.fromEntries(Object.entries(japan).reverse());
  assert.deepEqual(retryMatrix(planned, [reordered, canada, japan]).map(e => e.id), ['canada', 'asia/japan']);
  assert.equal(retryMatrix(planned, [italy])[0], italy);
  // Anything else stops the run before a download.
  assert.throws(() => retryMatrix(planned, [{...italy, url: URL_OF('europe/germany')}]), /Not a region of this run's matrix: "europe\/italy"/);
  assert.throws(() => retryMatrix(planned, [{...italy, bytes: 7}]), /Not a region of this run's matrix/);
  assert.throws(() => retryMatrix(planned, [region('europe/germany', 1)]), /Not a region of this run's matrix: "europe\/germany"/);
  assert.throws(() => retryMatrix(null, []), /Invalid retry input/);
});

test('the retries command reads the handed-over region.json files', () => {
  const dir = temp();
  try {
    const planned = extractMatrix(plan([region('canada', 7), region('europe/italy', 6)]));
    mkdirSync(join(dir, 'refused', 'refused-canada'), {recursive: true});
    writeFileSync(join(dir, 'refused', 'refused-canada', 'region.json'), JSON.stringify(planned[0]));
    const run = (directory, matrix = planned) => spawnSync(process.execPath, ['scripts/extract-run.mjs', 'retries', directory],
      {encoding: 'utf8', env: {...process.env, GITHUB_OUTPUT: '', PLANNED_MATRIX: JSON.stringify(matrix)}});
    const one = run(join(dir, 'refused'));
    assert.equal(one.status, 0, one.stderr);
    assert.match(one.stdout, new RegExp(`^matrix=${JSON.stringify([planned[0]]).replace(/[[\]{}().*+?^$|\\/]/g, '\\$&')}\ncount=1\n`));
    assert.match(one.stdout, /1 regions to retry on new runners: canada/);
    // No job was refused: no artifact, no directory.
    const none = run(join(dir, 'absent'));
    assert.equal(none.status, 0, none.stderr);
    assert.match(none.stdout, /^matrix=\[\]\ncount=0\n/);
    // A region.json not of this run's matrix stops the job.
    assert.notEqual(run(join(dir, 'refused'), planned.slice(1)).status, 0);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

const workflow = readFileSync(new URL('../.github/workflows/osm-extract.yml', import.meta.url), 'utf8');
const action = readFileSync(new URL('../.github/actions/extract-region/action.yml', import.meta.url), 'utf8');
const job = name => {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  assert.ok(start > 0, `job ${name}`);
  const next = workflow.slice(start + 1).search(/\n {2}[a-z][a-z-]*:\n/);
  return workflow.slice(start, next < 0 ? undefined : start + 1 + next);
};

test('both attempts run the same region steps with the same budget, and the retry replaces the first result', () => {
  assert.match(action, /node --import \.\/scripts\/overpass-meter\.mjs scripts\/acquire-region-extract\.mjs region\.json extract/);
  for (const name of ['extract', 'retry']) {
    const steps = job(name);
    assert.match(steps, /uses: \.\/\.github\/actions\/extract-region\n {8}with:\n {10}region: \$\{\{ toJSON\(matrix\.region\) \}\}/);
    assert.match(steps, /REGION_TIME_BUDGET_MINUTES: 340\n/);
    assert.match(steps, /timeout-minutes: 360\n/);
    assert.match(steps, /max-parallel: 2\n/);
    assert.match(steps, /name: extract-\$\{\{ matrix\.region\.key \}\}\n/);
  }
  assert.match(job('retry'), /name: extract-\$\{\{ matrix\.region\.key \}\}\n {10}overwrite: true\n/);
  assert.doesNotMatch(job('extract'), /overwrite/);
});

test('only a connect failure of the first attempt is handed over, and the retry is not retried', () => {
  const extract = job('extract');
  assert.match(extract, /id: refused\n {8}if: failure\(\)\n/);
  assert.match(extract, /\.connect === true\) fs\.appendFileSync\(process\.env\.GITHUB_OUTPUT, "retry=true\\n"\)/);
  assert.match(extract, /if: failure\(\) && steps\.refused\.outputs\.retry == 'true'\n {8}with:\n {10}name: refused-\$\{\{ matrix\.region\.key \}\}\n {10}path: region\.json\n/);
  assert.doesNotMatch(job('retry'), /refused-|steps\.refused/);
  const refused = job('refused');
  assert.match(refused, /needs: \[plan, extract\]\n {4}if: \$\{\{ !cancelled\(\) && needs\.plan\.result == 'success' && !inputs\.gaps_only \}\}\n/);
  assert.match(refused, /pattern: refused-\*\n/);
  assert.match(refused, /PLANNED_MATRIX: \$\{\{ needs\.plan\.outputs\.matrix \}\}\n {8}run: node scripts\/extract-run\.mjs retries refused\n/);
  const retry = job('retry');
  assert.match(retry, /needs: refused\n {4}if: \$\{\{ !cancelled\(\) && needs\.refused\.result == 'success' && needs\.refused\.outputs\.count != '0' \}\}\n/);
  assert.match(retry, /region: \$\{\{ fromJSON\(needs\.refused\.outputs\.matrix\) \}\}\n/);
  // The publish job waits for the retries and still runs when they are skipped.
  const publish = job('publish');
  assert.match(publish, /needs: \[plan, extract, retry, gaps\]\n {4}if: \$\{\{ !cancelled\(\) && needs\.plan\.result == 'success' && !\(inputs\.gaps_only && needs\.gaps\.result == 'failure'\) \}\}\n/);
});
