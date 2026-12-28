// Loading gauge by OSM way ID, for colouring the zoom 0–6 overview tiles,
// which carry way IDs but no loading gauge. Built from an Overpass CSV list
// (scripts/build-loading-gauge-list.mjs); stored as the distinct values plus,
// for each, its sorted way IDs as base-128 varint gaps, in base64.
export function encodeLoadingGauges(rows) {
  const byValue = new Map();
  for (const [id, value] of rows) {
    if (!Number.isSafeInteger(id) || id <= 0 || !value) continue;
    if (!byValue.has(value)) byValue.set(value, []);
    byValue.get(value).push(id);
  }
  const values = [...byValue.keys()].sort(), bytes = [];
  for (const value of values) {
    let previous = 0;
    for (const id of [...new Set(byValue.get(value))].sort((a, b) => a - b)) {
      let gap = id - previous; previous = id;
      while (gap >= 128) { bytes.push(gap % 128 + 128); gap = Math.floor(gap / 128); }
      bytes.push(gap);
    }
    bytes.push(0); // gaps are never 0: ends this value's list
  }
  return {values, ids: Buffer.from(bytes).toString('base64')};
}
export function decodeLoadingGauges({values, ids}, transform = value => value) {
  // Transform each distinct value once, rather than creating an object for
  // every way or holding a second array/Map of the complete lookup.
  const decodedValues = values.map(transform);
  const bytes = typeof atob === 'function' ? Uint8Array.from(atob(ids), c => c.charCodeAt(0)) : Buffer.from(ids, 'base64');
  const lookup = new Map();
  let value = 0, id = 0, gap = 0, scale = 1;
  for (const byte of bytes) {
    gap += (byte % 128) * scale;
    if (byte >= 128) { scale *= 128; continue; }
    if (gap === 0) { value++; id = 0; } else { id += gap; lookup.set(id, decodedValues[value]); }
    gap = 0; scale = 1;
  }
  return lookup;
}
// Overview tile feature IDs are "<way id>-<part>".
export const wayId = id => Number(String(id ?? '').split('-')[0]) || 0;
// Overpass CSV rows: tab-separated; values containing commas are quoted.
export const parseCsv = text => text.split('\n').filter(Boolean).map(line => {
  const [id, value = ''] = line.split('\t');
  return [Number(id), value.replace(/^"(.*)"$/, '$1').replace(/""/g, '"').trim()];
});

// Independent way-level observations. The order is also the CSV contract.
// A width can describe e.g. a container, so keep the actual tag and never
// use a number, local reference or combined-traffic code as a profile.
const QUALIFIER_LABELS = {
  'loading_gauge:ref': 'Local reference',
  'loading_gauge:maxwidth': 'Tagged max width',
  'loading_gauge:maxheight': 'Tagged max height',
  'loading_gauge:combined_traffic': 'Combined traffic',
  'loading_gauge:combined_traffic:2': 'Combined traffic (2)',
  'loading_gauge:combined_traffic:3': 'Combined traffic (3)',
};
export const LOADING_KEYS = Object.freeze(Object.keys(QUALIFIER_LABELS));

// Decode only the supplementary records on demand. A missing extension
// (old list) or broken secondary stream must never change a line's colour.
export function loadingInspector(list, profiles) {
  let qualifiers;
  return (id, currentProfile) => {
    if (!list.qualifiers) return null;
    qualifiers ||= decodeLoadingGauges(list.qualifiers, JSON.parse);
    const fields = qualifiers.get(id);
    const profile = profiles.get(id);
    const rows = [];
    if (!fields) {
      if (profile && profile !== currentProfile) {
        rows.push(['Profile in way snapshot', profile]);
        rows.push(['Loading-gauge evidence', 'The OpenStreetMap way snapshot and this tile may be from different dates.']);
      }
      return rows;
    }
    for (const key of LOADING_KEYS) {
      const value = fields[key];
      if (typeof value === 'string' && value.trim()) rows.push([QUALIFIER_LABELS[key], value]);
    }
    if (!rows.length) return [];
    if (!profile || profile !== currentProfile)
      rows.unshift(['Profile in way snapshot', profile || 'No profile recorded']);
    rows.push(['Loading-gauge evidence', 'Raw OpenStreetMap way tags. Dimensions can describe a load or container. Route clearance cannot be inferred.']);
    return rows;
  };
}
