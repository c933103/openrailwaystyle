import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

test('axle workflow gates both automatic triggers before any Overpass work and retains manual fallback', t => {
  const workflow = readFileSync(new URL('../.github/workflows/axle-load.yml', import.meta.url), 'utf8');
  assert.match(workflow, /    outputs:\n      refresh: \$\{\{ steps\.source\.outputs\.refresh \}\}/);
  assert.match(workflow, /  axle:\n    needs: plan\n    if: needs\.plan\.outputs\.refresh == 'true'/);
  assert.ok(workflow.includes('DATA_SOURCES: ${{ vars.DATA_SOURCES }}'));
  const gate = workflow.match(/        run: \|\n(          node --input-type=module[^\n]*\n[\s\S]+?)          JS\n/);
  assert.ok(gate, 'execute the actual command from the source-choice step');
  const command = gate[1].replace(/^ {10}/gm, '') + 'JS\n';
  const folder = mkdtempSync(join(tmpdir(), 'atlas-axle-source-'));
  t.after(() => rmSync(folder, {recursive: true, force: true}));
  const scripts = join(folder, 'scripts');
  mkdirSync(scripts);
  for (const name of ['data-source.mjs', 'data-sources.json'])
    writeFileSync(join(scripts, name), readFileSync(new URL('../scripts/' + name, import.meta.url)));
  const output = join(folder, 'actions-output');
  const run = (event, override, expected) => {
    writeFileSync(output, '');
    const result = spawnSync('bash', ['-e', '-c', command], {cwd: folder, encoding: 'utf8',
      env: {...process.env, GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: output, DATA_SOURCES: override}});
    assert.equal(result.status, expected === 'invalid' ? 1 : 0, result.stderr);
    assert.equal(readFileSync(output, 'utf8'), expected === 'invalid' ? '' : `refresh=${expected}\n`);
  };
  const file = join(scripts, 'data-sources.json');
  const config = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({...config, 'axle-load': 'extract'}));
  for (const event of ['schedule', 'push']) {
    run(event, '', false);
    run(event, '{"traction":"overpass"}', false);
    run(event, '{"axle-load":"overpass"}', true);
    run(event, '{"axle-load":"invalid"}', 'invalid');
  }
  run('workflow_dispatch', '', true);
  run('workflow_dispatch', '{"axle-load":"invalid"}', true);
  writeFileSync(file, JSON.stringify({...config, 'axle-load': 'overpass'}));
  run('schedule', '', true);
  run('push', '{"axle-load":"extract"}', false);
});
