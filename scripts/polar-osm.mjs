// Raw Overpass files retain their historical query keys. Restore/copy times
// convey no information about the age of the underlying OSM database.
import {createHash} from 'node:crypto';
import {readFile, rename, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parseOverpass} from './polar-features.mjs';
import {POLAR_CAPS} from './polar-publication.mjs';

const day = 86400000;
export const WESTS = [-180, -90, 0, 90];
const keys = POLAR_CAPS.flatMap(cap => [cap, ...WESTS.map(west => cap + ':' + west)]);
function keyFor(cap, west) {
  if (!POLAR_CAPS.includes(cap) || !(west === null || WESTS.includes(west))) throw new Error('Invalid polar OSM sector');
  return west === null ? cap : cap + ':' + west;
}
const limit = days => {
  if (!Number.isFinite(days * day) || typeof days !== 'number' || days <= 0) throw new Error('Invalid POLAR_OSM_MAX_AGE_DAYS');
  return days * day;
};

function sourceTime(stamp, maxAge, now) {
  const ms = Date.parse(stamp);
  if (typeof stamp !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(stamp) ||
      !Number.isFinite(ms) || new Date(ms).toISOString().slice(0,19) !== stamp.slice(0,19)) {
    throw new Error('Invalid polar osm3s.timestamp_osm_base');
  }
  if (ms > now) throw new Error('Future polar OSM base ' + stamp);
  if (now - ms >= maxAge) throw new Error('Expired polar OSM base ' + stamp);
  return ms;
}

// Run this again at promotion and publication. The first cap can expire
// while waiting for the second, even if its original read was valid.
export function summarizePolarOsm(inputs, days, now = Date.now()) {
  if (!Array.isArray(inputs) || inputs.length !== keys.length) throw new Error('Incomplete polar OSM inventory');
  const missing = new Set(keys), maxAge = limit(days);
  let oldest = Infinity, downloaded = 0;
  for (const {cap, west, disposition, timestamp_osm_base:stamp} of inputs) {
    if (!missing.delete(keyFor(cap,west)) ||
        !['cache','download'].includes(disposition)) throw new Error('Invalid or duplicate polar OSM input');
    if (disposition === 'download') downloaded++;
    oldest = Math.min(oldest, sourceTime(stamp, maxAge, now));
  }
  return {oldestOsmBase:new Date(oldest).toISOString(), downloaded, cached:inputs.length - downloaded};
}

// These queries use out geom. Empty sectors are legitimate, but a truncated
// element must not silently turn into a missing feature or a cached bad input.
function completeElement(element) {
  const point = p => Number.isFinite(p?.lat) && Number.isFinite(p?.lon);
  const line = w => Array.isArray(w.geometry) && w.geometry.length >= 2 && w.geometry.every(point);
  if (!Number.isSafeInteger(element?.id)) return false;
  if (element.type === 'node') return point(element);
  if (element.type === 'way') return line(element);
  return element.type === 'relation' && Array.isArray(element.members) &&
    element.members.every(m => m?.type === 'way' ? line(m) : ['node','relation'].includes(m?.type));
}

export function createPolarOsm({cache, days, now = Date.now, warn = console.warn}) {
  const maxAge = limit(days);
  const inputs = [];
  function validate(text) {
    const data = parseOverpass(text);
    sourceTime(data.osm3s?.timestamp_osm_base, maxAge, now());
    if (data.error || !data.elements.every(completeElement)) throw new Error('Incomplete polar OSM elements');
    return data;
  }
  async function read(cap, west, query, load) {
    const key = keyFor(cap,west);
    if (inputs.some(input => keyFor(input.cap,input.west) === key)) throw new Error('Duplicate polar OSM query');
    const version = createHash('sha1').update(query).digest('hex').slice(0, 8);
    const name = 'polar-' + (west === null ? 'osm' : 'carto') + '-' + cap + '-' + version + '.json';
    const file = join(cache, name);
    let data, disposition = 'cache';
    try { data = validate(await readFile(file, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') warn('Rejected cached ' + name + ': ' + error.message);
      disposition = 'download';
      const text = await load();
      data = validate(text);
      // A bad response or interrupted write must not destroy a checkpoint.
      const temp = file + '.tmp';
      try { await writeFile(temp, text); await rename(temp, file); }
      finally { await rm(temp, {force:true}); }
    }
    const input = {cap, west, disposition, timestamp_osm_base:data.osm3s.timestamp_osm_base};
    inputs.push(input);
    console.log('POLAR_OSM_INPUT', JSON.stringify(input));
    return data;
  }
  return {read, inputs};
}
