import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {checkPolarFiles, polarFiles, POLAR_CAPS, promoteCheckedPolar} from '../scripts/polar-publication.mjs';

async function pair(dir, generation) {
  await mkdir(dir);
  for (const cap of POLAR_CAPS) {
    const index = {cap, units: {metric: [{tiles: ['0-0']}], imperial: [{tiles: ['0-0']}]},
      carto: {tiles: ['0-0']}, depth: {size: 1}};
    for (const file of polarFiles(cap, index)) {
      await writeFile(join(dir, file), file.endsWith('-index.json') ? JSON.stringify(index) : generation);
    }
  }
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'polar-publication-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const staging = join(root, 'polar.tmp'), target = join(root, 'polar');
  await pair(staging, 'new generation');
  await pair(target, 'previous generation');
  return {staging, target};
}

test('complete polar pair promotes independently of any lifecycle inputs', async t => {
  const {staging, target} = await fixture(t);
  assert.equal(await promoteCheckedPolar(staging, target), 14);
  assert.equal(await checkPolarFiles(target), 14);
  assert.equal(await readFile(join(target, 'north-relief.png'), 'utf8'), 'new generation');
  assert.equal(await readFile(join(target, 'south-carto-0-0.json'), 'utf8'), 'new generation');
  await assert.rejects(readFile(join(staging, 'north-index.json')), {code: 'ENOENT'});
});

test('a staged pair with a missing or empty indexed dependency preserves both old caps', async t => {
  const {staging, target} = await fixture(t);
  await rm(join(staging, 'south-carto-0-0.json'));
  await assert.rejects(promoteCheckedPolar(staging, target), /lack south-carto-0-0\.json/);
  await writeFile(join(staging, 'south-carto-0-0.json'), '');
  await assert.rejects(promoteCheckedPolar(staging, target), /south-carto-0-0\.json is empty/);
  assert.equal(await checkPolarFiles(target), 14);
  for (const cap of POLAR_CAPS) {
    assert.equal(await readFile(join(target, cap + '-relief.png'), 'utf8'), 'previous generation');
  }
});

test('failure during the second rename restores the verified pair', async t => {
  const {staging,target} = await fixture(t);
  // A staging directory inside the target disappears from its original
  // path when the previous pair moves aside. Force a real rename failure.
  const nested = join(target,'staging');
  await rename(staging,nested);
  await assert.rejects(promoteCheckedPolar(nested,target), {code:'ENOENT'});
  assert.equal(await checkPolarFiles(target),14);
  for (const cap of POLAR_CAPS) assert.equal(await readFile(join(target,cap+'-relief.png'),'utf8'), 'previous generation');
});
