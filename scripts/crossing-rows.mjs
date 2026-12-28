// The crossing table and how Overpass rows become it: with the query, what
// makes the stored table of OSM data (crossingExtraction in crossing-data.mjs).
// Kept apart from the tiles, the tag labels and the regions, so that changing
// those rebuilds the tiles from the stored table instead of downloading every
// crossing again. No imports: the version reads this file alone.
export const KINDS = {level_crossing: 'road', crossing: 'foot'};
export const inBox = ([s, w, n, e], lat, lon) => lat >= s && lat < n && lon >= w && lon < e;

// Keep shared-node evidence independent of the minor display flag. Each
// group starts with a marker even when empty. Old answers only split off
// "minor" rows and cannot establish a track link.
export const TRACK_GROUPS = ['track', 'track_minor', 'mixed', 'mixed_minor', 'other', 'other_minor', 'unlinked'];
export const validTrackLink = (link, minor) => typeof link === 'string' && !link.includes('_') && TRACK_GROUPS.includes(link + (minor ? '_minor' : ''));

// Overpass CSV rows: id, lat, lon, railway, then the tag columns (`keys`).
// OSM tag values may hold
// tabs and line breaks, so columns are separated by the unit separator
// (U+001F), which editors treat as invalid in tags: a line that does not
// start a row continues the previous value, line break included. A row with
// extra columns (a separator inside a value) keeps its position and kind,
// with its tags marked unreadable (null) rather than shifted.
export const SEP = '\u001f';
const ROW_START = new RegExp(`^\\d+${SEP}[-\\d.]+${SEP}[-\\d.]+${SEP}`), MARKER = new RegExp(`^\\d*${SEP}${SEP}${SEP}(minor|end|${TRACK_GROUPS.join('|')})(${SEP}|$)`);
export function parseRows(text, keys) {
  if (/^\s*</.test(text)) throw new Error(`Overpass returned an error page: ${text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200)}`);
  const lines = [];
  for (const line of text.split('\n')) {
    // Starting a row consumes its preceding record delimiter. Only continuation
    // lines restore an LF, including trailing LFs in the final tag value.
    if (ROW_START.test(line) || MARKER.test(line)) lines.push(line);
    else if (lines.length && !MARKER.test(lines.at(-1))) lines[lines.length - 1] += `\n${line}`;
    else if (line.trim()) throw new Error(`Unexpected Overpass row: ${line.slice(0, 120)}`);
  }
  if (lines.pop()?.split(SEP)[3]?.trim() !== 'end') throw new Error('Incomplete Overpass response (no end marker)');
  const rows = [];
  const grouped = lines[0]?.split(SEP)[3] === 'track';
  let minor = false, group = 0, link;
  for (const line of lines) {
    const [id, lat, lon, railway, ...values] = line.split(SEP);
    if (MARKER.test(line)) {
      if (!grouped && railway === 'minor' && !minor) { minor = true; continue; }
      if (!grouped || railway !== TRACK_GROUPS[group++]) throw new Error('Unexpected crossing group marker');
      link = railway.split('_')[0];
      minor = railway.endsWith('_minor');
      continue;
    }
    const kind = KINDS[railway?.trim()], position = [Number(id), Number(lat), Number(lon)];
    if (!kind || !position.every(Number.isFinite)) throw new Error(`Unexpected Overpass row: ${line.slice(0, 120)}`);
    let tags = null;
    if (values.length <= keys.length) {
      tags = {};
      keys.forEach((key, i) => { const value = values[i]; if (value) tags[key] = value; });
    }
    rows.push({id: position[0], lat: position[1], lon: position[2], kind, minor, tags, ...(grouped ? {link} : {})});
  }
  if (grouped && group !== TRACK_GROUPS.length) throw new Error('Incomplete Overpass response (missing crossing group)');
  if (!grouped && !minor) throw new Error('Incomplete Overpass response (no minor marker)');
  return rows;
}

// The table: id → [lat, lon, kind, minor, tags (null: unreadable), link?]. A full
// region response replaces every crossing inside the region (so deleted and retagged nodes go); a change
// response only adds or moves crossings.
function entry({lat, lon, kind, minor, tags = {}, link}) {
  if (link === undefined) return [lat, lon, kind, minor, tags];
  if (!validTrackLink(link, minor)) throw new Error('Invalid crossing track link');
  return [lat, lon, kind, minor, tags, link];
}
export function replaceRegion(table, box, rows) {
  for (const [id, [lat, lon]] of table) if (inBox(box, lat, lon)) table.delete(id);
  for (const row of rows) if (inBox(box, row.lat, row.lon)) table.set(row.id, entry(row));
}

export function applyChanges(table, rows) {
  for (const row of rows) table.set(row.id, entry(row));
}
export function writeTable(table) {
  const lines = [];
  // Tags as JSON, which escapes tabs and line breaks.
  for (const [id, [lat, lon, kind, minor, tags = {}, link]] of [...table].sort((a, b) => a[0] - b[0])) {
    const columns = [id, lat, lon, kind, minor ? 'minor' : ''];
    if (link || tags === null || Object.keys(tags).length) columns.push(tags === null || Object.keys(tags).length ? JSON.stringify(tags) : '');
    if (link) columns.push(link);
    lines.push(columns.join('\t'));
  }
  return lines.join('\n') + '\n';
}
export function readTable(text) {
  const table = new Map();
  for (const line of text.split('\n')) {
    if (!line) continue;
    const [id, lat, lon, kind, minor, tags, link] = line.split('\t');
    table.set(Number(id), entry({lat: Number(lat), lon: Number(lon), kind, minor: minor === 'minor', tags: tags ? JSON.parse(tags) : {}, link}));
  }
  return table;
}
