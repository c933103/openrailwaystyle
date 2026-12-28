// Same pass as the lifecycle snapshot. No geometry or relation inference.
// Keep the record even for a way without any maxspeed keys. Omitting such
// ways would turn a missing source match into a false "no speed recorded".
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {TRACKS, STATES} from './lifecycle.mjs';
import {SPEED_PARTS, SPEED_BYTES, isSpeedKey, readSpeedPart} from '../styles/speed-tags.mjs';

const kinds = new Set([...TRACKS, 'preserved']);
const context = ['highway', 'railway:preferred_direction'];
export function speedRecords() {
  const buckets = Array.from({length: SPEED_PARTS}, () => ({slots: new Map(), ways: []}));
  const totals = {schema: 1, parts: SPEED_PARTS, ways: 0, withSpeedKeys: 0};
  function add(id, version, tags) {
    if (!kinds.has(tags.railway)) return;
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(version) || version <= 0)
      throw new Error('Expected a versioned OSM way for speed details');
    const speed = Object.keys(tags).filter(isSpeedKey).sort();
    const keys = ['railway', ...context.filter(k => Object.hasOwn(tags, k)), ...STATES.filter(k => tags[k] === 'yes'), ...speed];
    const record = JSON.stringify(keys.map(key => [key, tags[key]]));
    const {slots, ways} = buckets[id % SPEED_PARTS];
    if (!slots.has(record)) slots.set(record, slots.size);
    ways.push(id, version, slots.get(record));
    totals.ways++;
    if (speed.length) totals.withSpeedKeys++;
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
      const data = {schema: 1, index, complete, oldest, newest, parts: SPEED_PARTS, part, count, dictionary, ways};
      const json = JSON.stringify(data);
      readSpeedPart(data, part);
      const compressed = gzipSync(json);
      if (Buffer.byteLength(json) > SPEED_BYTES || compressed.length > SPEED_BYTES)
        throw new Error('Speed partition exceeds the inspector size limit');
      await writeFile(join(dir, part + '.json.gz'), compressed);
    }
  }
  return {add, totals, write};
}
