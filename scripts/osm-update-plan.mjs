// One scheduler for every Overpass-based dataset (osm-updates.yml). The public
// Overpass server asks regular users not to run several scripts in parallel,
// and GitHub starts scheduled runs hours late or skips them, so separate cron
// lines cannot keep the workflows apart. The scheduler starts the due
// workflows one after another instead.
//
// A dataset is due when its latest successful run on main started before its
// most recent due time, so a run GitHub starts late or
// skips is caught up by the next one instead of being lost. A dataset also
// runs when one of its builder files changed since the commit its last
// successful run used, so no builder change is missed, whenever it was pushed.
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {appendFile, readFile} from 'node:fs/promises';
import {parseConfig, parseFile, settings, SOURCES_FILE} from './data-source.mjs';
import {execFileSync} from 'node:child_process';
import {load as loadExtract} from './extract-release.mjs';
import {gapCycle, gapRetryDue, gapRetryInput, refreshRecord} from './gap-refresh.mjs';

// Order is the run order. `every` runs on each scheduler run (every 6 hours);
// `weekly` on the given UTC weekdays (0 = Sunday) from the given hour;
// `monthly` on the given day of the month from the given hour. `paths` are the
// builder files whose change also starts the dataset (the workflows
// themselves have no push trigger, so a rebuild queues here too). A
// workflow's own file and widely shared files such as styles/map-model.mjs
// (touched by every asset-version bump) are left out on purpose: those
// rebuilds are started by hand.
const STAGES = ['scripts/download-stages.mjs', 'scripts/overpass-errors.mjs', 'scripts/overpass/overpass-errors.mjs'];
const PROVIDER_DATES = ['scripts/retry-after.mjs', 'styles/retry-after.mjs'];
const STAGED_FALLBACK = ['scripts/staged-provider-pause.mjs', 'scripts/overpass/staged-provider-pause.mjs', ...PROVIDER_DATES];
// The railway-ways store's reader and views, which the datasets built from it use.
const RAILWAY_WAYS = ['scripts/build-railway-ways.mjs', 'scripts/railway-ways.mjs'];
export const OSM_UPDATES = Object.freeze([
  {id:'lifecycle', workflow:'snapshot.yml', due:{weekly:[1,5], hour:3},
    paths:[...PROVIDER_DATES, 'scripts/build-snapshot.mjs', 'styles/pbf-utf8.mjs', 'scripts/lifecycle.mjs', 'scripts/snapshot-delta.mjs', 'scripts/overpass-adiff.mjs', 'scripts/overpass/overpass-adiff.mjs',
      'scripts/refresh-snapshot-cache.mjs', 'scripts/build-loading-gauge-list.mjs', 'styles/loading-gauge-list.mjs',
      'scripts/loading-gauge-evidence.mjs', 'scripts/axle-load-lookup.mjs',
      'scripts/build-polar.mjs', 'scripts/polar-fetch.mjs', 'scripts/polar-depth.mjs', 'styles/bathymetry.mjs', 'scripts/polar-contours.mjs',
      'scripts/polar-features.mjs', 'scripts/polar-osm.mjs', 'styles/polar.mjs', 'scripts/pack-snapshot.py']},
  {id:'crossings', workflow:'crossings.yml', due:{weekly:[0], hour:3},
    paths:[...PROVIDER_DATES, 'scripts/crossing-request.mjs', 'scripts/build-crossings.mjs', 'scripts/crossing-data.mjs', 'scripts/crossing-rows.mjs', 'scripts/crossing-checkpoint.mjs', 'styles/pbf-utf8.mjs', 'styles/crossing-tags.mjs']},
  {id:'street-running', workflow:'street-running.yml', due:{weekly:[0], hour:3},
    paths:[...PROVIDER_DATES, 'scripts/build-street-running.mjs', 'scripts/street-running-files.mjs', 'scripts/overpass-adiff.mjs', 'scripts/overpass/overpass-adiff.mjs', 'styles/pbf-utf8.mjs', 'styles/street-running.mjs']},
  {id:'conveying', workflow:'conveying.yml', due:{weekly:[0], hour:3},
    paths:[...PROVIDER_DATES, 'scripts/build-conveying.mjs', 'scripts/conveying-data.mjs', 'scripts/conveying-files.mjs', 'scripts/overpass-adiff.mjs', 'scripts/overpass/overpass-adiff.mjs', 'styles/conveying.mjs']},
  {id:'aerialways', workflow:'aerialways.yml', due:{weekly:[0], hour:3},
    paths:[...PROVIDER_DATES, 'scripts/build-aerialways.mjs', 'scripts/conveying-data.mjs', 'scripts/conveying-files.mjs', 'scripts/overpass-adiff.mjs', 'scripts/overpass/overpass-adiff.mjs', 'styles/conveying.mjs']},
  {id:'heritage', workflow:'heritage.yml', due:{monthly:3, hour:21},
    paths:[...PROVIDER_DATES, 'scripts/build-heritage.mjs', 'scripts/heritage-data.mjs', 'scripts/heritage-files.mjs', 'styles/pbf-utf8.mjs', 'styles/tile-bundles.mjs']},
  {id:'station-points', workflow:'station-points.yml', due:{every:true},
    paths:['scripts/station-overview.mjs', 'scripts/station-point.mjs', 'scripts/station-acquisition.mjs', 'scripts/build-station-snapshot.mjs', 'scripts/overpass-adiff.mjs', 'scripts/overpass/overpass-adiff.mjs', 'styles/tile-bundles.mjs']},
  // One download for branch lines, service routes and power methods
  // (build-railway-ways.mjs), kept as a release; it runs before the datasets
  // built from it, which download on their own only when it cannot be loaded.
  {id:'railway-ways', workflow:'railway-ways.yml', due:{every:true},
    paths:[...STAGED_FALLBACK, ...STAGES, ...RAILWAY_WAYS, 'scripts/railway-ways-release.mjs', 'scripts/overpass-adiff.mjs', 'scripts/overpass/overpass-adiff.mjs', 'scripts/service-routes.mjs', 'scripts/service-selection.mjs', 'scripts/service-line-index.json', 'scripts/service-line-pairs.mjs',
      'scripts/power-method-data.mjs', 'scripts/station-acquisition.mjs']},
  {id:'branch-lines', workflow:'branch-lines.yml', due:{every:true},
    paths:[...STAGED_FALLBACK, ...STAGES, ...RAILWAY_WAYS, 'scripts/railway-ways-branch.mjs', 'scripts/build-branch-lines.mjs', 'scripts/branch-lines.mjs', 'scripts/lifecycle.mjs', 'styles/owner-color.mjs', 'styles/control-evidence.mjs', 'styles/supply-list.mjs', 'styles/pbf-utf8.mjs']},
  {id:'service-routes', workflow:'service-routes.yml', due:{every:true},
    paths:[...STAGED_FALLBACK, ...STAGES, 'scripts/maintain-data-workflows.mjs', 'scripts/timetable-frequency.mjs', 'scripts/timetable-frequency-version.mjs',
      'scripts/timetable-operator-bindings.mjs', 'scripts/timetable-operator-bindings.json', 'scripts/timetable-feed-bindings.mjs', 'scripts/timetable-feed-bindings.json', 'scripts/service-acquisition-trigger.mjs',
      '.github/workflows/service-frequency.yml', 'scripts/frequency_catalogue.py', 'scripts/frequency_regional.py', 'scripts/build-service-routes.mjs', 'scripts/service-routes.mjs', 'scripts/service-selection.mjs', 'scripts/service-line-index.json', 'scripts/service-line-pairs.mjs',
      'scripts/service-geometry.mjs', 'scripts/service-geometry-health.mjs', 'scripts/branch-lines.mjs', 'styles/pbf-utf8.mjs', ...RAILWAY_WAYS]},
  // Energy supplies, means of power delivery and signals. Its builders keep
  // completed region responses and bring each up to date with its changes
  // once a week; the workflow republishes only when the data changed.
  // The first independent polar build is explicit. Do not silently include
  // it in 'all' or scheduled work before a successful acquisition and Pages proof.
  {id:'polar', workflow:'polar-caps.yml', pilot:true, paths:[]},
  {id:'traction', workflow:'traction-facilities.yml', due:{every:true},
    paths:[...PROVIDER_DATES, 'scripts/build-power-facilities.mjs', 'scripts/power-facility-data.mjs', 'scripts/build-power-methods.mjs',
      'scripts/power-method-data.mjs', 'styles/supply-list.mjs', 'scripts/staged-overpass.mjs', 'scripts/overpass/staged-overpass.mjs', 'scripts/overpass-errors.mjs', 'scripts/overpass/overpass-errors.mjs', 'scripts/overpass-adiff.mjs', 'scripts/overpass/overpass-adiff.mjs', 'scripts/osm-geometry.mjs',
      'scripts/build-signals.mjs', 'scripts/signals-data.mjs', 'scripts/crossing-data.mjs', 'scripts/crossing-rows.mjs', 'scripts/electricity-signal-data.mjs',
      'scripts/build-electricity-signals.mjs', 'styles/power-facilities.mjs', 'styles/han-region.mjs', 'styles/pbf-utf8.mjs']},
  // The gap tiles of the extract pipeline (#330): the parts no Geofabrik
  // region covers, from Overpass. A run limited to some regions fetches none,
  // and the monthly scheduled run fetches regions only, so neither counts.
  // A run that fetched no tile fails (acquire-gap-tiles.mjs, nothingFetched),
  // so the next scheduler run tries again; each instance is asked for at most
  // 2 unanswered tiles a run.
  {id:'gap-tiles', workflow:'osm-extract.yml', inputs:{gaps_only:'true'}, due:{weekly:[3], hour:3},
    counts: run => run.event !== 'schedule' && !/^Geofabrik region extracts: regions /.test(run.display_title || ''),
    paths:[...PROVIDER_DATES, 'scripts/gap-refresh.mjs', 'scripts/gap-tiles.mjs', 'scripts/acquire-gap-tiles.mjs', 'scripts/overpass-errors.mjs', 'scripts/overpass/overpass-errors.mjs']},
].map(entry => Object.freeze({...entry, paths:Object.freeze(entry.paths)})));
// Every builder path, for the scheduler's push filter.
export const OSM_UPDATE_PATHS = Object.freeze([...new Set(OSM_UPDATES.flatMap(entry => entry.paths))].sort());

// The most recent due time at or before `now`, or null for every-run datasets.
export function lastDueTime(due, now) {
  if (due.every) return null;
  const at = (date, day) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), day, due.hour);
  if (due.weekly) {
    for (let back = 0; back <= 7; back++) {
      const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - back));
      const time = at(day, day.getUTCDate());
      if (due.weekly.includes(day.getUTCDay()) && time <= now.getTime()) return new Date(time);
    }
    throw new Error('Weekly due time not found');
  }
  if (due.monthly) {
    const thisMonth = at(now, due.monthly);
    if (thisMonth <= now.getTime()) return new Date(thisMonth);
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, due.monthly, due.hour));
  }
  throw new Error('Unknown due rule');
}

// Keep the held Overpass snapshot as a manual fallback; no automatic
// network work is needed once these datasets use independently published extracts.
const EXTRACT_ONLY_AUTOMATIC = new Set(['crossings', 'traction', 'station-points', 'service-routes']);
function skipAutomaticOverpass(id, only, sources) {
  return only === 'due' && EXTRACT_ONLY_AUTOMATIC.has(id) && sources[id]?.source === 'extract';
}

// The normal Service workflow also checks the published timetable revision.
// When acquisition is off, keep only that main-only check in the scheduler.
export function serviceMaintenanceOnly(only, sources) {
  return skipAutomaticOverpass('service-routes', only, sources);
}

// lastRuns: id -> {started: ISO start time, sha: commit} of the latest
// successful run on main (absent when there is none). rebuilt: ids whose
// builder files changed since that commit.
export function dueUpdates(now, lastRuns, {only = 'due', rebuilt = [], sources = {}} = {}) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error('Invalid time');
  if (only !== 'due' && only !== 'all' && !OSM_UPDATES.some(entry => entry.id === only)) throw new Error(`Unknown dataset: ${only}`);
  return OSM_UPDATES.filter(entry => {
    if (entry.pilot) return only === entry.id;
    if (only === 'all') return true;
    if (only !== 'due') return entry.id === only;
    if (skipAutomaticOverpass(entry.id, only, sources)) return false;
    if (rebuilt.includes(entry.id)) return true;
    const dueAt = lastDueTime(entry.due, now);
    if (!dueAt) return true;
    const last = Date.parse(lastRuns[entry.id]?.started ?? '');
    return !Number.isFinite(last) || last < dueAt.getTime();
  }).map(({id, workflow, inputs = {}}) => ({id, workflow, inputs: Object.entries(inputs).map(([k, v]) => `${k}=${v}`).join(' ')}));
}

async function workflowHistory(repo, token, workflow, filter, fetcher) {
  const url = `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/runs?branch=main&${filter}&per_page=30`;
  const response = await fetcher(url, {redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: {authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28'}});
  if (!response.ok) throw new Error(`${workflow}: HTTP ${response.status}`);
  const {workflow_runs: runs} = await response.json();
  if (!Array.isArray(runs)) throw new Error(`${workflow}: invalid run list`);
  return runs;
}

export async function latestRun(repo, token, workflow, {counts = () => true, fetcher = fetch} = {}) {
  const runs = await workflowHistory(repo, token, workflow, 'status=success', fetcher);
  // Any successful run counts, including one started by a builder change on
  // main: it refreshed the data too, so it should not trigger another download.
  // An entry may count only some runs of its workflow (`counts`).
  const run = runs.find(counts);
  return run && {started: run.run_started_at || run.created_at, sha: run.head_sha};
}

// These shared modules also import browser helpers. The snapshot builders
// use their colour palette, bundle format and selection rules. The browser's
// cache key on the helper import cannot affect those outputs.
const browserImports = new Map([
  ['styles/bathymetry.mjs', "import {waitForViewport} from './viewport-settle.mjs?v="],
  ['styles/tile-bundles.mjs', "import {createAssetBudget, createAssetCache, waitForSignal, withAssetDeadline} from './asset-request.mjs?v="],
  ['styles/power-facilities.mjs', "export {createPowerFacilityLoader,readGzipJson} from './power-snapshot.mjs?v="],
]);

// Compare the entire blob. Only an exact leading import following optional
// line comments may lose its version. A string literal, other code or an
// unfamiliar format must never hide a change to a builder.
function withoutBrowserVersion(git, ref, path, prefix) {
  if (!git('ls-tree', ref, '--', path).startsWith('100644 blob ')) return;
  const source = git('cat-file', 'blob', ref + ':' + path);
  if (/[\0\uFFFD\r\u2028\u2029]/.test(source)) return;
  const lines = source.split('\n');
  const first = lines.findIndex(line => !line.startsWith('//'));
  const declaration = lines[first];
  if (!declaration?.startsWith(prefix) || !/^[\w.-]+';$/.test(declaration.slice(prefix.length))) return;
  lines[first] = prefix;
  return lines.join('\n');
}

const runGit = (...args) => execFileSync('git', args, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2_000_000});

// The old commit is fetched alone when the checkout lacks it.
function builderDelta(sha, head, paths, git = runGit) {
  if (!/^[a-f0-9]{40}$/.test(sha || '') || !/^[a-f0-9]{40}$/.test(head || '')) throw new Error('Invalid commit');
  if (sha === head || !paths.length) return 'none';
  try { git('cat-file', '-e', sha + '^{commit}'); }
  catch { git('fetch', '--depth=1', 'origin', sha); }
  const changed = git('diff', '--no-renames', '--name-only', sha, head, '--', ...paths).trim();
  if (!changed) return 'none';
  for (const path of changed.split('\n')) {
    const prefix = browserImports.get(path);
    if (!prefix) return 'builder';
    const old = withoutBrowserVersion(git, sha, path, prefix);
    if (old === undefined || old !== withoutBrowserVersion(git, head, path, prefix)) return 'builder';
  }
  return 'browser';
}

export function builderChanged(sha, head, paths, git) {
  return builderDelta(sha, head, paths, git) === 'builder';
}

function currentCycle(now, last) {
  // The scheduler runs every six hours from 03:23 UTC.
  const period = 6 * 60 * 60 * 1000;
  const anchor = Date.UTC(1970, 0, 1, 3, 23);
  const boundary = now.getTime() - (now.getTime() - anchor) % period;
  return last >= boundary && last <= now.getTime();
}

// Keep the every-run group together. A railway-ways download can change
// the inputs to branch lines and service routes.
export function canSkipVersionPush({now, runs, lastRuns, rebuilt, event, head}, git) {
  if (rebuilt.length || !runs.length || !event || event.after !== head ||
      !/^[a-f0-9]{40}$/.test(event.before) || /^0+$/.test(event.before)) return false;
  for (const {id} of runs) {
    const last = Date.parse(lastRuns[id]?.started);
    if (!OSM_UPDATES.find(entry => entry.id === id)?.due.every ||
        !currentCycle(now, last)) return false;
  }
  try {
    return builderDelta(event.before, head, OSM_UPDATE_PATHS, git) === 'browser';
  } catch {
    // A force push may leave its old tip unavailable. This optional check
    // never substitutes for the required comparisons with successful runs.
    return false;
  }
}

// A previous push may have left a weekly or monthly builder change
// unpublished. Keep that retry, including its inputs, even if this push
// only changed browser versions. Any missed schedule keeps the full plan.
export function versionPushRuns(plan, git) {
  const {now, runs, lastRuns, rebuilt} = plan;
  const retries = runs.filter(({id}) => {
    if (!rebuilt.includes(id)) return false;
    const due = OSM_UPDATES.find(entry => entry.id === id)?.due;
    if (!due || due.every) return false;
    const last = Date.parse(lastRuns[id]?.started);
    return currentCycle(now, last) && last >= lastDueTime(due, now).getTime();
  });
  const rest = {
    ...plan,
    runs: runs.filter(run => !retries.includes(run)),
    rebuilt: rebuilt.filter(id => !retries.some(run => run.id === id)),
  };
  return canSkipVersionPush(rest, git) ? retries : runs;
}

// Leave manual requests and the full weekly/build refresh in place. An
// automatic retry only joins the existing serial queue in its normal slot.
export async function withGapRetry(runs, {index, now, event, only, repo, token, fetcher = fetch}) {
  if (!index || only !== 'due') return runs;
  if (refreshRecord(index)?.retryAfter > +now) return runs.filter(run => run.id !== 'gap-tiles');
  if (event !== 'schedule' || runs.some(run => run.id === 'gap-tiles') || !gapRetryDue(index, +now)) return runs;
  const {id, workflow} = OSM_UPDATES.find(entry => entry.id === 'gap-tiles');
  const recent = await workflowHistory(repo, token, workflow, 'event=workflow_dispatch', fetcher);
  const inputs = gapRetryInput(index, +now, recent);
  return inputs ? [...runs, {id, workflow, inputs}] : runs;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {GITHUB_REPOSITORY: repo, GH_TOKEN: token, GITHUB_OUTPUT: output, GITHUB_SHA: head} = process.env;
  const only = process.env.DATASET || 'due';
  if (!repo || !token || !output || !head) throw new Error('Missing repository, token, commit or output');
  const sources = settings(parseFile(await readFile(SOURCES_FILE, 'utf8')), parseConfig(process.env.DATA_SOURCES));
  const lastRuns = {}, rebuilt = [];
  const event = process.env.GITHUB_EVENT_NAME;
  let index;
  for (const entry of OSM_UPDATES) {
    if ((entry.pilot && only !== entry.id) || skipAutomaticOverpass(entry.id, only, sources)) continue;
    lastRuns[entry.id] = await latestRun(repo, token, entry.workflow, entry.counts ? {counts: entry.counts} : {});
    if (entry.id === 'gap-tiles' && only === 'due' && event) {
      try {
        const selected = loadExtract()?.index;
        lastRuns[entry.id] = gapCycle(selected, lastRuns[entry.id]);
        index = selected;
      } catch {
        console.warn('::warning::Cannot check published gap progress. Using the regular schedule only.');
      }
    }
    if (lastRuns[entry.id] && builderChanged(lastRuns[entry.id].sha, head, entry.paths)) rebuilt.push(entry.id);
  }
  const now = new Date();
  let runs = dueUpdates(now, lastRuns, {only, rebuilt, sources});
  try {
    runs = await withGapRetry(runs, {index, now, only, event, repo, token});
  } catch {
    console.warn('::warning::Cannot confirm the last gap attempt. No extra gap requests scheduled.');
  }
  if (only === 'due' && process.env.GITHUB_EVENT_NAME === 'push' && process.env.GITHUB_EVENT_PATH) {
    // An unavailable push payload leaves the normal catch-up plan intact.
    const event = await readFile(process.env.GITHUB_EVENT_PATH, 'utf8').then(JSON.parse).catch(() => null);
    const kept = versionPushRuns({now, runs, lastRuns, rebuilt, event, head});
    if (kept.length < runs.length) {
      console.log('Only browser import versions changed. Skipping datasets already current for this cycle.');
      runs = kept;
    }
  }
  for (const entry of OSM_UPDATES) {
    if (entry.pilot && only !== entry.id) continue;
    if (skipAutomaticOverpass(entry.id, only, sources)) {
      console.log(`${entry.id}: automatic Overpass refresh disabled by extract selection`);
      continue;
    }
    const last = lastRuns[entry.id];
    console.log(`${entry.id}: last success ${last ? `${last.started} at ${last.sha.slice(0, 9)}` : 'none'}${rebuilt.includes(entry.id) ? ', builder changed since' : ''}; ${runs.some(r => r.id === entry.id) ? 'run' : 'not due'}`);
  }
  await appendFile(output, `runs=${JSON.stringify(runs)}\nservice_maintenance=${serviceMaintenanceOnly(only, sources)}\n`);
}
