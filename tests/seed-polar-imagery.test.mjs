import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {POLAR_CAPS, polarFiles} from '../scripts/polar-publication.mjs';
import {POLAR_SATELLITE} from '../scripts/polar-satellite.mjs';
import {seedPolarImagery} from '../scripts/seed-polar-imagery.mjs';

// Minimal JPEG envelope for the builder's existing coarse dimension check.
const jpeg = Buffer.from([255,216,255,192,0,8,8,4,0,4,0,1,255,217]);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function fixture(t, {south=true, badProjection=false, badBytes=false}={}) {
  const root = await mkdtemp(join(tmpdir(),'polar-imagery-')), pair = join(root,'pair'), cache = join(root,'cache');
  t.after(() => rm(root,{recursive:true,force:true}));
  await mkdir(pair); await mkdir(cache);
  for (const cap of POLAR_CAPS) {
    const index = {cap, units:{metric:[{tiles:[]}], imperial:[{tiles:[]}]}, carto:{tiles:[]}};
    if (cap === 'north' || south) index.satellite = {
      ...POLAR_SATELLITE,
      projection: cap === 'north' ? 'EPSG:3413' : badProjection ? 'EPSG:3857' : 'EPSG:3031',
      sha256: hash(jpeg)
    };
    for (const file of polarFiles(cap,index)) await writeFile(join(pair,file),
      file.endsWith('-index.json') ? JSON.stringify(index) :
      file.endsWith('.jpg') ? cap === 'south' && badBytes ? 'broken JPEG' : jpeg : 'fixture');
    await writeFile(join(cache,`polar-blue-marble-v1-${cap}.jpg`),'wrong cached bytes');
  }
  return {pair,cache};
}

test('seed both exact published images in place of unbound cached imagery', async t => {
  const {pair,cache} = await fixture(t);
  const raw = join(cache,'polar-dem-north.txt');
  await writeFile(raw,'do not disturb this NOAA cache');
  assert.deepEqual(await seedPolarImagery(pair,cache), ['north','south']);
  assert.deepEqual(await readFile(join(cache,'polar-blue-marble-v1-north.jpg')), jpeg);
  assert.deepEqual(await readFile(join(cache,'polar-blue-marble-v1-south.jpg')), jpeg);
  assert.equal(await readFile(raw,'utf8'), 'do not disturb this NOAA cache');
});

test('wrong projection, invalid bytes and incomplete pair cannot change either cache image', async t => {
  for (const fault of ['badProjection', 'badBytes', 'missing', 'noImage']) {
    const {pair,cache} = await fixture(t,{south:fault !== 'noImage',[fault]:true});
    if (fault === 'missing') await rm(join(pair,'south-relief.png'));
    await assert.rejects(seedPolarImagery(pair,cache), /provenance|SHA-256|lack|requires published imagery/);
    for (const cap of POLAR_CAPS) {
      assert.equal(await readFile(join(cache,`polar-blue-marble-v1-${cap}.jpg`),'utf8'), 'wrong cached bytes');
    }
  }
});
