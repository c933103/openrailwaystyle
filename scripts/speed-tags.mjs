// Same pass as the lifecycle snapshot. No geometry or relation inference.
// Keep the record even for a way without any maxspeed keys. Omitting such
// ways would turn a missing source match into a false "no speed recorded".
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {TRACKS, STATES} from './lifecycle.mjs';
import {SPEED_PARTS, SPEED_BYTES, isSpeedKey, readSpeedPart} from '../styles/speed-tags.mjs';

const kinds = new Set(TRACKS);
const context = ['highway', 'railway:preferred_direction'];
const prefixes = STATES.map(state => state + ':railway');
export function speedRecords() {
  const store = wayPartitions(readSpeedPart);
  const totals = {schema: 1, parts: SPEED_PARTS, ways: 0, withSpeedKeys: 0};
  function add(id, version, tags) {
    if (!kinds.has(tags.railway)) return;
    const speed = Object.keys(tags).filter(isSpeedKey).sort();
    const keys = ['railway', ...context.filter(k => Object.hasOwn(tags, k)), ...STATES.filter(k => tags[k] === 'yes'),
      ...prefixes.filter(k => tags[k]?.trim()), ...speed];
    store.add(id, version, keys.map(key => [key, tags[key]]));
    totals.ways++;
    if (speed.length) totals.withSpeedKeys++;
  }
  return {add, totals, write:store.write};
}

const emptyPart = () => ({slots:new Map(), ways:[]});
function encodePart(bucket) {
  const dictionary = Array.from(bucket.slots.keys(), text => JSON.parse(text));
  const ways = bucket.ways.slice();
  for (let i = ways.length - 3; i >= 3; i -= 3) ways[i] -= ways[i-3];
  return {count:ways.length / 3, dictionary, ways};
}

export function wayPartitions(check, kind, supplement, formerSupplement) {
  const buckets = Array.from({length:SPEED_PARTS}, emptyPart);
  function add(id, version, entries) {
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(version) || version <= 0)
      throw new Error('Expected a versioned OSM way for way details');
    const record = JSON.stringify(entries);
    const bucket = buckets[id % SPEED_PARTS];
    // Keep the ID-order invariant across the two sections too.
    if (id <= bucket.last) bucket.unordered = true;
    bucket.last = id;
    // Previous readers reject the entire dictionary for an unknown
    // stage. Keep all their original rows readable in the main section.
    const former = entries[0][0] === 'stage' && entries[0][1] === 'former';
    const {slots, ways} = former ? (bucket.former ??= emptyPart()) : bucket;
    if (!slots.has(record)) slots.set(record, slots.size);
    ways.push(id, version, slots.get(record));
  }

  async function write(dir, {complete, oldestSource: oldest, newestSource: newest, extract: {index}}) {
    await mkdir(dir, {recursive: true});
    for (const [part, bucket] of buckets.entries()) {
      if (bucket.unordered) throw new Error('Invalid way speed record order');
      const data = {...supplement?.(part), schema: 1, kind, index, complete, oldest, newest,
        parts:SPEED_PARTS, part, ...encodePart(bucket)};
      if (bucket.former)
        data.former = {schema:1, ...encodePart(bucket.former), ...formerSupplement?.(part)};
      const json = JSON.stringify(data);
      check(data, part);
      const compressed = gzipSync(json);
      if (Buffer.byteLength(json) > SPEED_BYTES || compressed.length > SPEED_BYTES)
        throw new Error('Way partition exceeds the inspector size limit');
      await writeFile(join(dir, part + '.json.gz'), compressed);
    }
  }
  return {add, write};
}
