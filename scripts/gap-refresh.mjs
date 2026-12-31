// Refresh progress is separate from geographic coverage. A region can have
// a usable dated copy and still have missed the last refresh. Never send
// stored IDs or polygons to Overpass. Select from the new validated plan.
import {isDeepStrictEqual} from 'node:util';
import {GAP_FILTER_HASH} from './extract-filter.mjs';

const HOUR = 3600_000;
const finished = new Set(['fetched', 'empty', 'previously-fetched']);
const incomplete = new Set(['failed', 'skipped', 'not-accepted']);
const generationPattern = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-\d+$/;
function publishedAt(generation) {
  const m = typeof generation === 'string' && generationPattern.exec(generation);
  if (!m) throw Error('Invalid gap refresh generation');
  const date = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`);
  if (!Number.isFinite(+date) || date.toISOString().replace(/[-:]|\.000/g, '') !== generation.split('-')[0]) throw Error('Invalid gap refresh date');
  return +date;
}

export function refreshRecord(index) {
  const r = index?.gapRefresh;
  if (r === undefined) return null; // An index made before progress was recorded.
  if (!r || r.schema !== 1 || typeof r.head !== 'string' || !/^[a-f0-9]{40}$/.test(r.head) ||
      !Array.isArray(r.pending) || r.pending.some(id => typeof id !== 'string' || !id.startsWith('gap/')) ||
      new Set(r.pending).size !== r.pending.length || typeof r.filter !== 'string' ||
      !Number.isSafeInteger(r.retryAfter) || r.retryAfter < 0 ||
      publishedAt(r.cycle) > publishedAt(r.generation) || publishedAt(r.generation) > publishedAt(index.generation))
    throw Error('Invalid gap refresh record');
  if (!r.statuses || Array.isArray(r.statuses) || typeof r.statuses !== 'object' ||
      Object.entries(r.statuses).some(([id, s]) => !id.startsWith('gap/') || !(finished.has(s) || incomplete.has(s))) ||
      !isDeepStrictEqual(Object.keys(r.statuses).filter(id => incomplete.has(r.statuses[id])).sort(), r.pending))
    throw Error('Inconsistent gap refresh progress');
  return r;
}

// A targeted retry cannot move the start of a weekly cycle. A full run
// that actually published its gap outputs counts even if a separate region
// job failed. Keep consulting the last successful run for legacy indexes.
export function gapCycle(index, last) {
  const r = refreshRecord(index);
  return r ? {started:new Date(publishedAt(r.cycle)).toISOString(), sha:r.head} : last;
}

export function gapRetryDue(index, now) {
  const r = refreshRecord(index);
  return !!r && r.filter === GAP_FILTER_HASH && r.pending.length > 0 &&
    now >= Math.max(publishedAt(r.generation) + 6 * HOUR, r.retryAfter);
}

// Only a scheduled turn can retry, never a burst of application pushes.
// If an attempt since this publication produced no successor, leave further
// recovery to the regular weekly refresh. An unavailable history is not a
// licence to retry. A successful partial retry records the smaller backlog.
export function gapRetryInput(index, now, runs) {
  if (!gapRetryDue(index, now)) return null;
  const r = refreshRecord(index);
  if (!Array.isArray(runs) || !runs.length) return null;
  // Newest first. Reject a queued or failed attempt even if the next
  // dispatch was made while the previous publisher was still running.
  for (const run of runs) {
    if (run.event !== 'workflow_dispatch' || run.head_branch !== 'main' ||
        !Number.isFinite(Date.parse(run.created_at))) return null;
    if (/^Geofabrik region extracts: regions /.test(run.display_title || '')) continue;
    if (String(run.id) !== r.generation.split('-')[1] || run.status !== 'completed' ||
        Date.parse(run.created_at) > publishedAt(r.generation)) return null;
    return 'gaps_only=true gap_retry=' + r.generation;
  }
  return null;
}

export function retryTiles(tiles, index, retry, now = Date.now()) {
  const r = refreshRecord(index);
  if (r && r.retryAfter > now) throw Error('Gap requests paused by Retry-After');
  if (!retry) return tiles;
  if (r?.generation !== retry || !gapRetryDue(index, now)) throw Error('Gap retry is stale or not due');
  const pending = new Set(r.pending);
  return tiles.filter(tile => {
    const id = 'gap/' + tile.key;
    return pending.has(id) || !finished.has(r.statuses[id]) || index.regions[id]?.filter !== GAP_FILTER_HASH ||
      !isDeepStrictEqual(index.polygons?.[id], tile.polygon);
  });
}

// Only the publisher can say whether a downloaded file really passed the
// filter, date and checksum checks. A zero count is still a completed query.
export function recordGapRefresh({index, outcomes}, previous, tiles, outputs, {head, retry, now}) {
  const planned = tiles.map(t => 'gap/' + t.key);
  const selected = new Set(retryTiles(tiles, previous, retry, now).map(t => 'gap/' + t.key));
  const decisions = new Map(outcomes.map(o => [o.region, o.outcome]));
  const failures = new Map(outputs.filter(o => o.failed).map(o => [o.failed.region, o.failed]));
  const statuses = {};
  let retryAfter = 0;
  for (const {manifest, failed} of outputs) {
    const result = manifest ?? failed;
    if (selected.has(result?.region) && Number.isSafeInteger(result.retryAfter)) retryAfter = Math.max(retryAfter, result.retryAfter);
  }
  const pending = [];
  for (const id of planned) {
    const failure = failures.get(id);
    const current = index.regions[id];
    if (!selected.has(id) && (failure || decisions.get(id) !== 'kept')) throw Error('Unexpected gap retry output');
    if (decisions.get(id) === 'updated') {
      const c = current.counts;
      statuses[id] = c?.nodes === 0 && c.ways === 0 && c.relations === 0 ? 'empty' : 'fetched';
    } else if (!selected.has(id)) {
      statuses[id] = 'previously-fetched';
    } else {
      pending.push(id);
      statuses[id] = failure ? failure.skipped ? 'skipped' : 'failed' : 'not-accepted';
    }
  }
  const prior = retry ? refreshRecord(previous) : null;
  index.gapRefresh = {schema:1, cycle:prior?.cycle ?? index.generation, head:prior?.head ?? head,
    generation:index.generation, filter:GAP_FILTER_HASH, statuses, pending:pending.sort(), retryAfter};
  return refreshRecord(index);
}

// Every extract built from the same generation should report the same
// refresh history, independently of its spatial coverage and content hash.
export function gapObservations(index) {
  const r = refreshRecord(index);
  if (!r) return undefined;
  return {cycle:r.cycle, generation:r.generation, statuses:r.statuses,
    retained:Object.fromEntries(r.pending.map(id => [id, index.regions[id]?.sourceTimestamp ?? null]))};
}
