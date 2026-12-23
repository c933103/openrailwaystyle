import {createHash} from 'node:crypto';
import {copyFile, lstat, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {checkPolarFiles, POLAR_CAPS, polarFiles, promoteCheckedPolar} from './polar-publication.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function statOptional(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function inventory({dir, sha}) {
  if (!/^[\da-f]{40}$/.test(sha)) throw new Error('Invalid pinned polar source SHA');
  return polarDigests(dir);
}

export async function polarDigests(dir) {
  // Check filenames before reading any indexed dependency, and only stage
  // actual named files (not symlinks, extra content or unpublished products).
  const files = new Set();
  if (!(await statOptional(dir))?.isDirectory()) throw new Error('Polar source directory is not a directory');
  for (const cap of POLAR_CAPS) {
    const name = cap + '-index.json';
    if (!(await statOptional(join(dir, name)))?.isFile()) throw new Error('Invalid polar index: ' + name);
    for (const file of polarFiles(cap, JSON.parse(await readFile(join(dir, name), 'utf8')))) {
      if (!/^[a-zA-Z0-9_.-]+$/.test(file)) throw new Error('Invalid polar filename');
      if (files.has(file)) throw new Error('Duplicate polar filename: ' + file);
      if (!(await statOptional(join(dir, file)))?.isFile()) throw new Error('Invalid polar file: ' + file);
      files.add(file);
    }
  }
  const attribution = 'SATELLITE-SOURCES.md';
  const attributionStat = await statOptional(join(dir, attribution));
  if (attributionStat) {
    if (!attributionStat.isFile() || !attributionStat.size) throw new Error('Invalid satellite source note');
    files.add(attribution);
  }
  await checkPolarFiles(dir);
  const entries = {};
  for (const file of [...files].sort()) entries[file] = digest(await readFile(join(dir, file)));
  return entries;
}

export async function stagePolarPages(target, lifecycle, independent, warn = console.warn) {
  let chosen, source, entries;
  if (independent) {
    try {
      entries = await inventory(independent);
      chosen = independent;
      source = 'polar-data';
    } catch (error) { warn('Independent polar generation rejected; using lifecycle fallback: ' + error.message); }
  }
  if (!chosen) {
    if (!(await statOptional(lifecycle.dir))) return null; // polar was historically optional
    entries = await inventory(lifecycle);
    chosen = lifecycle;
    source = 'lifecycle';
  }
  const receipt = {schema: 1, source, commit: chosen.sha, files: entries};
  const staging = await mkdtemp(target + '.staging-');
  try {
    for (const file of Object.keys(entries)) await copyFile(join(chosen.dir, file), join(staging, file));
    await writeFile(join(staging, 'publication.json'), JSON.stringify(receipt) + '\n');
    await promoteCheckedPolar(staging, target);
  } finally { await rm(staging, {recursive: true, force: true}); }
  return receipt;
}

export async function verifyPolarPages(page, dir, fetcher = fetch, wait = delay) {
  const receipt = await statOptional(join(dir, 'publication.json'));
  if (!receipt) {
    if (await statOptional(dir)) throw new Error('Staged polar directory lacks its publication receipt');
    return;
  }
  const names = ['publication.json', ...POLAR_CAPS.flatMap(cap => [cap + '-index.json', cap + '-relief.png', cap + '-features.json'])];
  for (const name of names) {
    const expected = digest(await readFile(join(dir, name)));
    const url = new URL('data/polar/' + name, page.replace(/\/?$/, '/'));
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await fetcher(url, {redirect:'error', signal: AbortSignal.timeout(15_000)});
        if (!response.ok || digest(Buffer.from(await response.arrayBuffer())) !== expected) {
          throw new Error('Deployed polar bytes differ: ' + name);
        }
        break;
      } catch (error) {
        if (attempt === 5) throw error;
        await wait(5_000);
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, a, b, c, d, e] = process.argv.slice(2);
  if (command === 'stage') {
    const receipt = await stagePolarPages(a, {dir:b, sha:c}, d ? {dir:d, sha:e} : null);
    if (receipt) console.log('Staged polar pair from', receipt.source, receipt.commit, Object.keys(receipt.files).length, 'files');
  } else if (command === 'verify') {
    await verifyPolarPages(a, b);
    if (await statOptional(b)) console.log('Verified live polar receipt, both indexes, relief and OSM features');
  } else throw new Error('Expected stage or verify');
}
