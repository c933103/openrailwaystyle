// The date of each dataset the site deploys, for the Help panel (#330, B7:
// the site runs on old data when upstreams are unavailable, and says how old
// it is). Run by site.yml once the data is assembled:
//   node scripts/data-ages.mjs styles
// It reads each dataset's manifest and writes styles/data/data-ages.json:
//   {schema, generated, staleAfterDays, datasets: [{id, label, date, field, stale}]}
// The date is the oldest the manifest vouches for: the OpenStreetMap database
// time (osmBase), the oldest source file (oldestSource), or the start of a
// download cycle that fetches regions over weeks (started); otherwise the
// time the snapshot was last updated or built. The data is at least that old. A missing manifest is listed with date null, never guessed.
// Old data is never refused here: `stale` only marks a dataset older than
// STALE_AFTER_DAYS so the page can say so.
import {readFile, writeFile, appendFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

export const STALE_AFTER_DAYS = 90;
export const DATASETS = [
  {id: 'lifecycle', label: 'Planned, construction and former lines', manifest: 'data/manifest.json'},
  {id: 'level-crossings', label: 'Level crossings', manifest: 'data/level-crossings/manifest.json'},
  {id: 'branch-lines', label: 'Branch and metro lines', manifest: 'data/branch-lines/manifest.json'},
  {id: 'service-routes', label: 'Urban rail services', manifest: 'data/service-routes/manifest.json'},
  {id: 'street-running', label: 'Street running', manifest: 'data/street-running/manifest.json'},
  {id: 'conveying', label: 'Escalators, moving walkways and elevators', manifest: 'data/conveying/manifest.json'},
  {id: 'aerialways', label: 'Aerial cableways and lifts', manifest: 'data/aerialways/manifest.json'},
  {id: 'heritage', label: 'Historic areas', manifest: 'data/heritage/manifest.json'},
  {id: 'axle-load', label: 'Axle loads', manifest: 'data/axle-load.json'},
  {id: 'energy-network', label: 'Civil energy network', manifest: 'data/energy-network/manifest.json'},
  {id: 'power-methods', label: 'Conductor rails and railway charging', manifest: 'data/traction/power/methods-manifest.json'},
  {id: 'electricity-signals', label: 'Electrification signals', manifest: 'data/traction/power/electricity-signals-manifest.json'},
  {id: 'power', label: 'Railway energy supplies', manifest: 'data/traction/power/manifest.json'},
  {id: 'signals', label: 'Railway signals', manifest: 'data/traction/signals/manifest.json'},
  {id: 'station-points', label: 'Station points', manifest: 'data/station-points/manifest.json'},
  {id: 'mainline-reference', label: 'Railway reference lines', manifest: 'data/mainline-reference/manifest.json'},
];
// Most specific first: the OSM data times, then build times.
const FIELDS = ['osmBase', 'oldestSource', 'coverage.timestamp', 'checkedThrough', 'started', 'stages.completed', 'updated', 'generated', 'built'];

function regionalDates(manifest) {
  const stages = Array.isArray(manifest?.stages) ? manifest.stages : [];
  const dates = [], notes = [];
  let refreshing = 0;
  for (const stage of stages) {
    const time = typeof stage?.completed === 'string' ? Date.parse(stage.completed) : NaN;
    if (!Number.isFinite(time)) continue;
    dates.push(time);
    if (stage.inProgress === true) refreshing++;
  }
  const missing = stages.length - dates.length;
  if (missing) notes.push(`${missing} stage${missing === 1 ? '' : 's'} without a completion date`);
  if (refreshing) notes.push(`${refreshing} refresh${refreshing === 1 ? '' : 'es'} in progress`);
  const coverage = Array.isArray(manifest?.coverage) ? manifest.coverage : [];
  const timestamps = coverage.flatMap(region => {
    const time = typeof region?.timestamp === 'string' ? Date.parse(region.timestamp) : NaN;
    return Number.isFinite(time) ? [time] : [];
  });
  const undated = coverage.length - timestamps.length;
  if (undated) notes.push(`${undated} region${undated === 1 ? '' : 's'} without a source date`);
  const earliest = times => times.length ? new Date(Math.min(...times)).toISOString() : null;
  return {'stages.completed': earliest(dates), 'coverage.timestamp': earliest(timestamps), notes};
}

export function datasetDate(manifest, regional = regionalDates(manifest)) {
  for (const field of FIELDS) {
    const value = Object.hasOwn(regional, field) ? regional[field] : manifest?.[field];
    if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return {date: new Date(Date.parse(value)).toISOString(), field};
  }
  return {date: null, field: null};
}

export async function dataAges(root, {now = new Date(), read = path => readFile(path, 'utf8')} = {}) {
  const datasets = [];
  for (const {id, label, manifest} of DATASETS) {
    let parsed = null;
    try { parsed = JSON.parse(await read(join(root, manifest))); }
    catch (error) { if (error.code !== 'ENOENT') throw new Error(`${manifest}: ${error.message}`); }
    const regional = regionalDates(parsed);
    const {date, field} = datasetDate(parsed, regional);
    const notes = regional.notes;
    if (field === 'stages.completed') notes.unshift('oldest stage completion');
    else if (notes.length && ['generated', 'built'].includes(field)) notes.unshift('build date');
    if (id === 'heritage' && parsed?.geometryCoverage) {
      const {waysWithoutArea, relationsWithoutArea, flaggedAreas} = parsed.geometryCoverage;
      const missing = waysWithoutArea + relationsWithoutArea;
      if (Number.isSafeInteger(missing) && missing > 0) notes.push(`${missing} object${missing === 1 ? '' : 's'} without an area`);
      if (Number.isSafeInteger(flaggedAreas) && flaggedAreas > 0) notes.push(`${flaggedAreas} area${flaggedAreas === 1 ? '' : 's'} with boundary warnings`);
    } else if (id === 'heritage' && Number.isSafeInteger(parsed?.unassignedInnerRings) && parsed.unassignedInnerRings > 0) {
      const count = parsed.unassignedInnerRings;
      notes.push(`${count} unassigned inner ring${count === 1 ? '' : 's'}`);
    }
    if (id === 'level-crossings') {
      // changesSince is the start of the attempted update, not its result.
      const count = Array.isArray(parsed?.deferredRegions) ? parsed.deferredRegions.length : 0;
      if (field === 'checkedThrough') notes.push('oldest update watermark');
      if (count && field === 'generated') notes.push('build date');
      if (count) notes.push(`${count} regional update${count === 1 ? '' : 's'} deferred`);
      const subset = parsed?.tramCrossings;
      if (parsed && !['road','pedestrian'].every(k => Number.isSafeInteger(subset?.[k]) &&
          subset[k] >= 0 && Number.isSafeInteger(parsed[k]) && subset[k] <= parsed[k])) {
        notes.push('tram-specific coverage unverified');
      }
    }
    const display = notes.length ? `${label} (${notes.join(', ')})` : label;
    datasets.push({id, label: display, date, field, stale: date !== null && now - Date.parse(date) > STALE_AFTER_DAYS * 86400_000});
  }
  return {schema: 1, generated: now.toISOString(), staleAfterDays: STALE_AFTER_DAYS, datasets};
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const root = process.argv[2] || 'styles';
  const ages = await dataAges(root);
  await writeFile(join(root, 'data/data-ages.json'), `${JSON.stringify(ages, null, 1)}\n`);
  const lines = ['| Dataset | Date | Field | Older than ' + STALE_AFTER_DAYS + ' days |', '| --- | --- | --- | --- |',
    ...ages.datasets.map(d => `| ${d.label} | ${d.date ?? 'no date'} | ${d.field ?? '—'} | ${d.stale ? 'yes' : 'no'} |`)];
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `## Data dates\n\n${lines.join('\n')}\n`);
  // Old data is a warning, never a failed build.
  for (const d of ages.datasets.filter(d => d.stale)) console.log(`::warning::${d.label} data is from ${d.date}, more than ${STALE_AFTER_DAYS} days old`);
}
