import assert from 'node:assert/strict';
import {EventEmitter, once} from 'node:events';
import {get} from 'node:http';
import {mkdir, mkdtemp, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {enableMainlinePreviewWitness, observeMainlinePreview} from '../scripts/observe-mainline-preview.mjs';
import {createPreviewServer} from '../scripts/serve.mjs';

const rootPath = '/data/mainline-reference/';
const prefix = 'generations/' + 'a'.repeat(24) + '/6/32/';
const delayed = prefix + '21.pbf.gz', quick = prefix + '22.pbf.gz';

async function fixture(t, max = 192) {
  const root = await mkdtemp(join(tmpdir(), 'atlas-http-witness-'));
  let release, signal;
  const entered = new Promise(r => { signal = r; });
  const gate = new Promise(r => { release = r; });
  for (const name of [delayed, quick]) {
    const file = join(root, rootPath, name);
    await mkdir(dirname(file), {recursive: true});
    await writeFile(file, name);
  }
  const server = createPreviewServer({root, async statFile(path) {
    if (path.endsWith(delayed)) { signal(); await gate; }
    return stat(path);
  }});
  const snapshot = observeMainlinePreview(server, {max});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    release();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(root, {recursive: true, force: true});
  });
  const finish = asset => new Promise(resolve => {
    function listen(req, res) {
      if (req.url?.split('?')[0] !== rootPath + asset) return;
      server.off('request', listen);
      res.once('finish', resolve);
    }
    server.on('request', listen);
  });
  return {base, server, snapshot, entered, release, finish};
}

test('HTTP witness distinguishes a stalled server response from a fully served tile', {timeout: 4000}, async t => {
  const f = await fixture(t);
  const firstDone = f.finish(delayed);
  const first = fetch(f.base + rootPath + delayed + '?private_marker=skip');
  await f.entered;
  const fastDone = f.finish(quick);
  const fast = await fetch(f.base + rootPath + quick, {headers: {'x-private': 'skip'}});
  assert.equal(await fast.text(), quick);
  await fastDone;
  const s = f.snapshot();
  assert.equal(s.pending.length, 1);
  assert.equal(s.pending[0].asset, delayed);
  assert.equal(s.pending[0].status, null);
  assert.deepEqual(s.recent.map(x => [x.asset, x.status, x.outcome]), [[quick, 200, 'server-finished']]);
  assert.doesNotMatch(JSON.stringify(s), /private|skip|127\.0\.0\.1/);
  f.release();
  assert.equal(await (await first).text(), delayed);
  await firstDone;
  assert.equal(f.snapshot().pending.length, 0);
  assert.equal(f.snapshot().recent.at(-1).outcome, 'server-finished');
});

test('client abandonment is not recorded as a finished HTTP response', {timeout: 4000}, async t => {
  const f = await fixture(t);
  const closed = new Promise(resolve => f.server.once('request', (_req, res) => res.once('close', resolve)));
  const req = get(f.base + rootPath + delayed);
  req.on('error', () => {});
  await f.entered;
  req.destroy();
  await closed;
  f.release();
  const s = f.snapshot();
  assert.equal(s.pending.length, 0);
  assert.deepEqual(s.recent.map(x => [x.asset, x.status, x.outcome]), [[delayed, null, 'connection-closed']]);
});

test('record bounds, retain a 404 and exclude unrelated preview paths', {timeout: 4000}, async t => {
  const f = await fixture(t, 1);
  const firstDone = f.finish(delayed);
  const first = fetch(f.base + rootPath + delayed);
  await f.entered;
  assert.equal(await (await fetch(f.base + rootPath + quick)).text(), quick);
  assert.equal(f.snapshot().ignored, 1);
  f.release();
  await (await first).text();
  await firstDone;
  const missingDone = f.finish('manifest.json');
  const missing = await fetch(f.base + rootPath + 'manifest.json');
  assert.equal(missing.status, 404);
  await missing.text();
  await missingDone;
  const unrelated = await fetch(f.base + '/some-other.json');
  await unrelated.text();
  const s = f.snapshot();
  assert.equal(s.dropped, 1);
  assert.deepEqual(s.recent.map(x => [x.asset, x.status, x.outcome]), [['manifest.json', 404, 'server-finished']]);
});

test('the staged witness is not enabled for normal preview or a different Actions workflow', () => {
  const server = new EventEmitter();
  for (const env of [{}, {GITHUB_ACTIONS: 'true', GITHUB_WORKFLOW: 'Validate and deploy world railway map'},
    {GITHUB_WORKFLOW: 'Build worldwide OSM railway reference'}]) {
    assert.equal(enableMainlinePreviewWitness(server, env), false);
    assert.equal(server.listenerCount('request'), 0);
  }
});
