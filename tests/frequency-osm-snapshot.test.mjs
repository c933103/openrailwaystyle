import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gunzipSync, gzipSync} from 'node:zlib';
import {frequencySnapshot} from '../scripts/frequency-osm-snapshot.mjs';
import {settings} from '../scripts/data-source.mjs';

const file = id => id === 'branch-lines' ? 'branch-lines.ndjson.gz' : 'service-routes.ndjson.gz';
const marker = dataset => ({schema:1, source:'extract', complete:true, dataset, osmTimestamp:'2026-12-23T12:00:00Z'});
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const data = id => ({[file(id)]: gzipSync('graph:' + id), 'source.json': JSON.stringify(marker(id))});
function repository(branches) {
  let head;
  const fetched = [];
  function run(args) {
    const command = args[0], branch = args.at(-1).replace(/^refs\/heads\//, '');
    if (command === 'ls-remote') {
      if (!branches[branch] || typeof branches[branch] === 'number')
        throw Object.assign(new Error('lookup'), {status: branches[branch] ?? 2});
      return Buffer.from('');
    }
    if (command === 'fetch') {
      head = branches[branch];
      fetched.push(branch);
      return Buffer.from('');
    }
    if (command === 'rev-parse') return String(fetched.length).repeat(40);
    if (command === 'ls-tree') return Object.keys(head).join('\0') + '\0';
    if (command === 'show') {
      const name = args[1].replace('FETCH_HEAD:', '');
      if (!head[name]) throw Error('missing ' + name);
      return head[name];
    }
    assert.fail('unexpected request ' + command);
  }
  return {run, fetched};
}

for (const [id, baseline] of [['branch-lines', 'branch-data'], ['service-routes', 'service-data']]) {
  const branch = id + '-extract-data';
  test(id + ' uses one validated extract checkout even if the configured file still says Overpass', async () => {
    const extract = data(id);
    const repo = repository({[branch]: extract, [baseline]: data(id)});
    const resolved = settings({[id]:'overpass'}, {[id]:'extract'});
    const result = await frequencySnapshot(id, resolved, repo.run);
    assert.equal(result.choice.branch, branch);
    assert.equal(result.choice.setBy, 'variable');
    assert.equal(result.commit, '1'.repeat(40));
    assert.equal(result.sha256, hash(extract[file(id)]));
    assert.deepEqual(repo.fetched, [branch]);
  });
  test(id + ' honours emergency rollback, with explicit fallback only for unusable extracts', async () => {
    const fallback = {...data(id), [file(id)]:gzipSync('fallback')};
    const prefer = settings({[id]:'extract'});
    const rollback = settings({[id]:'extract'}, {[id]:'overpass'});
    for (const rejected of [2, 128, {}, {'source.json':'!'}, {'source.json':JSON.stringify(marker('another'))},
                            {'source.json': JSON.stringify({...marker(id),complete:false})}]) {
      const repo = repository({[branch]: rejected, [baseline]: fallback});
      const chosen = await frequencySnapshot(id, prefer, repo.run);
      assert.equal(chosen.choice.branch, baseline);
      assert.match(chosen.choice.reason, /fell back/);
      assert.equal(chosen.sha256, hash(fallback[file(id)]));
      assert.equal(repo.fetched.at(-1), baseline);
    }
    const repo = repository({[branch]:data(id), [baseline]:fallback});
    assert.equal((await frequencySnapshot(id, rollback, repo.run)).choice.setBy, 'variable');
    assert.deepEqual(repo.fetched, [baseline]);
  });
  test(id + ' distinguishes absent baseline, lookup errors and invalid content after marker acceptance', async () => {
    const absent = await frequencySnapshot(id, settings({}), repository({}).run);
    assert.equal(absent.sha256, 'unavailable');
    if (id === 'branch-lines') assert.equal(absent.bytes, null);
    else assert.equal(gunzipSync(absent.bytes).length, 0);
    await assert.rejects(frequencySnapshot(id, settings({}), repository({[baseline]:128}).run), /git exit 128/);
    const bad = repository({[branch]: {...data(id), [file(id)]:Buffer.from('broken')}, [baseline]:data(id)});
    await assert.rejects(frequencySnapshot(id, settings({[id]:'extract'}), bad.run), /header/);
    assert.deepEqual(bad.fetched, [branch]);
  });
}

test('an unrecognized input cannot choose a Git ref', async () => {
  await assert.rejects(frequencySnapshot('unknown', settings({}), () => assert.fail('git')), /Unknown frequency input/);
});

test('all shards use the same verified graph and assembly uses the selected Service table', t => {
  const workflow = readFileSync(new URL('../.github/workflows/service-frequency.yml', import.meta.url), 'utf8');
  const catalogue = workflow.split('\n  catalogue:\n')[1].split('\n  compile:\n')[0];
  const compile = workflow.split('\n  compile:\n')[1].split('\n  assemble:\n')[0];
  const assemble = workflow.split('\n  assemble:\n')[1].split('\n  publish:\n')[0];
  for (const step of [catalogue, assemble]) assert.ok(step.includes('DATA_SOURCES: ${{ vars.DATA_SOURCES }}'));
  assert.match(catalogue, /frequency-osm-snapshot\.mjs branch-lines railway-graph/);
  for (const step of [catalogue, compile]) assert.match(step, /name: worldwide-frequency-rail-graph/);
  assert.ok(compile.includes('RAIL_GRAPH: ${{ needs.catalogue.outputs.rail_graph }}'));
  assert.match(assemble, /frequency-osm-snapshot\.mjs service-routes osm-services/);
  assert.doesNotMatch(compile + assemble, /git fetch .* (branch-data|service-data)/);
  // Run exactly the shell prefix that decides whether to pass the graph to the compiler.
  const prefix = compile.split('        id: compile\n')[1].split('        run: |\n')[1].split('          python3 scripts/global-service-frequency.py')[0];
  const dir = mkdtempSync(join(tmpdir(), 'atlas-graph-'));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  const run = digest => execFileSync('bash', ['-c', prefix + 'echo "args: ${graph[*]}"'], {
    cwd:dir, env:{...process.env, RAIL_GRAPH:digest}, stdio:'pipe', encoding:'utf8'});
  const bytes = gzipSync('selected');
  const digest = hash(bytes);
  assert.throws(() => run(digest));
  mkdirSync(join(dir, 'railway-graph'));
  writeFileSync(join(dir, 'railway-graph', file('branch-lines')), bytes);
  assert.match(run(digest), /args: --rail-graph railway-graph\/branch-lines.ndjson.gz/);
  assert.equal(run('unavailable').trim(), 'args:');
  for (const invalid of ['', 'a'.repeat(64), digest + '\n']) assert.throws(() => run(invalid));
});
