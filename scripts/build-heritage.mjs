// Maintenance only. Build the worldwide historic-area tiles (heritage-data.mjs)
// from Overpass, region by region. Run: node scripts/build-heritage.mjs
import {retryAfterMs} from './retry-after.mjs';
import {mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {heritageQuery, heritageFeatures, heritageInventory, heritageFailure, heritageRegions, heritageDepth, HERITAGE_RETRY_DELAYS} from './heritage-data.mjs';
import {writeHeritageSnapshot, HERITAGE_SELECTION} from './heritage-files.mjs';
import {updateElements, requireGeometry} from './overpass-adiff.mjs';
import {quarters} from './world-regions.mjs';
import {gzipSync, gunzipSync} from 'node:zlib';
import {responseChunks} from './response-chunks.mjs';

const api = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
const output = process.env.HERITAGE_OUTPUT || 'heritage-data';
const cache = '.snapshot-cache';
// Version 2: tiles published in bundles (tile-bundles.mjs) instead of one
// file per tile.
const VERSION = 2;
// Start from the regions of the published snapshot (HERITAGE_PREVIOUS_MANIFEST,
// its manifest.json), so a region split last time is not requested whole.
let previousCoverage;
if (process.env.HERITAGE_PREVIOUS_MANIFEST) {
  try { previousCoverage = JSON.parse(await readFile(process.env.HERITAGE_PREVIOUS_MANIFEST, 'utf8')).coverage; }
  catch (error) { console.warn('Previous historic area regions unreadable; using the 45-degree grid:', error.message); }
}
const regions = heritageRegions(previousCoverage);
// Each region's elements as published last time (HERITAGE_PREVIOUS_ELEMENTS,
// the snapshot's elements/ folder: query, database time and elements). A
// region is brought up to date from them by its changes, and by the
// difference when its query changed (overpass-adiff.mjs updateElements);
// only a region without them, or whose update fails, is downloaded in full.
const previousElements = process.env.HERITAGE_PREVIOUS_ELEMENTS;
const regionFile = box => `elements/${box.join('_')}.json.gz`;
// What heritageFeatures reads of an element: tags, a way's geometry, a
// relation's members with theirs. A change without geometry throws, so it
// is never silently dropped from the map.
const slim = ({type, id, tags, geometry, members}) => type === 'way' ? {type, id, tags, geometry} : {type, id, tags, members};
const pick = element => slim(requireGeometry([element])[0]);
await mkdir(cache, {recursive:true});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let requests = 0, downloaded = 0, providerNotBefore = 0, providerStopped = false;
const DOWNLOAD_LIMIT = 1_500_000_000;
const budgetError = () => Object.assign(new Error('Historic area download budget exceeded'), {budget:true});
async function responseText(response) {
  if (!response.body) return '';
  const decoder = new TextDecoder(), parts = [];
  for await (const chunk of responseChunks(response)) {
    // Count successful, HTTP-error and interrupted response bytes as consumed.
    // The crossing transport chunk counts in full; never read the remaining body.
    downloaded += Buffer.byteLength(chunk);
    if (downloaded > DOWNLOAD_LIMIT) throw budgetError();
    parts.push(decoder.decode(chunk, {stream:true}));
  }
  parts.push(decoder.decode());
  return parts.join('');
}
const pauseError = () => Object.assign(new Error('Historic area provider Retry-After exceeds the 15-minute wait limit; previous publication retained'), {providerPause:true});
async function waitForProvider(delay) {
  if (providerStopped) throw pauseError();
  if (downloaded >= DOWNLOAD_LIMIT) throw budgetError();
  const earliest = Math.max(performance.now() + delay, providerNotBefore);
  do { await sleep(Math.max(0, earliest - performance.now())); } while (performance.now() < earliest);
  providerNotBefore = 0;
}
function retainProviderPause(response) {
  const received = performance.now(), pause = retryAfterMs(response.headers.get('retry-after'), Date.now());
  if (pause > 15 * 60_000) providerStopped = true;
  if (pause > 0) providerNotBefore = Math.max(providerNotBefore, received + pause);
}
const features = new Map(), coverage = [], regionElements = new Map();
const inventory = heritageInventory();

async function collect(box, depth = 0) {
  const query = heritageQuery(box), file = `${cache}/heritage-v${VERSION}-${box.join('_')}.json`;
  let json;
  try {
    const saved = JSON.parse(await readFile(file, 'utf8'));
    if (saved.query === query && process.env.HERITAGE_REFRESH !== '1') json = saved.response;
  } catch {}
  if (!json && previousElements && process.env.HERITAGE_REFRESH !== '1') {
    let stored;
    try { stored = JSON.parse(gunzipSync(await readFile(`${previousElements}/${regionFile(box)}`))); } catch {}
    if (stored) {
      const update = await updateElements({elements:stored.elements, since:stored.osmBase, previousQuery:stored.query, query, pick,
        warn:(...args) => console.warn(box.join(','), ...args),
        fetchText:async request => {
          await waitForProvider(requests ? 10000 : 0);
          requests++;
          console.log('Fetching historic area changes', box.join(','));
          const response = await fetch(api, {method:'POST', body:new URLSearchParams({data:request}),
            headers:{'User-Agent':'RailwayAtlas-heritage/1.0 (+https://github.com/c933103/openrailwaystyle)'}, signal:AbortSignal.timeout(360000)});
          retainProviderPause(response);
          const text = await responseText(response);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return text;
        },
        failed:error => { if (error.budget || error.providerPause) throw error; if (providerStopped) throw pauseError(); }});
      if (update) {
        json = {osm3s:{timestamp_osm_base:update.osmBase}, elements:update.elements};
        // Kept like a full response, so a run that fails later in the world
        // does not ask for this region's changes again (heritage.yml).
        await writeFile(file, JSON.stringify({query, response:json}));
      }
    }
  }
  let split = false;
  if (!json) for (let attempt = 0; ; attempt++) {
    await waitForProvider(attempt ? HERITAGE_RETRY_DELAYS[attempt - 1] : requests ? 10000 : 0);
    requests++;
    let failure;
    try {
      console.log('Fetching historic areas', box.join(','), 'attempt', attempt + 1);
      let response, text;
      try {
        response = await fetch(api, {method:'POST', body:new URLSearchParams({data:query}),
          headers:{'User-Agent':'RailwayAtlas-heritage/1.0 (+https://github.com/c933103/openrailwaystyle)'}, signal:AbortSignal.timeout(360000)});
        retainProviderPause(response);
        text = await responseText(response);
      } catch (error) { if (error.budget) throw error; throw new Error(`Network: ${error.message}`); }
      if (!response.ok) {
        const error = new Error(`HTTP ${response.status}: ${text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160)}`);
        // Keep the budget-checked body for classification, non-enumerable so
        // logging an uncaught error does not dump the full response.
        Object.defineProperty(error, 'responseBody', {value:text});
        throw error;
      }
      try { json = JSON.parse(text); } catch (error) { throw new Error(`Invalid response: ${error.message}`); }
      heritageFeatures(json);
    } catch (error) { failure = error; }
    if (!failure) {
      // Outside the retry policy: a cache that cannot be written fails the run.
      await writeFile(file, JSON.stringify({query, response:json}));
      break;
    }
    json = undefined;
    console.warn(box.join(','), failure.message);
    if (providerStopped) throw pauseError();
    const next = heritageFailure(failure, attempt, depth);
    if (next === 'fail') throw failure;
    if (next === 'split') { split = true; break; }
  }
  if (split) {
    console.log('Splitting historic area region', box.join(','));
    for (const child of quarters(box)) await collect(child, depth + 1);
    return;
  }
  const found = heritageFeatures(json, inventory);
  // An area crossing a region edge comes back from both regions.
  for (const feature of found) features.set(feature.properties.id, feature);
  coverage.push({bbox:box, timestamp:json.osm3s?.timestamp_osm_base || null, features:found.length});
  // Keep only compressed inputs alongside the drawable features. The next
  // region can reuse the memory occupied by this response and its members.
  const stored = {query, osmBase:json.osm3s?.timestamp_osm_base || null, elements:json.elements.map(slim)};
  regionElements.set(box, gzipSync(JSON.stringify(stored), {level:9}));
  console.log('Historic area region', box.join(','), found.length, 'areas');
}
for (const box of regions) await collect(box, heritageDepth(box));
const drawable = inventory.drawable([...features.values()]);
if (!drawable.length) throw new Error('Refusing to publish an empty worldwide historic area snapshot');

// The elements of each region, for the next run's change updates, are
// written after the snapshot, which replaces the output directory. The site
// does not deploy them.
const manifest = await writeHeritageSnapshot(output, drawable, {
  head:{version:VERSION, built:new Date().toISOString(), source:'OpenStreetMap via Overpass', license:'ODbL-1.0', complete:true},
  tail:{coverage, geometryCoverage:inventory.summary(), downloadedBytes:downloaded, selection:HERITAGE_SELECTION}}, {mkdir, rm, writeFile});
await mkdir(`${output}/elements`, {recursive:true});
for (const [box, bytes] of regionElements) await writeFile(`${output}/${regionFile(box)}`, bytes);
console.log('Worldwide historic areas:', manifest.areas, manifest.counts, manifest.tiles, 'tiles in', manifest.bundles, 'bundles,', manifest.bytes, 'bytes');
