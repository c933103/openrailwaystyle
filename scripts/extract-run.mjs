// The two ends of an extract run (`.github/workflows/osm-extract.yml`, #330
// B2): the job matrix from a region plan, and the report of what the jobs
// measured.
//   node scripts/extract-run.mjs matrix <plan.json> [index.json]
//     writes `matrix=` and `count=` to $GITHUB_OUTPUT (or prints them);
//     refuses a plan that is not valid, has a region over the limit, more
//     regions than one matrix holds, or more bytes than one run may download.
//     With the working copies' index (scripts/extract-release.mjs), each
//     region that has one carries what its job checks against: `previous`.
//   node scripts/extract-run.mjs report <plan.json> <directory of extract.json files>
//     prints a Markdown report; regions without a manifest are listed as
//     not measured.
//   PLANNED_MATRIX=<matrix> node scripts/extract-run.mjs retries <directory>
//     writes `matrix=` and `count=` for the regions whose jobs never got a
//     connection (their region.json files in the directory), to retry once.
import {existsSync} from 'node:fs';
import {appendFile, readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {checkRegion} from './acquire-region-extract.mjs';

// GitHub runs at most 256 jobs from one matrix.
export const MAX_JOBS = 256;
// What one run may download from Geofabrik: the measured plan is 77.6 GiB
// (#330), the eight continent files about 80 GiB.
export const MAX_RUN_BYTES = 100 * 1024 ** 3;

// An artifact name cannot hold `/`; `--` never occurs in a Geofabrik id.
export const regionKey = id => id.replaceAll('/', '--');

// What an extract job needs of a region's working copy: whether the source
// file is the same (skip it), and what a new one must not fall below.
export const previousEntry = entry => entry && {sourceMd5: entry.sourceMd5, pbfBytes: entry.pbfBytes, filter: entry.filter,
  sourceTimestamp: entry.sourceTimestamp, counts: entry.counts};

// Only exact plan IDs are accepted. A missing ID cannot expand the scope.
export function parseRegionSelection(input = '', gapsOnly = false) {
  if (typeof input !== 'string') throw new Error('Region selection must be text');
  const ids = input === '' ? [] : input.split(',').map(id => id.trim());
  if (ids.some(id => !/^[a-z0-9]+(?:[-/][a-z0-9]+)*$/.test(id))) throw new Error('Use comma-separated region IDs');
  if (new Set(ids).size !== ids.length) throw new Error('A region ID is repeated');
  if (ids.length && gapsOnly) throw new Error('region_ids and gaps_only cannot be combined');
  return ids;
}

export function extractMatrix(plan, {maxJobs = MAX_JOBS, maxRunBytes = MAX_RUN_BYTES, index = null, regionIds = []} = {}) {
  if (plan?.valid !== true) throw new Error(`The region plan is not valid: ${(plan?.problems || ['no plan']).join('; ')}`);
  const all = plan.regions;
  if (!Array.isArray(all) || !all.length) throw new Error('The region plan has no regions');
  const planIds = new Set(all.map(region => region.id));
  if (planIds.size !== all.length) throw new Error('Two regions share an id');
  if (!Array.isArray(regionIds) || new Set(regionIds).size !== regionIds.length) throw new Error('Invalid region selection');
  const selected = new Set(regionIds);
  if (regionIds.length) {
    const unknown = regionIds.filter(id => !planIds.has(id));
    if (unknown.length) throw new Error(`Region not in the current plan: ${unknown.join(', ')}`);
    const current = Object.keys(index?.regions ?? {}).filter(id => !id.startsWith('gap/'));
    // The full path handles membership changes and first-time publication.
    if (current.length !== planIds.size || current.some(id => !planIds.has(id))) {
      throw new Error('Selective refresh requires a working copy for every current region and no plan membership change');
    }
  }
  const regions = selected.size ? all.filter(region => selected.has(region.id)) : all;
  const over = regions.filter(region => region.oversized || region.bytes > plan.maxBytes);
  if (over.length) throw new Error(`Regions over the limit: ${over.map(region => region.id).join(', ')}`);
  if (regions.length > maxJobs) throw new Error(`${regions.length} regions; one run holds ${maxJobs}`);
  const entries = regions.map(region => {
    const entry = {...checkRegion({...region, sourceDate: plan.sourceDate}), key: regionKey(region.id)};
    const previous = previousEntry(index?.regions?.[region.id]);
    return previous ? {...entry, previous} : entry;
  });
  if (new Set(entries.map(entry => entry.key)).size !== entries.length) throw new Error('Two regions share an id');
  const total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  if (total > maxRunBytes) throw new Error(`The plan downloads ${total} bytes; one run may download ${maxRunBytes}`);
  // Largest first: the longest jobs start while both parallel slots are free.
  return entries.sort((a, b) => b.bytes - a.bytes || a.id.localeCompare(b.id));
}

// The regions to try once more, on new runners: each job whose request never
// got a connection hands over its own matrix entry (osm-extract.yml,
// `refused-<key>`). Only entries planned in this run, unchanged, are taken.
export function retryMatrix(planned, refused) {
  if (!Array.isArray(planned) || !Array.isArray(refused)) throw new Error('Invalid retry input');
  const byKey = new Map(planned.map(entry => [entry?.key, entry]));
  const entries = new Map();
  for (const entry of refused) {
    const match = byKey.get(entry?.key);
    if (!match || !isDeepStrictEqual(match, entry)) throw new Error(`Not a region of this run's matrix: ${JSON.stringify(entry?.id)}`);
    entries.set(match.key, match);
  }
  return [...entries.values()].sort((a, b) => b.bytes - a.bytes || a.id.localeCompare(b.id));
}

const GiB = 1024 ** 3, MiB = 1024 ** 2;
export function extractReport(plan, manifests) {
  const byId = new Map(manifests.map(manifest => [manifest.region, manifest]));
  // A region whose source file had not changed since its working copy was
  // checked, not downloaded.
  const unchanged = plan.regions.filter(region => byId.get(region.id)?.unchanged).map(region => region.id);
  const measured = plan.regions.filter(region => byId.has(region.id) && !byId.get(region.id).unchanged).map(region => byId.get(region.id));
  const missing = plan.regions.filter(region => !byId.has(region.id)).map(region => region.id);
  const sum = key => measured.reduce((total, manifest) => total + manifest[key], 0);
  const raw = sum('pbfBytes'), filtered = sum('filteredBytes');
  const slowest = measured.reduce((max, m) => Math.max(max, m.downloadSeconds + m.filterSeconds), 0);
  const leastFree = measured.reduce((min, m) => Math.min(min, m.freeBytesBefore), Infinity);
  const lines = [
    '# Extract measurement', '',
    `- Source date: ${plan.sourceDate}`,
    `- Regions measured: ${measured.length} of ${plan.regions.length}${unchanged.length ? `; unchanged since the working copy, not downloaded: ${unchanged.length}` : ''}${missing.length ? `; not measured: ${missing.join(', ')}` : ''}`,
    `- Downloaded: ${(raw / GiB).toFixed(2)} GiB; filtered: ${(filtered / GiB).toFixed(3)} GiB (${raw ? (100 * filtered / raw).toFixed(2) : '—'}% of the download)`,
    `- Objects kept: ${sum2(measured, 'nodes')} nodes, ${sum2(measured, 'ways')} ways, ${sum2(measured, 'relations')} relations`,
    `- Slowest region (download and filter): ${Math.round(slowest)} s; least free disk before a download: ${Number.isFinite(leastFree) ? (leastFree / GiB).toFixed(1) : '—'} GiB`,
    `- Filter: ${[...new Set(measured.map(m => m.filter))].join(', ') || '—'}`,
    '', '| Region | Download GiB | Filtered MiB | Kept | Nodes | Ways | Relations | Download s | Filter s | OSM time |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
    ...measured.sort((a, b) => b.pbfBytes - a.pbfBytes).map(m => `| ${m.region} | ${(m.pbfBytes / GiB).toFixed(2)} | ${(m.filteredBytes / MiB).toFixed(1)} | ${(100 * m.filteredBytes / m.pbfBytes).toFixed(2)}% | ${m.counts.nodes} | ${m.counts.ways} | ${m.counts.relations} | ${Math.round(m.downloadSeconds)} | ${Math.round(m.filterSeconds)} | ${m.sourceTimestamp} |`),
  ];
  return {markdown: `${lines.join('\n')}\n`, measured: measured.length, unchanged, missing};
}
const sum2 = (manifests, key) => manifests.reduce((total, m) => total + m.counts[key], 0);

async function manifestsIn(dir) {
  const found = [];
  for (const entry of await readdir(dir, {withFileTypes: true, recursive: true})) {
    if (entry.isFile() && entry.name === 'extract.json') found.push(JSON.parse(await readFile(join(entry.parentPath ?? entry.path, entry.name), 'utf8')));
  }
  return found;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [command, planFile, dir] = process.argv.slice(2);
  if (command === 'retries') {
    // planFile here is the directory of the refused jobs' region.json files;
    // PLANNED_MATRIX is this run's matrix output.
    const refused = [];
    if (existsSync(planFile)) for (const entry of await readdir(planFile, {withFileTypes: true, recursive: true})) {
      if (entry.isFile() && entry.name === 'region.json') refused.push(JSON.parse(await readFile(join(entry.parentPath ?? entry.path, entry.name), 'utf8')));
    }
    const entries = retryMatrix(JSON.parse(process.env.PLANNED_MATRIX || 'null'), refused);
    const output = `matrix=${JSON.stringify(entries)}\ncount=${entries.length}\n`;
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, output); else process.stdout.write(output);
    console.log(`${entries.length} regions to retry on new runners${entries.length ? `: ${entries.map(e => e.id).join(', ')}` : ''}`);
    process.exit(0);
  }
  const plan = JSON.parse(await readFile(planFile, 'utf8'));
  if (command === 'matrix') {
    // The index is optional: none on the first run.
    const index = dir && existsSync(dir) ? JSON.parse(await readFile(dir, 'utf8')) : null;
    const regionIds = parseRegionSelection(process.env.EXTRACT_REGION_IDS, process.env.EXTRACT_GAPS_ONLY === 'true');
    const entries = extractMatrix(plan, {index, regionIds});
    const output = `matrix=${JSON.stringify(entries)}\ncount=${entries.length}\n`;
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, output); else process.stdout.write(output);
    console.log(`${entries.length} regions, ${(entries.reduce((sum, e) => sum + e.bytes, 0) / GiB).toFixed(2)} GiB`);
  } else if (command === 'report') {
    const {markdown} = extractReport(plan, await manifestsIn(dir));
    process.stdout.write(markdown);
  } else {
    throw new Error('Usage: extract-run.mjs matrix <plan.json> [index.json] | report <plan.json> <directory> | retries <directory>');
  }
}
