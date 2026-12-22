import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, join} from 'node:path';
import {test} from 'node:test';
import {polarFiles, POLAR_CAPS} from '../scripts/polar-publication.mjs';
import {stagePolarPages, verifyPolarPages} from '../scripts/polar-pages.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'polar-pages-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const lifecycle = {dir:join(root,'embedded'), sha:'a'.repeat(40)};
  const independent = {dir:join(root,'independent'), sha:'b'.repeat(40)};
  for (const item of [lifecycle, independent]) {
    await mkdir(item.dir);
    for (const cap of POLAR_CAPS) {
      const index = {cap, units:{metric:[{tiles:['0-0']}],imperial:[{tiles:['0-0']}]}, carto:{tiles:['0-0']}};
      for (const file of polarFiles(cap, index)) {
        await writeFile(join(item.dir, file), file.endsWith('-index.json') ? JSON.stringify(index) : item.sha);
      }
    }
    await writeFile(join(item.dir, 'SATELLITE-SOURCES.md'), 'Attribution');
    await writeFile(join(item.dir, 'unpublished.txt'), 'Must not be staged');
  }
  return {target:join(root,'out'), lifecycle, independent};
}

test('Pages stages a whole pinned independent pair with attribution and a digest for every asset', async t => {
  const {target, lifecycle, independent} = await fixture(t);
  const r = await stagePolarPages(target, lifecycle, independent);
  assert.equal(r.source, 'polar-data');
  assert.equal(r.commit, independent.sha);
  assert.equal(Object.keys(r.files).length, 13);
  assert.match(r.files['north-relief.png'], /^[a-f0-9]{64}$/);
  for (const cap of POLAR_CAPS) assert.equal(await readFile(join(target,cap+'-relief.png'),'utf8'), independent.sha);
  assert.equal(await readFile(join(target,'SATELLITE-SOURCES.md'),'utf8'), 'Attribution');
  await assert.rejects(readFile(join(target,'unpublished.txt')), {code:'ENOENT'});
});

test('an incomplete or symlinked second cap selects the complete embedded pair instead', async t => {
  const {target, lifecycle, independent} = await fixture(t);
  await rm(join(independent.dir, 'south-relief.png'));
  const warnings = [];
  for (let i = 0; i < 2; i++) {
    if (i) await symlink(join(lifecycle.dir,'south-relief.png'), join(independent.dir,'south-relief.png'));
    const r = await stagePolarPages(target, lifecycle, independent, reason => warnings.push(reason));
    assert.equal(r.source, 'lifecycle');
    assert.equal(r.commit, lifecycle.sha);
    for (const cap of POLAR_CAPS) assert.equal(await readFile(join(target,cap+'-relief.png'),'utf8'), lifecycle.sha);
  }
  assert.ok(warnings.every(reason => reason.includes('south-relief.png')));
  assert.equal(warnings.length, 2);
});

test('an absent embedded pair stays optional, but a malformed present one cannot replace a staged pair', async t => {
  const {target, lifecycle, independent} = await fixture(t);
  await rm(lifecycle.dir, {recursive:true});
  assert.equal(await stagePolarPages(target, lifecycle, null), null);
  await stagePolarPages(target, lifecycle, independent);
  await mkdir(lifecycle.dir);
  await assert.rejects(stagePolarPages(target, lifecycle, null), /Invalid polar index/);
  assert.equal(await readFile(join(target,'south-relief.png'),'utf8'), independent.sha);
});

test('Pages readback retries stale bytes and rejects a mismatched cap', async t => {
  const {target, lifecycle, independent} = await fixture(t);
  await stagePolarPages(target, lifecycle, independent);
  const names = [];
  const fetcher = async url => {
    assert.match(url.href, /^https:\/\/example\.com\/atlas\/data\/polar\//);
    const name = basename(url.pathname);
    names.push(name);
    return new Response(names.length === 1 ? 'older receipt' : await readFile(join(target,name)));
  };
  await verifyPolarPages('https://example.com/atlas', target, fetcher, async () => {});
  assert.deepEqual(names, ['publication.json','publication.json','north-index.json','north-relief.png','north-features.json','south-index.json','south-relief.png','south-features.json']);
  for (const stale of ['south-index.json','north-features.json','south-features.json']) await assert.rejects(verifyPolarPages('https://example.com/atlas/', target, async url => {
    const name = basename(url.pathname);
    return new Response(name === stale ? 'stale' : await readFile(join(target,name)));
  }, async () => {}), {message:'Deployed polar bytes differ: ' + stale});
});
