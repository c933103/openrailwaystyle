// Maintenance build only: visitors never query Overpass. Keeps the worldwide
// table of urban rail services (service-data branch) and writes its tiles.
//
// One region stage per run, least recently attempted first (Japan initially), each run
// capped at BUDGET_BYTES of downloads and every run six hours apart
// (service-routes.yml), so the volume, with the branch lines' (which share
// the server), stays within the public Overpass server's guidance (under
// about 1 GB and 10,000 requests a day). A stage
// larger than one run's budget continues in the next run. Once every stage is
// in, each run refreshes the stage checked longest ago if it is older than
// REFRESH_DAYS, which also removes deleted and retagged routes.
import {responseChunks} from './response-chunks.mjs';
import {createStagedProviderPause} from './staged-provider-pause.mjs';
import {mkdir, readFile, writeFile, rm, appendFile} from 'node:fs/promises';
import {join} from 'node:path';
import {selectionDescription, selectionSummary, selectionVersion} from './service-selection.mjs';
import {STAGES, quarters} from './branch-lines.mjs';
import {MIN_ZOOM, MAX_ZOOM, migrateServiceDownloads, retireServiceEurope, addResult, geometrySummary, commitStage, discardStage, partQuery, routeStages, routeView, stageChange, suspiciousChange, toTable} from './service-routes.mjs';
import {createHash} from 'node:crypto';
import {readServiceTable, writeServiceFiles} from './service-routes-files.mjs';
import {stageGeometryHealth, refreshRelationDependencyHealth} from './service-geometry-health.mjs';

import {selectDownloadStage, startStagePass, recordStageRegion, finishStagePass, dropStalePass} from './download-stages.mjs';
import {describeOverpassError, workflowWarning} from './overpass-errors.mjs';

const api = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
const previous = process.env.PREVIOUS_DATA;
const out = new URL('../service-data/', import.meta.url);
const RUN_BUDGET = Number(process.env.BUDGET_BYTES || 50_000_000);
// Downloads over any 24 hours, scheduled and manual runs together.
// With the branch lines' 900 MB, within the public server's guidance of
// about 1 GB a day (both use it).
const DAY_BUDGET = Number(process.env.DAY_BUDGET_BYTES || 100_000_000);
const REFRESH_DAYS = Number(process.env.REFRESH_DAYS || 14);
// Each pause plus the next five-minute request must fit this acquisition
// window, leaving the rest of the existing 150-minute job for publication.
const TIME_BUDGET_MS = Number(process.env.TIME_BUDGET_MINUTES || 100) * 60000;
const started = performance.now();
const providerPause = createStagedProviderPause({budgetMs: TIME_BUDGET_MS});
const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
let downloaded = 0, requests = 0;

let table = {routes: new Map(), ways: new Map()}, state = {stages: {}};
if (previous) {
  try {
    table = await readServiceTable(await readFile(join(previous, 'service-routes.ndjson.gz')));
    state = JSON.parse(await readFile(join(previous, 'state.json'), 'utf8'));
  } catch (error) {
    // A published snapshot that cannot be read must not be replaced by a
    // fresh first stage (which would drop every other region's routes).
    throw new Error(`The previous snapshot could not be read: ${error.message}`);
  }
}

const VERSION = 1;
if (state.version !== VERSION) {
  for (const s of Object.values(state.stages)) Object.assign(s, {completed: null, pending: null, seen: []});
  state.version = VERSION;
}
migrateServiceDownloads(state, table);
const info = name => (state.stages[name] ||= {completed: null, pending: null, seen: []});
// A complete stage: what its pass found replaces its part of the table.
function completeStage(stage, current) {
  // A complete stage: what it found replaces its part, so routes and
  // memberships it no longer found go (other stages' parts stay). A refresh
  // that would remove over a fifth of the stage's items points to an
  // incomplete response: it is dropped whole, the previous part stays, and
  // the stage is tried again at its next refresh (the run's downloads are
  // still recorded).
  const observed = stageGeometryHealth(table, stage.name, {pending: true});
  const change = stageChange(table, stage.name), {stale, total} = change;
  const suspicious = Boolean(current.completed || current.previousCompleted) && suspiciousChange(change);
  if (suspicious) { console.warn(`Refresh of ${stage.name} would remove ${stale} of ${total} items; keeping the previous data`); discardStage(table, stage.name); }
  else {
    commitStage(table, stage.name);
    current.selection = current.pendingSelection || null;
  }
  delete current.pendingSelection;
  // Acquisition finished, but source gaps/conflicts are not a fully covered
  // refresh. Keep a bounded, persisted repair record; retry on the existing
  // stage refresh cadence, without increasing the public-server budgets.
  const health = stageGeometryHealth(table, stage.name);
  if (observed.status !== 'complete' || suspicious) health.status = 'incomplete';
  const sourceIncomplete = suspicious || observed.status !== 'complete' || health.sourceStatus !== 'complete';
  const sourceOutcome = {status: sourceIncomplete ? 'incomplete' : 'complete', retry: sourceIncomplete ? 'next-stage-refresh' : null,
    lastFailure: suspicious ? 'membership-refresh-rejected' : observed.counts.unknown || observed.relationCounts.unknown ? 'unverified-source'
      : [observed, health].some(item => item.relationCounts.partial + item.relationCounts.conflict + item.relationCounts.unknown) ? 'unresolved-source-relations'
        : sourceIncomplete ? 'unresolved-source-geometry' : null};
  const relationProblem = [observed, health].some(item => item.relationCounts.partial + item.relationCounts.conflict + item.relationCounts.unknown);
  current.geometry = {...health, sourceOutcome, observed, observedUnknown: observed.counts.unknown, observedUnknownRelations: observed.relationCounts.unknown, checked: now,
    lastFailure: suspicious ? 'membership-refresh-rejected' : observed.counts.unknown || observed.relationCounts.unknown ? 'unverified-source' : relationProblem ? 'unresolved-source-relations' : health.status === 'incomplete' ? 'unresolved-source-geometry' : null, attempts: (current.geometry?.attempts || 0) + 1,
    retry: health.status === 'complete' ? null : 'next-stage-refresh'};
  const declarations = [...table.routes.values()].filter(r => routeStages(r).includes(stage.name));
  const routes = declarations.filter(r => routeView(r).active !== false).length, retainedRelations = declarations.length;
  finishStagePass(current, stage);
  Object.assign(current, {completed: now, previousCompleted: null, pending: null, seen: [], routes, retainedRelations, kept: suspicious ? stale : 0});
  console.log(`Stage ${stage.name} acquisition complete (${health.status} geometry): ${routes} active routes (${retainedRelations} retained declarations; ${suspicious ? 0 : stale} items removed)`);
}

// Writes the table, its tiles, state and manifest for publication.
// The shared store can have a completed snapshot and a pending refresh at
// the same time. Older store versions labelled partial change passes as
// acquired. Derive progress from both queues, keeping the completed date.
function stageProgress(name, stored) {
  const current = info(name), shared = stored?.[name];
  const inProgress = Boolean(current.pending?.length || shared?.pending?.length || shared?.changePass);
  const attempt = shared?.lastAttempt;
  if (!attempt || !Number.isFinite(Date.parse(attempt.at)) ||
      Date.parse(current.lastAttempt?.at) > Date.parse(attempt.at))
    return {inProgress, lastAttempt: current.lastAttempt || null};
  const status = shared.changePass || shared.pending?.length
    ? attempt.fetchedBoxes > 0 ? 'partial' : 'deferred'
    : attempt.status;
  return {inProgress, lastAttempt: {at: attempt.at, status}};
}
async function publish({run, redeploy, source = api, stored}) {
  retireServiceEurope(state, table);
  refreshRelationDependencyHealth(state, table, now);
  await rm(out, {recursive: true, force: true});
  await mkdir(out, {recursive: true});
  const {tiles, tileBytes} = await writeServiceFiles(out, table);
  await writeFile(new URL('state.json', out), JSON.stringify(state));
  const manifest = {geometry: geometrySummary(table), generated: new Date().toISOString(), routes: [...table.routes.values()].filter(r => routeView(r).active !== false).length, retainedRelations: table.routes.size, ways: table.ways.size, tiles, tileBytes, zooms: [MIN_ZOOM, MAX_ZOOM],
    selection: selectionSummary([...table.routes.values()].map(routeView)),
    stages: STAGES.map(s => ({name: s.name, selection: info(s.name).selection || null, label: s.label, completed: info(s.name).completed, ...stageProgress(s.name, stored), geometry: info(s.name).geometry || null,
      routes: [...table.routes.values()].filter(r => routeStages(r).includes(s.name) && routeView(r).active !== false).length,
      retainedRelations: [...table.routes.values()].filter(r => routeStages(r).includes(s.name)).length})),
    run, source,
    query: 'Regional acquisition. ' + selectionDescription, license: 'ODbL-1.0',
    description: 'OpenStreetMap urban rail services and named passenger lines for the Service view.'};
  await writeFile(new URL('manifest.json', out), JSON.stringify(manifest, null, 2));
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `publish=true\nredeploy=${redeploy}\n`);
  console.log(JSON.stringify({...manifest, stages: undefined, progress: manifest.stages.map(s => `${s.name}:${s.completed ? 'done' : s.inProgress ? 'partial' : '-'}:${s.routes}`).join(' ')}));
}

// Built from the stored railway-ways regions (build-railway-ways.mjs), when
// given, instead of downloading: no Overpass request at all. A stage complete
// in the store not yet taken goes through the same pass and completion as a
// downloaded one.
if (process.env.RAILWAY_WAYS_STORE) {
  const store = process.env.RAILWAY_WAYS_STORE;
  // Loaded only here: the download path needs none of it.
  const [{storedRegions}, {serviceView, railwayWaysQuery}] = await Promise.all([import('./build-railway-ways.mjs'), import('./railway-ways.mjs')]);
  const stored = JSON.parse(await readFile(join(store, 'state.json'), 'utf8')).stages || {};
  const taken = name => stored[name]?.completed && info(name).storeCompleted !== stored[name].completed;
  for (const stage of STAGES.filter(stage => taken(stage.name))) {
    const current = info(stage.name);
    current.started = stored[stage.name].completed;
    current.pendingSelection = selectionVersion;
    discardStage(table, stage.name);
  }
  const applied = [];
  for await (const region of storedRegions(store)) {
    if (!taken(region.stage)) continue;
    // Older and mixed store generations remain usable for their observed
    // memberships. Do not credit them with the wider selection.
    const part = STAGES.find(s => s.name === region.stage)?.parts[region.part];
    if (!part || !Array.isArray(region.box) || region.query !== railwayWaysQuery(part, region.box))
      info(region.stage).pendingSelection = null;
    addResult(table, toTable(serviceView(region.response), {endpoint: 'railway-ways-data', acquired: region.generated, stage: region.stage,
      pass: stored[region.stage].completed, query: createHash('sha256').update(region.query).digest('hex')}), region.stage);
    if (!applied.includes(region.stage)) applied.push(region.stage);
  }
  for (const stage of STAGES.filter(stage => taken(stage.name))) {
    const current = info(stage.name);
    current.pending = [];
    completeStage(stage, current);
    Object.assign(current, {completed: stored[stage.name].completed, storeCompleted: stored[stage.name].completed, source: 'railway-ways'});
  }
  await publish({run: {source: 'railway-ways', stages: applied}, redeploy: applied.length > 0, source: 'railway-ways-data', stored});
  process.exit(0);
}

state.runs = (state.runs || []).filter(run => Date.now() - Date.parse(run.at) < 86400_000);
const lastDay = state.runs.reduce((sum, run) => sum + run.bytes, 0);
const BUDGET_BYTES = Math.min(RUN_BUDGET, DAY_BUDGET - lastDay);
if (BUDGET_BYTES < 10_000_000) {
  console.log(`${lastDay} bytes downloaded in the last 24 hours; waiting for a later run.`);
  process.exit(0);
}
// Resume unfinished stages fairly, retaining each stage's accepted data and queue.
const stage = selectDownloadStage(state, {refreshDays: REFRESH_DAYS});
if (!stage) {
  console.log('Every stage is current; nothing to fetch.');
  process.exit(0);
}
const current = info(stage.name);
// A new pass starts from nothing of its own in progress.
if (dropStalePass(current, stage)) console.log(`Stage ${stage.name}: its layout changed; starting a new pass`);
if (!current.pending?.length) { startStagePass(current, stage); current.pendingSelection = selectionVersion; current.seen = []; current.started = now; discardStage(table, stage.name); }
console.log(`Stage ${stage.name} (${stage.label}): ${current.pending.length} region(s) to fetch`);

const BUDGET = Symbol('budget');
async function overpass(query) {
  let lastFailure;
  for (let attempt = 0; attempt < 5; attempt++) {
    // A complete error body can consume the allowance exactly. Do not wait
    // for or start another request once its bytes have exhausted this run.
    if (downloaded >= BUDGET_BYTES) return BUDGET;
    // A quiet interval between requests, growing after each failure.
    await providerPause.wait(attempt ? 60000 * attempt : requests ? 15000 : 0);
    requests++;
    let failureText;
    try {
      const response = await fetch(api, {method: 'POST', body: new URLSearchParams({data: query}), signal: AbortSignal.timeout(300000),
        headers: {'User-Agent': 'OpenRailwayAtlas-service-routes/1.0 (+https://github.com/c933103/openrailwaystyle)'}});
      providerPause.observe(response);
      // Stop at the remaining allowance, counting every received byte. A fresh
      // region is oversized only if this successful response alone exceeds a
      // full run's allowance. HTTP error bodies, earlier failed-response bytes
      // and a reduced daily balance cannot establish that; defer the same box.
      // After any fetched/split region, also defer until the next eligible run.
      const chunks = [], fresh = fetchedBoxes + splitBoxes === 0;
      let received = 0, over = false;
      for await (const chunk of responseChunks(response)) {
        received += chunk.length; downloaded += chunk.length;
        if (downloaded > BUDGET_BYTES) { over = true; break; }
        chunks.push(chunk);
      }
      if (over) {
        return response.ok && fresh && received > RUN_BUDGET ? null : BUDGET;
      }
      const text = Buffer.concat(chunks).toString();
      if (!response.ok) {
        // Classify the whole diagnostic, while keeping logged errors compact.
        failureText = `HTTP ${response.status}: ${text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')}`;
        throw new Error(failureText.slice(0, 210));
      }
      return toTable(JSON.parse(text), {endpoint: api, acquired: new Date().toISOString(), stage: stage.name, pass: current.started, query: createHash('sha256').update(query).digest('hex')});
    } catch (error) {
      lastFailure = describeOverpassError(error);
      console.warn(`Overpass attempt ${attempt + 1}/5: ${lastFailure}`);
      // Admission failures can also say "Gateway Timeout". Wait on the same
      // box before considering smaller areas, even when the capacity wording
      // follows the shortened log excerpt. Genuine query time/memory limits
      // and incomplete JSON still call for a smaller area (null).
      // Our AbortSignal deadline can expire before the provider executes
      // the query. Its TimeoutError is not evidence for geographic splitting.
      if (error.name === 'TimeoutError') continue;
      const message = failureText || error.message;
      if (/Dispatcher|too busy|rate_limited|HTTP 429|HTTP 503|at capacity|query workers (?:are )?busy|request queue (?:is )?full/i.test(message)) continue;
      if (/timed? ?out|timeout|memory|maxsize|HTTP 504|Unexpected end|JSON/i.test(message)) return null;
    }
  }
  throw new Error(`Overpass stayed unavailable: ${lastFailure}`);
}

let fetchedBoxes = 0, splitBoxes = 0, stopped = null;
while (current.pending.length) {
  if (downloaded >= BUDGET_BYTES) { stopped = `download budget reached (${downloaded} bytes)`; break; }
  if (performance.now() - started > TIME_BUDGET_MS) { stopped = `time budget reached (${Math.round((performance.now() - started) / 60000)} minutes)`; break; }
  const item = current.pending[0], part = stage.parts[item.part];
  let result;
  try { result = await overpass(partQuery(part, item.box)); }
  catch (error) { stopped = error.message; break; }
  if (result === BUDGET) { stopped = `download budget reached (${downloaded} bytes)`; break; }
  current.pending.shift();
  if (!result) {
    // Too large for one request: its quarters go first in the queue. At the
    // finest split the region stays queued and the run stops, still
    // publishing its progress and the bytes it used.
    if (item.depth >= 6) { current.pending.unshift(item); stopped = `could not fetch region ${item.box}`; break; }
    current.pending.unshift(...quarters(item.box).map(box => ({part: item.part, box, depth: (item.depth || 0) + 1})));
    splitBoxes++;
    continue;
  }
  fetchedBoxes++;
  recordStageRegion(current, item);
  addResult(table, result, stage.name);
  console.log(`Region ${item.box.join(',')}: ${result.routes.length} routes, ${result.ways.length} ways; ${downloaded} bytes, ${requests} requests this run`);
}
if (!current.pending.length) completeStage(stage, current);
else console.log(`Stage ${stage.name} continues next run (${current.pending.length} region(s) left): ${stopped}`);
// With nothing fetched and no region split, an unavailable server leaves the
// published data as it was; bytes it did download are still recorded (the
// state is published with the table unchanged, and the site not redeployed).
if (!fetchedBoxes && !splitBoxes && stopped) {
  console.warn(`Nothing fetched (${stopped}); recording ${downloaded} bytes downloaded`);
}

// Persist failed zero-byte attempts too: the next scheduled run can give a
// different region a turn. A deferred acquisition is never a completed box.
current.lastAttempt = {at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  status: !current.pending?.length ? 'acquired' : fetchedBoxes ? 'partial' : 'deferred',
  reason: stopped, fetchedBoxes, splitBoxes, requests, downloadedBytes: downloaded};
if (current.lastAttempt.status === 'deferred') console.warn(workflowWarning(`${stage.name} acquisition deferred: ${stopped}`));
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY,
  `### ${stage.name}: ${current.lastAttempt.status}\n${fetchedBoxes} fetched boxes; ${current.pending?.length || 0} pending. ${stopped || ''}\n`);

// Stamped when the downloads end, so the bytes stay in the 24-hour window
// for a full day after they were last downloaded.
state.runs.push({at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), bytes: downloaded});
await publish({run: {stage: stage.name, ...current.lastAttempt}, redeploy: fetchedBoxes > 0});
