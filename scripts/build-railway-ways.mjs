// Maintenance only: visitors never query Overpass. Downloads the merged
// railway-ways response (scripts/railway-ways.mjs: branch lines, urban
// service routes and power-delivery methods in one request) stage by stage
// and keeps each region's response, so the three datasets can be built from
// the stored regions instead of three overlapping downloads.
//
// The stages, their order and the pacing are the branch lines' (one stage
// per run, a byte budget per run and per day, a refresh every REFRESH_DAYS).
// A region that exceeds the server's limits is split into quarters, and the
// next pass of the stage starts from the regions this one fetched. A stage's
// stored regions are replaced only when its new pass is complete; until then
// the previous pass's regions stay (`regions/` and `next/`).
import {responseChunks} from './response-chunks.mjs';
import {createStagedProviderPause} from './staged-provider-pause.mjs';
import {mkdir, readFile, readdir, rename, rm, writeFile, cp} from 'node:fs/promises';
import {gzipSync, gunzipSync} from 'node:zlib';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {STAGES, startStagePass, recordStageRegion, finishStagePass, dropStalePass} from './download-stages.mjs';
import {quarters, toFeatures} from './branch-lines.mjs';
import {toTable} from './service-routes.mjs';
import {powerMethodsGeoJSON} from './power-method-data.mjs';
import {railwayWaysQuery, railwayWaysQueries, storedOutputs, branchView, serviceView, powerView} from './railway-ways.mjs';
import {updateElements, selectionChangeQueries, requireGeometry} from './overpass-adiff.mjs';
import {stationQueryExceededLimits} from './station-acquisition.mjs';

export const RAILWAY_WAYS_VERSION = 1;
export const regionKey = item => `${item.part}_${item.box.join('_')}`;
const iso = now => new Date(now()).toISOString().replace(/\.\d+Z$/, 'Z');

// A stalled refresh keeps its completed date. Ordering by that date alone
// gives it every turn forever. Rotate due work by the latest attempt and
// keep an unstarted stage ahead of repeat work. Do not reset any queue.
export function selectStoreStage(state, {now, refreshDays}) {
  const time = value => Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;
  const record = stage => state.stages[stage.name] || {};
  const turn = stage => Math.max(time(record(stage).lastAttempt?.at), time(record(stage).completed));
  const due = STAGES.filter(stage => {
    const s = record(stage);
    return s.changePass || s.pending?.length || !s.completed || now - time(s.completed) >= refreshDays * 86400_000;
  });
  return due.sort((a, b) => turn(a) - turn(b))[0] || null;
}

// Compare each latitude band. Equal total area alone can hide a missing
// strip behind an overlap elsewhere. Boundaries come from the same splits,
// so a matching edge has exactly the same numeric coordinate.
export function coversStage(stage, regions) {
  if (!regions.every(r => Number.isInteger(r.part) && stage.parts[r.part] &&
    Array.isArray(r.box) && r.box.length === 4 && r.box.every(Number.isFinite))) return false;
  return stage.parts.every(({box: [s, w, n, e]}, part) => {
    const boxes = regions.filter(r => r.part === part).map(r => r.box);
    if (!boxes.length || !boxes.every(([a,b,c,d]) => s <= a && a < c && c <= n && w <= b && b < d && d <= e)) return false;
    const edges = [...new Set([s, n, ...boxes.flatMap(([a,,c]) => [a, c])])].sort((a, b) => a - b);
    for (const y of edges.slice(0, -1)) {
      const band = boxes.filter(([a,,c]) => a <= y && y < c).sort((a, b) => a[1] - b[1]);
      let edge = w;
      for (const [,left,,right] of band) {
        if (left !== edge) return false;
        edge = right;
      }
      if (edge !== e) return false;
    }
    return true;
  });
}

// Every dataset must accept a response before it is stored: a malformed or
// partial one never replaces a region.
export function validRailwayWays(json) {
  toFeatures(branchView(json));
  toTable(serviceView(json));
  powerMethodsGeoJSON(powerView(json));
  return json;
}

export async function buildRailwayWays({
  api = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter',
  previous = process.env.PREVIOUS_DATA, output = process.env.RAILWAY_WAYS_OUTPUT || 'railway-ways-data',
  runBudget = Number(process.env.BUDGET_BYTES || 220_000_000), dayBudget = Number(process.env.DAY_BUDGET_BYTES || 900_000_000),
  refreshDays = Number(process.env.REFRESH_DAYS || 14), timeBudgetMs = Number(process.env.TIME_BUDGET_MINUTES || 100) * 60000,
  fetcher = globalThis.fetch, sleep = ms => new Promise(r => setTimeout(r, ms)), now = Date.now,
  elapsed = () => performance.now(), log = console.log, warn = console.warn,
} = {}) {
  const started = now(), startedElapsed = elapsed();
  const providerPause = createStagedProviderPause({budgetMs: timeBudgetMs, elapsed, now, sleep});
  // Start from the published store, never from nothing when one exists but
  // cannot be read (a fresh store would drop every stored region).
  await rm(output, {recursive: true, force: true});
  let state = {version: RAILWAY_WAYS_VERSION, stages: {}, runs: []};
  if (previous) {
    try {
      state = JSON.parse(await readFile(join(previous, 'state.json'), 'utf8'));
      if (state.version !== RAILWAY_WAYS_VERSION) throw new Error(`unknown store version ${state.version}`);
      await cp(previous, output, {recursive: true});
    } catch (error) { throw new Error(`The previous railway-ways store could not be read: ${error.message}`); }
  }
  await mkdir(output, {recursive: true});
  state.runs = (state.runs || []).filter(run => started - Date.parse(run.at) < 86400_000);
  const budget = Math.min(runBudget, dayBudget - state.runs.reduce((sum, run) => sum + run.bytes, 0));
  let downloaded = 0, requests = 0, fetched = 0, split = 0, stopped = null;
  const finish = async (stage, current) => {
    state.runs.push({at: iso(now), bytes: downloaded});
    if (current) current.lastAttempt = {at: iso(now), status: !current.pending?.length && !current.changePass ? 'acquired' : fetched ? 'partial' : 'deferred',
      reason: stopped, fetchedBoxes: fetched, splitBoxes: split, requests, downloadedBytes: downloaded};
    await writeFile(join(output, 'state.json'), JSON.stringify(state));
    const manifest = {version: RAILWAY_WAYS_VERSION, generated: iso(now), source: api, license: 'ODbL-1.0',
      description: 'Raw OpenStreetMap responses, one per region, for branch lines, urban service routes and power-delivery methods (scripts/railway-ways.mjs).',
      stages: STAGES.map(s => ({name: s.name, completed: state.stages[s.name]?.completed || null, inProgress: Boolean(state.stages[s.name]?.pending?.length || state.stages[s.name]?.changePass),
        regions: state.stages[s.name]?.leaves?.regions?.length || 0})),
      run: stage ? {stage: stage.name, ...current.lastAttempt} : null};
    await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
    log(JSON.stringify(manifest.run));
    return manifest;
  };
  if (budget < 10_000_000) { log('Daily download allowance used; waiting for a later run.'); return finish(null); }
  const stage = selectStoreStage(state, {refreshDays, now: now()});
  if (!stage) { log('Every stage is current; nothing to fetch.'); return finish(null); }
  const current = state.stages[stage.name] ||= {completed: null, pending: null, seen: []};
  const nextDir = join(output, 'next', stage.name), regionsDir = join(output, 'regions', stage.name);
  if (dropStalePass(current, stage)) log(`Stage ${stage.name}: its layout changed; starting a new pass`);
  const BUDGET = Symbol('budget');
  // A complete stage is brought up to date region by region from its stored
  // elements, not downloaded again: the route relations, then the ways, each
  // by updateElements (the changes of the query that selected them since the
  // region's database time and, when the query changed, only the
  // difference), both ending at the same moment. Only stored regions whose
  // queries cannot be compared need a full pass.
  if (current.completed && !current.pending?.length) {
    const names = (await readdir(regionsDir).catch(() => [])).filter(name => name.endsWith('.json.gz')).sort();
    const regions = [];
    for (const name of names) regions.push({name, region: JSON.parse(gunzipSync(await readFile(join(regionsDir, name))))});
    const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
    const comparable = ({region}) => {
      if (!stage.parts[region.part] || typeof region.query !== 'string' || !TIME.test(region.response?.osm3s?.timestamp_osm_base || '')) return false;
      if (region.query === railwayWaysQuery(stage.parts[region.part], region.box)) return true;
      const before = railwayWaysQueries(region.query), after = railwayWaysQueries(railwayWaysQuery(stage.parts[region.part], region.box));
      return !!(before && after && selectionChangeQueries(before.relations, after.relations, region.response.osm3s.timestamp_osm_base)
        && selectionChangeQueries(before.ways, after.ways, region.response.osm3s.timestamp_osm_base));
    };
    // The stored regions must tile the stage's current part boxes exactly: a
    // part added or a box grown has area no stored region covers, which only
    // a full pass fetches.
    const tiles = regions.every(({name, region}) => region.stage === stage.name && name === regionKey(region) + '.json.gz') &&
      coversStage(stage, regions.map(r => r.region));
    if (regions.length && tiles && regions.every(comparable)) {
      // Older change passes wrote in place. Preserve their successful rows
      // while moving all further work to the already archived next/ tree.
      const prior = current.changePass;
      if (!prior?.staged) await rm(nextDir, {recursive: true, force: true});
      await mkdir(nextDir, {recursive: true});
      const done = new Set(prior?.done);
      current.changePass = {started: prior?.started || iso(now), done: [], staged: true};
      for (const {name, region} of regions) {
        const pending = join(nextDir, name);
        if (!done.has(name)) {
          await rm(pending, {force: true});
          continue;
        }
        const saved = prior.staged ? JSON.parse(gunzipSync(await readFile(pending))) : region;
        if (saved.stage !== stage.name || regionKey(saved) !== regionKey(region) || !Array.isArray(saved.response?.elements))
          throw Error('Invalid pending region ' + name);
        if (saved.query !== railwayWaysQuery(stage.parts[region.part], region.box)) {
          await rm(pending, {force: true});
          continue;
        }
        if (!prior.staged) await cp(join(regionsDir, name), pending);
        current.changePass.done.push(name);
      }
      log(`Stage ${stage.name} (${stage.label}): changes for ${regions.length - current.changePass.done.length} region(s)`);
      // A transport failure ends this run. Resume with a different pending
      // region next turn, circling back to the failed region before promotion.
      const start = names.indexOf(prior?.resumeAfter) + 1;
      for (const {name, region} of [...regions.slice(start), ...regions.slice(0, start)]) {
        if (current.changePass.done.includes(name)) continue;
        if (downloaded >= budget) { stopped = `download budget reached (${downloaded} bytes)`; break; }
        if (elapsed() - startedElapsed > timeBudgetMs) { stopped = 'time budget reached'; break; }
        const since = region.response.osm3s.timestamp_osm_base, query = railwayWaysQuery(stage.parts[region.part], region.box);
        const before = railwayWaysQueries(region.query), after = railwayWaysQueries(query);
        let failure = null;
        const fetchText = async body => {
          const text = await overpass(body, {text: true});
          if (text === BUDGET) throw Object.assign(new Error(`download budget reached (${downloaded} bytes)`), {budget: true});
          if (text === null) throw new Error('the request ran out of time or memory');
          return text;
        };
        const common = {since, fetchText, maxDrop: 1, warn: (...args) => log(region.box.join(','), ...args), failed: error => { failure = error; }};
        const {relations: relationElements, ways: wayElements} = storedOutputs(region);
        const relations = await updateElements({...common, elements: relationElements, previousQuery: before.relations, query: after.relations});
        const ways = relations && await updateElements({...common, elements: wayElements, previousQuery: before.ways, query: after.ways,
          until: relations.osmBase, pick: element => requireGeometry([element])[0]});
        if (!ways) {
          if (!failure?.budget) current.changePass.resumeAfter = name;
          stopped = failure?.budget ? failure.message : `changes for region ${region.box.join(',')} deferred: ${failure?.message || 'not comparable'}`;
          break;
        }
        let response;
        try {
          response = validRailwayWays({...region.response, osm3s: {...region.response.osm3s, timestamp_osm_base: relations.osmBase},
            elements: [...relations.elements, ...ways.elements]});
        } catch (error) {
          current.changePass.resumeAfter = name;
          stopped = `changes for region ${region.box.join(',')} deferred: ${error.message}`;
          break;
        }
        await writeFile(join(nextDir, name), gzipSync(JSON.stringify({...region, query, generated: iso(now), response, relations: relations.elements.length}), {level: 9}));
        if (!current.changePass.done.includes(name)) current.changePass.done.push(name);
        fetched++;
        log(`Region ${region.box.join(',')}: changes since ${since}, ${relations.upserts + ways.upserts} added or changed, ${relations.deletes + ways.deletes} removed; query change: ${relations.added + ways.added} added, ${relations.dropped + ways.dropped} dropped`);
      }
      if (current.changePass.done.length === regions.length) {
        // Only a complete stage may become visible to the three consumers.
        const ready = (await readdir(nextDir)).sort();
        if (ready.length !== names.length || ready.some((name, i) => name !== names[i]))
          throw Error('Unexpected pending region set for ' + stage.name);
        await rm(regionsDir, {recursive: true, force: true});
        await rename(nextDir, regionsDir);
        Object.assign(current, {completed: iso(now), changePass: null});
        log(`Stage ${stage.name} brought up to date: ${regions.length} regions`);
      } else log(`Stage ${stage.name} changes continue next run (${regions.length - current.changePass.done.length} region(s) left): ${stopped}`);
      return finish(stage, current);
    }
  }
  if (!current.pending?.length) {
    // If a corrupt layout forced a full pass, do not fetch the same gapped
    // set from the checkpoint. Preserve the old leaves until replacement.
    const leaves = current.leaves;
    if (leaves?.regions && !coversStage(stage, leaves.regions)) delete current.leaves;
    startStagePass(current, stage);
    if (leaves) current.leaves = leaves;
    // A full pass replaces every region: a stopped change pass's progress no
    // longer applies to any of them.
    current.changePass = null;
    current.started = iso(now);
    await rm(nextDir, {recursive: true, force: true});
  }
  await mkdir(nextDir, {recursive: true});
  log(`Stage ${stage.name} (${stage.label}): ${current.pending.length} region(s) to fetch`);

  async function overpass(query, {text: asText = false} = {}) {
    let lastFailure;
    for (let attempt = 0; attempt < 5; attempt++) {
      if (downloaded >= budget) return BUDGET;
      // A deferral is outside the retry catch: no request was sent, and the
      // pending region/checkpoint must survive without consuming more tries.
      await providerPause.wait(attempt ? 60000 * attempt : requests ? 15000 : 0);
      requests++;
      try {
        const response = await fetcher(api, {method: 'POST', body: new URLSearchParams({data: query}), signal: AbortSignal.timeout(300000),
          headers: {'User-Agent': 'RailwayAtlas-railway-ways/1.0 (+https://github.com/c933103/openrailwaystyle)'}});
        providerPause.observe(response);
        const chunks = [], fresh = fetched + split === 0;
        let received = 0, over = false;
        for await (const chunk of responseChunks(response)) {
          received += chunk.length; downloaded += chunk.length;
          if (downloaded > budget) { over = true; break; }
          chunks.push(chunk);
        }
        if (over) {
          // Only a successful response larger than a whole run's allowance
          // shows the region itself is too large.
          return response.ok && fresh && received > runBudget ? null : BUDGET;
        }
        const text = Buffer.concat(chunks).toString();
        if (asText && response.ok) return text;
        // Only the server's own report that the query ran out of time or
        // memory shows the region needs a smaller area. A gateway error, a
        // busy server, a stalled or cut-off transfer say nothing about its
        // size: the same region is retried, and deferred if that fails.
        if (!response.ok) {
          if (stationQueryExceededLimits(response.status, text.slice(0, 65536))) return null;
          throw new Error(`HTTP ${response.status}: ${text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200)}`);
        }
        let json;
        try { json = JSON.parse(text); } catch { throw new Error('Incomplete response (cut-off JSON)'); }
        if (typeof json?.remark === 'string' && stationQueryExceededLimits(200, json.remark)) return null;
        return validRailwayWays(json);
      } catch (error) {
        lastFailure = error.message;
        warn(`Overpass attempt ${attempt + 1}/5: ${lastFailure}`);
      }
    }
    throw new Error(`Overpass stayed unavailable: ${lastFailure}`);
  }

  while (current.pending.length) {
    if (downloaded >= budget) { stopped = `download budget reached (${downloaded} bytes)`; break; }
    if (elapsed() - startedElapsed > timeBudgetMs) { stopped = 'time budget reached'; break; }
    const item = current.pending[0], part = stage.parts[item.part];
    let json;
    try { json = await overpass(railwayWaysQuery(part, item.box)); } catch (error) { stopped = error.message; break; }
    if (json === BUDGET) { stopped = `download budget reached (${downloaded} bytes)`; break; }
    current.pending.shift();
    if (!json) {
      if ((item.depth || 0) >= 6) { current.pending.unshift(item); stopped = `could not fetch region ${item.box}`; break; }
      current.pending.unshift(...quarters(item.box).map(box => ({part: item.part, box, depth: (item.depth || 0) + 1})));
      split++;
      continue;
    }
    // Retain each completed region at once: a stopped run resumes after it.
    await writeFile(join(nextDir, `${regionKey(item)}.json.gz`), gzipSync(JSON.stringify({version: RAILWAY_WAYS_VERSION, stage: stage.name,
      part: item.part, box: item.box, depth: item.depth || 0, query: railwayWaysQuery(part, item.box), generated: iso(now), response: json}), {level: 9}));
    recordStageRegion(current, item);
    fetched++;
    log(`Region ${item.box.join(',')}: ${json.elements.length} elements; ${downloaded} bytes, ${requests} requests this run`);
  }
  if (!current.pending.length) {
    // The complete pass replaces the stage's stored regions.
    await rm(regionsDir, {recursive: true, force: true});
    await mkdir(join(output, 'regions'), {recursive: true});
    await rename(nextDir, regionsDir);
    finishStagePass(current, stage);
    Object.assign(current, {completed: iso(now), pending: null});
    log(`Stage ${stage.name} complete: ${(await readdir(regionsDir)).length} regions`);
  } else log(`Stage ${stage.name} continues next run (${current.pending.length} region(s) left): ${stopped}`);
  return finish(stage, current);
}

// The stored regions of every stage complete in the store, for the datasets
// built from them. A complete stage must have all the regions its pass
// recorded: a missing or unreadable region stops the build, rather than
// passing for a stage that lost its data.
export async function* storedRegions(store) {
  const state = JSON.parse(await readFile(join(store, 'state.json'), 'utf8'));
  for (const stage of STAGES) {
    const info = state.stages?.[stage.name];
    if (!info?.completed) continue;
    const dir = join(store, 'regions', stage.name);
    const names = (await readdir(dir)).filter(name => name.endsWith('.json.gz')).sort();
    const expected = info.leaves?.regions?.length;
    if (!names.length || (expected && names.length !== expected))
      throw new Error(`Stored stage ${stage.name} has ${names.length} region(s), ${expected || 'at least one'} expected`);
    const keys = expected && new Set(info.leaves.regions.map(regionKey));
    for (const name of names) {
      const region = JSON.parse(gunzipSync(await readFile(join(dir, name))));
      if (region.stage !== stage.name || !Array.isArray(region.response?.elements)) throw new Error(`Invalid stored region ${stage.name}/${name}`);
      if (keys && (!Array.isArray(region.box) || !keys.delete(regionKey(region))))
        throw new Error(`Unexpected or duplicate stored region ${stage.name}/${name}`);
      yield region;
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildRailwayWays();
