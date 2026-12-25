import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {webcrypto} from 'node:crypto';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {packageStartup} from '../scripts/package-startup.mjs';
import {backportMapLibre524} from '../styles/map-controls.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const source = name => readFile(join(project, 'styles', name), 'utf8');
async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'atlas-startup-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  return dir;
}

test('site packaging preserves all style data and the staged HTML, except for the shell marker', async t => {
  const directory = join(await scratch(t), 'packaged');
  const pack = () => execFileSync(process.execPath, ['scripts/package-startup.mjs', directory],
    {cwd:project, stdio:'pipe'});
  const html = await source('index.html'), style = await source('world.style.json');
  pack();
  assert.deepEqual((await readdir(directory)).sort(), ['app.mjs','index.html','world.style.json']);
  const packaged = await readFile(join(directory,'index.html'),'utf8');
  assert.ok(packaged.includes(' data-atlas-bundle="1"'));
  assert.equal(packaged.replace(' data-atlas-bundle="1"',''),html);
  const compact = await readFile(join(directory,'world.style.json'),'utf8');
  assert.deepEqual(JSON.parse(compact),JSON.parse(style));
  assert.ok(Buffer.byteLength(compact)<Buffer.byteLength(style));
  assert.throws(pack,/EEXIST/,'a reused output directory cannot overwrite source files');
  assert.equal(await source('index.html'),html);
  assert.equal(await source('world.style.json'),style);
});

test('a minified startup can still restore the exact pinned renderer from an older cache', async t => {
  const root = await scratch(t);
  await writeFile(join(root, 'index.html'), '<script type="module" src="app.mjs?v=test"></script>');
  await writeFile(join(root, 'world.style.json'), '{}');
  await writeFile(join(root, 'map-controls.mjs'), await source('map-controls.mjs'));
  // Keep the production bundle contract but exercise recovery without a DOM.
  await writeFile(join(root, 'app.mjs'), `
    import {backportMapLibre524} from './map-controls.mjs?v=test';
    export const map = (bytes, subtle) => bytes
      ? backportMapLibre524(bytes, subtle) : import('./imagery-regions.mjs?v=test');`);
  const entry = join(root, 'packed.mjs');
  await writeFile(entry, (await packageStartup(root))['app.mjs']);
  const {map: recover} = await import(pathToFileURL(entry).href);
  const prior = await readFile(new URL('../node_modules/maplibre-gl/dist/maplibre-gl.js', import.meta.url));
  const expected = Buffer.from(await backportMapLibre524(prior, webcrypto.subtle));
  assert.ok(expected.equals(await recover(prior, webcrypto.subtle)));
  await assert.rejects(recover(Buffer.concat([prior, Buffer.from(' ')]), webcrypto.subtle), /Unexpected MapLibre input/);
});

test('startup never advertises a bundled shell for a missing or unmatched entry',async t=>{
  const root=await scratch(t);
  await writeFile(join(root,'index.html'),'<html></html>');
  await assert.rejects(packageStartup(root),/Missing versioned Atlas entry/);
  await writeFile(join(root,'index.html'),'<script type="module" src="app.mjs?v=fixture"></script>');
  await writeFile(join(root,'app.mjs'),"export const map = () => import('./imagery-regions.mjs?v=old');");
  await writeFile(join(root,'imagery-regions.mjs'),'export const regions = [];');
  await assert.rejects(packageStartup(root),{name:'AssertionError'});
});
