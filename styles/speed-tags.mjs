import {createAssetCache, readAssetBytes, withAssetDeadline} from './asset-request.mjs?v=20270101-canvas-range-snapshots';
import {groupedRailwayLine} from './rail-source-catalog.mjs?v=20270101-canvas-range-snapshots';

// An optional record of the original way, separate from the value used
// for colour. A covered way without a tag still has an ID and a version.
// Partition by ID so a selection needs one small file, never a world index.
export const SPEED_PARTS = 64, SPEED_BYTES = 4 * 1024 * 1024;
const stageKey = /^(proposed|construction|disused|abandoned|razed|demolished|removed)(:railway)?$/;
export const isTrackStageTag = (key, value) =>
  typeof key === 'string' && stageKey.test(key) && (key.includes(':')
    ? typeof value === 'string' && value.trim() !== '' : value === 'yes');
const statusFlag = (key, value) => isTrackStageTag(key, value) && !key.includes(':');
export const isSpeedKey = key => /(^|:)maxspeed(:|$)/.test(key);
const positive = n => Number.isSafeInteger(n) && n > 0;
const utc = date => typeof date === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(date) && Number.isFinite(Date.parse(date));

// A former-alignment extension has its own delta stream and dictionary.
// Validate metadata, row contents and disjoint way IDs before a lookup can
// report a missing observation. Both sections share the same input dates.
export function readStageSections(data, part, read) {
  const {former, ...base} = data;
  const original = read(base, part);
  if (former === undefined) return original;
  if (former?.schema !== 1 || !positive(former.count)) throw new Error('Invalid former alignment section');
  const {count, dictionary, ways, capacities} = former;
  const extra = read({...base, count, dictionary, ways, capacities}, part);
  if (dictionary.some(tags => tags[0][1] !== 'former'))
    throw new Error('Invalid former alignment stage');
  // readWayPart has expanded both ID columns in place.
  for (let i = 0; i < ways.length; i += 3)
    if (original(ways[i]).tags) throw new Error('Duplicate way across lifecycle sections');
  return way => {
    const value = original(way);
    return value.tags ? value : extra(way);
  };
}

export function readSpeedPart(data, part) {
  return readWayPart(data, part, 'railway');
}

// The existing speed format omits kind. Other layouts declare their
// kind even for empty parts, where there is no first tag to check.
export function readWayPart(data, part, firstKey, kind) {
  const {schema, parts, index, complete, oldest, newest, count, dictionary, ways} = data;
  if (schema !== 1 || data.kind !== kind || parts !== SPEED_PARTS || data.part !== part || !Number.isInteger(part) ||
      part < 0 || part >= parts || typeof index !== 'string' || !index ||
      typeof complete !== 'boolean' || !utc(oldest) || !utc(newest) || Date.parse(newest) < Date.parse(oldest) ||
      !Array.isArray(dictionary) || !Array.isArray(ways) || ways.length !== count * 3 || !Number.isSafeInteger(count)) {
    throw new Error('Invalid way speed index');
  }
  for (const tags of dictionary) {
    if (!Array.isArray(tags) || tags[0]?.[0] !== firstKey || tags.some(pair =>
      !Array.isArray(pair) || pair.length !== 2 || pair.some(value => typeof value !== 'string')) ||
      new Set(tags.map(([key]) => key)).size !== tags.length) throw new Error('Invalid way speed tags');
  }
  // In-place expansion. The first field is a positive difference from
  // the previous ID, the other two are the OSM version and dictionary slot.
  let id = 0;
  for (let i = 0; i < ways.length; i += 3) {
    const [delta, version, slot] = [ways[i], ways[i+1], ways[i+2]];
    id += delta;
    if (!positive(delta) || !positive(id) || id % parts !== part || !positive(version) ||
        !Number.isInteger(slot) || slot < 0 || slot >= dictionary.length) throw new Error('Invalid way speed record');
    ways[i] = id;
  }
  return way => {
    if (!positive(way) || way % parts !== part) throw new Error('Wrong way speed partition');
    let lo = 0, hi = count;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (ways[mid * 3] < way) lo = mid + 1;
      else hi = mid;
    }
    const at = lo * 3;
    const match = ways[at] === way && {version: ways[at+1], tags: dictionary[ways[at+2]]};
    return {way, index, complete, oldest, newest, ...match};
  };
}

// A chain or a rendered feature number is not evidence of a single OSM
// object. Accept the explicit IDs used by detailed tiles and branch lines.
export function speedWay(feature) {
  const p = feature?.properties;
  if (!p || groupedRailwayLine(feature) || !['railway', 'branchLines'].includes(feature.source) ||
      (p.state && p.state !== 'present') || (p.osm_type && p.osm_type !== 'way') ||
      p.osm_way_count != null) return;
  return individualWayId(p);
}

export function individualWayId(p) {
  const ids = [p.osm_id, p.id].filter(raw => raw != null).map(raw =>
    Number(/^(?:way-)?([1-9]\d*)(?:-\d+)?$/.exec(String(raw))?.[1]));
  if (positive(ids[0]) && ids.every(id => id === ids[0])) return ids[0];
}

const labels = new Map(Object.entries({forward: 'Forward', backward: 'Backward', freight: 'Freight',
  tilting: 'Tilting trains', designed: 'Design speed', operational: 'Operational'}));
function label(key) {
  if (!key.startsWith('maxspeed:')) return key === 'maxspeed' ? 'General' : 'Related tag';
  if (key.split(':').includes('conditional')) return 'Condition';
  return labels.get(key.slice(9)) || 'Related tag';
}

export function speedRows({way, complete, oldest, newest, version, tags}, tileVersion) {
  const range = [...new Set([oldest.slice(0, 10), newest.slice(0, 10)])].join(' to ');
  const rows = [['OSM snapshot', (complete ? 'Source dates ' : 'Partial coverage · source dates ') + range]];
  if (!tags) return [...rows, ['Speed tags', 'Way ' + way + ' has no match in this track snapshot']];
  const values = Object.fromEntries(tags);
  rows.push(['OSM way', way + ' v' + version + ' · railway=' + values.railway]);
  if (tileVersion != null && Number(tileVersion) !== version)
    rows.push(['Version', 'The map and these tags refer to different versions of the way.']);
  if (Object.hasOwn(values, 'highway')) rows.push(['Shared way', 'highway=' + values.highway + ' · A general limit may apply to road traffic.']);
  const speeds = [];
  for (const [key, value] of tags) {
    if (key === 'highway' || key === 'railway') continue;
    if (isSpeedKey(key)) speeds.push([label(key), key + '=' + value]);
    else if (key === 'railway:preferred_direction') rows.push(['Way direction', key + '=' + value]);
    else if (key.endsWith(':railway') && isTrackStageTag(key, value)) rows.push(['Lifecycle tag', key + '=' + value + ' · May describe a different alignment or time']);
    else if (statusFlag(key, value)) rows.push(['Status flag', key + '=' + value + ' · Operating status uncertain']);
  }
  if (speeds.length) rows.push(['Speed tags', 'As mapped. Conditions and train classes are not evaluated. The map may use a different source date.'], ...speeds);
  else rows.push(['Speed tags', 'No maxspeed key on this version of the way']);
  return rows;
}

// Cache one completed partition, share pending reads and retry failures.
// Bound the wire and decoded bodies. Some servers decode gzip on the way.
export function speedLookup(request = fetch, timeout = 15000) {
  const lookup = wayTagLookup('speed-tags', readSpeedPart, request, timeout);
  return async (way, tileVersion) => {
    const record = await lookup(way);
    const flagged = record.tags?.some(([key, value]) => statusFlag(key, value)) ?? false;
    return {rows:speedRows(record, tileVersion), flagged};
  };
}

export function wayTagLookup(folder, decode, request, timeout) {
  const read = createAssetCache(1);
  return async way => {
    if (!positive(way)) throw new Error('Invalid OSM way');
    const part = way % SPEED_PARTS;
    const get = await read(part, () => withAssetDeadline(timeout, async signal => {
      const response = await request('data/' + folder + '/' + part + '.json.gz', {cache: 'no-cache', redirect: 'error', signal});
      if (response.status !== 200) {
        response.body?.cancel().catch(() => {});
        throw new Error('Way tags unavailable');
      }
      const raw = await readAssetBytes(response.body, SPEED_BYTES);
      const bytes = raw[0] === 0x1f && raw[1] === 0x8b
        ? await readAssetBytes(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip')), SPEED_BYTES) : raw;
      return decode(JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)), part);
    }));
    return get(way);
  };
}
