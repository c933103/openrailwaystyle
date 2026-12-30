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

export function wayPartitions(check, kind, supplement) {
  const buckets = Array.from({length: SPEED_PARTS}, () => ({slots: new Map(), ways: []}));
  function add(id, version, entries) {
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(version) || version <= 0)
      throw new Error('Expected a versioned OSM way for way details');
    const record = JSON.stringify(entries);
    const {slots, ways} = buckets[id % SPEED_PARTS];
    if (!slots.has(record)) slots.set(record, slots.size);
    ways.push(id, version, slots.get(record));
  }

  async function write(dir, {complete, oldestSource: oldest, newestSource: newest, extract: {index}}) {
    await mkdir(dir, {recursive: true});
    for (const [part, bucket] of buckets.entries()) {
      const dictionary = Array.from(bucket.slots.keys(), text => JSON.parse(text));
      const count = bucket.ways.length / 3;
      // Osmium supplies sorted IDs. Check before encoding so duplicate
      // records and regressions in the input order fail publication.
      const ways = bucket.ways.slice();
      for (let i = ways.length - 3; i >= 3; i -= 3) ways[i] -= ways[i-3];
      const data = {...supplement?.(part), schema: 1, kind, index, complete, oldest, newest, parts: SPEED_PARTS, part, count, dictionary, ways};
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
