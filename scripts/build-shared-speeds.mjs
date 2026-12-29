// Derive a compact companion to the on-demand tag partitions. Use only
// the release being staged, never a fresh lookup of the same way IDs.
import {readFile, rm, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync, gunzipSync} from 'node:zlib';
import {STATES, TRACKS, waySpeed} from './lifecycle.mjs';
import {SPEED_BYTES, SPEED_PARTS, isSpeedKey, readSpeedPart} from '../styles/speed-tags.mjs';
import {SHARED_SPEED_BYTES, sharedSpeedIndex} from '../styles/shared-speeds.mjs';

const track = new Set(TRACKS);
// The same bounded file supplies independent stage evidence even on a
// track without a shared highway or any speed tag. Keep the exact values.
// A prefix alone can describe an earlier alignment of a reopened line.
const stageKeys = new Set(STATES.flatMap(key => [key, key + ':railway']));
function stageObservation(entries) {
  const tags = entries.filter(([key]) => stageKeys.has(key));
  if (tags.length) return {mode:entries[0][1], tags};
}
function observation(entries) {
  const tags = Object.fromEntries(entries);
  if (!track.has(tags.railway)) throw new Error('Unexpected railway in speed partition');
  const highway = tags.highway?.trim();
  if (!highway) return;
  const flagged = STATES.some(state => tags[state] === 'yes');
  const {speed, evidence} = waySpeed(tags);
  const preferred = tags['railway:preferred_direction'];
  return {
    mode: tags.railway, highway, flagged,
    ...(['forward','backward','both'].includes(preferred) && {preferred}),
    general: evidence?.speed_unscoped, rail: evidence?.speed_scoped,
    ...(!flagged && speed && {
      limit: Math.round(speed.kmh * 1000) / 1000, unit: speed.unit, label: speed.label,
    }),
  };
}

export async function buildSharedSpeeds(dir) {
  const out = join(dir, 'shared-speeds.json.gz');
  const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  // Legacy releases and the Overpass fallback have no tag dictionaries.
  if (!Object.hasOwn(manifest, 'speedTags')) {
    await rm(out, {force:true});
    return;
  }
  const {speedTags, complete, oldestSource: oldest, newestSource: newest, extract} = manifest;
  const index = extract?.index;
  if (speedTags?.schema !== 1 || speedTags.parts !== SPEED_PARTS || complete !== true)
    throw new Error('Incomplete or unsupported speed snapshot');
  const rows = [], lifecycle = [], digest = createHash('sha256');
  let ways = 0, withSpeedKeys = 0;
  for (let part = 0; part < SPEED_PARTS; part++) {
    const bytes = await readFile(join(dir, 'speed-tags', part + '.json.gz'));
    if (bytes.length > SPEED_BYTES) throw new Error('Oversize speed partition');
    digest.update(bytes);
    const content = gunzipSync(bytes, {maxOutputLength:SPEED_BYTES});
    const data = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(content));
    readSpeedPart(data, part); // Checks slot and ID invariants and expands the deltas.
    if (data.index !== index || data.complete !== complete || data.oldest !== oldest || data.newest !== newest)
      throw new Error('Mixed speed generations');
    const records = data.dictionary.map(observation);
    const stages = data.dictionary.map(stageObservation);
    const tagged = data.dictionary.map(entries => entries.some(([key]) => isSpeedKey(key)));
    for (let i = 0; i < data.ways.length; i += 3) {
      const id = data.ways[i], version = data.ways[i+1], slot = data.ways[i+2];
      ways++;
      if (tagged[slot]) withSpeedKeys++;
      if (records[slot]) rows.push({id, version, ...records[slot]});
      if (stages[slot]) lifecycle.push({id, version, ...stages[slot]});
    }
  }
  if (ways !== speedTags.ways || withSpeedKeys !== speedTags.withSpeedKeys)
    throw new Error('Speed manifest counts disagree');
  rows.sort((a, b) => a.id - b.id);
  lifecycle.sort((a, b) => a.id - b.id);
  const sha256 = digest.digest('hex');
  const result = {schema:1, index, complete, oldest, newest, sha256, ways, rows, lifecycle};
  sharedSpeedIndex(result);
  const json = JSON.stringify(result), encoded = gzipSync(json);
  if (encoded.length > SHARED_SPEED_BYTES || Buffer.byteLength(json) > SHARED_SPEED_BYTES)
    throw new Error('Shared speed list exceeds browser budget');
  await writeFile(out, encoded);
  return {index, sha256, ways, shared:rows.length, lifecycle:lifecycle.length, bytes:encoded.length};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]))
  console.log(await buildSharedSpeeds(process.argv[2]) ?? 'No way speed partitions on this release');
