// Worldwide railway and tram road and pedestrian crossing nodes, kept
// as a table and cut into static vector tiles, so the
// Infrastructure view can show them from zoom 5 without the provider's
// street-zoom tiles. Pure functions; scripts/build-crossings.mjs does the I/O.
import {gzipSync} from 'node:zlib';
import vtpbf from 'vt-pbf';
import '../styles/pbf-utf8.mjs'; // names beyond U+1FFFF intact
import {CROSSING_TAGS} from '../styles/crossing-tags.mjs';
import {parseAdiff, extractionVersion} from './overpass-adiff.mjs';
import {quarters, worldRegions} from './world-regions.mjs';
import {KINDS, inBox, SEP, TRACK_GROUPS, parseRows, replaceRegion, applyChanges, writeTable, readTable} from './crossing-rows.mjs';
export {KINDS, inBox, SEP, replaceRegion, applyChanges, writeTable, readTable};

export const TAG_KEYS = CROSSING_TAGS.map(([key]) => key);

// Overview tiles: every crossing as one multipoint per kind and tile, for map
// zooms 5–8 (a z5 tile at 8192 units places a point within about 150 m,
// under a pixel up to zoom 8). Detail tiles: one point per crossing with its
// OSM id, for zooms 9–14 (z9 at 8192 units: about 10 m).
// The detailed provider selects conventional crossings. Keep a sparse
// z15 supplement for tram tags at sub-metre resolution.
export const OVERVIEW_ZOOM = 5, DETAIL_ZOOM = 9, TRAM_ZOOM = 15, EXTENT = 8192;
// Points this close to a tile edge are also written to the neighbour, so a
// dot is not cut off at the edge (in tile units: about 8 pixels).
const BUFFER = 128;

// Start regions: 45° squares; a region that times out is split into quarters
// and the split is remembered (regions.json).
export function startRegions() {
  return worldRegions(45).map(box => ({box}));
}
export {quarters};

// Tracks whose crossings wait for street zooms: trams, light rail,
// funiculars, miniature railways, service tracks (sidings, yards, spurs) and
// street running, operating or planned/former (lifecycle mode tags as
// scripts/lifecycle.mjs reads them). A crossing is minor when every railway
// through it is one.
const MINOR_KINDS = '"^(tram|light_rail|funicular|miniature)$"';
const states = 'proposed|construction|disused|abandoned|razed|demolished|removed';
const flags = states.split('|');
const LIFECYCLE_KEYS = `"^(${states})(:railway)?$"`;
const modes = /^(rail|narrow_gauge|light_rail|subway|tram|monorail|funicular|miniature|preserved)$/;
export const isTrackMode = value => modes.test(value);
const MODES = `"${modes.source}"`;
// A plain track mode without a positive lifecycle flag is evidence for
// the link, never proof of service, access, equipment or operation.
export const unflaggedMode = tags => isTrackMode(tags.railway) && !flags.some(key => tags[key] === 'yes');
export const MINOR_TRACKS = `(way.w[railway~${MINOR_KINDS}];way.w[railway!~${MODES}][~${LIFECYCLE_KEYS}~${MINOR_KINDS}];way.w[service];way.w[embedded=yes];)`;
// Partition the same nodes twice. First preserve the original zoom rule.
// Then distinguish shared railway ways by their mode and lifecycle flags.
// A node can belong to several ways. Keep that evidence even when mixed.
const CROSSING_ROWS = `->.c;way(bn.c)[railway]->.w;${MINOR_TRACKS}->.mw;(.w; - .mw;)->.jw;node.c(w.mw)->.m;node.c(w.jw)->.j;(.m; - .j;)->.minor;`
  + `(way.w[railway~${MODES}]; - way.w[~"^(${states})$"~"^yes$"];)->.tw;(.w; - .tw;)->.ow;`
  + 'node.c(w.tw)->.t;node.c(w.ow)->.o;(.t; - .o;)->.track;(.o; - .t;)->.other;(.t; - .track;)->.mixed;'
  + '(.t;.o;)->.linked;(.c; - .linked;)->.unlinked;'
  + TRACK_GROUPS.map(group => {
    const [link, minor] = group.split('_');
    const nodes = minor ? `(.${link}; - .standard;);` : `(.${link}; - .minor;)->.standard;.standard`;
    return `make split railway="${group}";out;${nodes} out qt;`;
  }).join('') + 'make complete railway="end";out;';
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
// The data of one database time (`at`, optional): every request of a run is
// pinned to the time saved as the regions' watermark, so the stored table
// is exactly the state at that time and the next run's changes start there.
const dated = at => { if (at === undefined) return ''; if (!TIME.test(at)) throw new Error('Invalid crossing data time'); return `[date:"${at}"]`; };
const values = Object.keys(KINDS);
const crossingNodes = box => '(' + values.map(tag => 'node[railway=' + tag + '](' + box.join(',') + ');').join('') + ')';
// A region in full, as CSV. Its changes come from crossingChangesQuery.
export function regionQuery(box, at) {
  // CSV output carries no error remarks: a final marker row, written only
  // when the query ran to the end, shows the response is complete. Marker
  // rows separate the track evidence and zoom groups.
  const columns = ['::id', '::lat', '::lon', 'railway', ...TAG_KEYS.map(key => `"${key}"`)].join(',');
  return `[out:csv(${columns};false;"${SEP}")][timeout:180]${dated(at)};${crossingNodes(box)}` +
    CROSSING_ROWS;
}

// Changes by augmented diff (scripts/overpass-adiff.mjs): the crossings of a
// region and the railway ways through them, as they changed since `since`.
// A crossing deleted or no longer tagged as one is reported deleted; every
// crossing created or changed, and every node of a way that changed or was
// deleted (before and after), may have a new row or minor flag and is read
// again with crossingRowsQuery. A way deleted through a crossing is seen
// this way too, so no periodic full download is needed to correct it.
export function crossingChangesQuery(box, since, until) {
  if (!TIME.test(since || '')) throw new Error('Invalid crossing change start');
  if (until !== undefined && !TIME.test(until)) throw new Error('Invalid crossing change end');
  return `[out:xml][timeout:180][maxsize:268435456][adiff:"${since}"${until ? `,"${until}"` : ''}];${crossingNodes(box)}->.c;(.c;way(bn.c)[railway];);out meta;`;
}
// What makes a crossing row of OSM data: the region query (selection, columns
// and minor logic) and the parsing into the table (crossing-rows.mjs). A
// table made by another one is downloaded in full: changes alone would leave
// unchanged crossings with the old rows. The tile code, the tag labels and
// the regions are not part of it: the tiles are built from the stored table
// on every run.
export const crossingExtraction = () => extractionVersion(regionQuery([-90, -180, 90, 180]), new URL('./crossing-rows.mjs', import.meta.url));
// The version the same query and row code had before the row code moved to
// crossing-rows.mjs (main at cec0af882, when the version still hashed this
// whole module): a table made by it is the table this code makes, so it
// takes changes instead of a full download. Each earlier version maps to
// the version of the same code after the move, and counts only while the
// code still has that version: any later query or row change is a change.
export const EARLIER_CROSSING_EXTRACTIONS = Object.freeze({
  '6cb18833855b303bf43efc4f203cfc7ce89b1ee5ab0847aa5bd3114c800aee91': '442b70bbc2b7701392ff04aeedbbf34fd448aa0970e82804966eea114531d13a'});
export const currentCrossingExtraction = version => {
  const current = crossingExtraction();
  return version === current || (Object.hasOwn(EARLIER_CROSSING_EXTRACTIONS, version || '') && EARLIER_CROSSING_EXTRACTIONS[version] === current);
};
// Overpass rows of the regionQuery columns (crossing-rows.mjs).
export const parseCsv = text => parseRows(text, TAG_KEYS);
// A node deleted from OSM (visible="false") is deleted. One that only left
// the region's selection (visible="true") may have moved into another region
// or stopped being a crossing: it is read again (`recheck`), and removed only
// if it is no crossing anywhere.
export function crossingChanges(xml) {
  const {timestamp, actions} = parseAdiff(xml), deleted = new Set(), affected = new Set(), recheck = new Set();
  for (const action of actions) {
    const element = action.new;
    if (element.type === 'node') {
      if (action.type !== 'delete') affected.add(element.id);
      else if (element.visible === false) deleted.add(element.id);
      else { affected.add(element.id); recheck.add(element.id); }
    }
    if (element.type === 'way') for (const state of [action.old, action.new]) for (const id of state?.nodes || []) affected.add(id);
  }
  for (const id of deleted) { affected.delete(id); recheck.delete(id); }
  return {timestamp, deleted: [...deleted], affected: [...affected].sort((a, b) => a - b), recheck: [...recheck].sort((a, b) => a - b)};
}
// The rows of the given nodes that are crossings, as regionQuery gives them:
// the same columns, minor flag and markers.
export function crossingRowsQuery(ids, at) {
  if (!ids.length || !ids.every(id => Number.isSafeInteger(id) && id > 0)) throw new Error('Invalid crossing node ids');
  const columns = ['::id', '::lat', '::lon', 'railway', ...TAG_KEYS.map(key => `"${key}"`)].join(',');
  return `[out:csv(${columns};false;"${SEP}")][timeout:180]${dated(at)};node(id:${ids.join(',')})[railway~"^(${values.join('|')})$"]` + CROSSING_ROWS;
}
// The changes of each top-level region, from that region's own time
// (`changes`, keyed by its box; `since` for one not yet recorded), oldest
// first. A region the server stayed unavailable for keeps its time and is
// asked again next run; every other region's changes still count. After two
// such regions in a row the server is taken to be down and the rest wait too.
export const UNAVAILABLE = /^Overpass stayed unavailable for region /;
export const regionKey = box => box.join(',');
export async function updateRegionChanges({regions, changes = {}, since, startedAt, fetch, warn = console.warn}) {
  const order = regions.map(region => ({region, since: changes[regionKey(region.box)] || since}))
    .sort((a, b) => a.since.localeCompare(b.since));
  const next = {}, deferred = [];
  let unavailable = 0;
  for (const {region, since: from} of order) {
    const key = regionKey(region.box);
    next[key] = from;
    if (unavailable >= 2) { deferred.push(key); continue; }
    try {
      await fetch(region, from);
      next[key] = startedAt;
      unavailable = 0;
    } catch (error) {
      if (!UNAVAILABLE.test(error.message)) throw error;
      warn(`Changes for ${key} deferred to the next run:`, error.message);
      deferred.push(key);
      unavailable++;
    }
  }
  if (deferred.length === order.length) throw new Error('Overpass stayed unavailable for every region; nothing to publish');
  return {changes: next, deferred, stopped: unavailable >= 2, from: order[0]?.since, since: Object.values(next).sort()[0]};
}
function tilePosition(lat, lon, z) {
  const n = 2 ** z, clamped = Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 180;
  return [(lon + 180) / 360 * n, (1 - Math.asinh(Math.tan(clamped)) / Math.PI) / 2 * n];
}
// Interleave the bits of x and y (Morton order): neighbouring points follow
// each other, which keeps the delta-encoded multipoints small.
function morton(x, y) {
  let key = 0;
  for (let bit = 0; bit < 14; bit++) key += (((x >> bit) & 1) * 2 ** (2 * bit)) + (((y >> bit) & 1) * 2 ** (2 * bit + 1));
  return key;
}
// Returns Map 'z/x/y' → encoded tile bytes (layer level_crossings; property
// kind: road or foot; minor: true on minor tracks only; detail tiles also
// carry the node id, track evidence when available, and its tags or tags_unreadable).
export function buildTiles(table, z, {detail = false} = {}) {
  const n = 2 ** z, tiles = new Map();
  const add = (x, y, point) => {
    // Columns wrap at the antimeridian; rows end at the poles.
    if (y < 0 || y >= n) return;
    const key = `${z}/${(x + n) % n}/${y}`;
    if (!tiles.has(key)) tiles.set(key, []);
    tiles.get(key).push(point);
  };
  for (const [id, [lat, lon, kind, minor, tags, link, railway]] of table) {
    if (z === TRAM_ZOOM && !railway) continue;
    const [fx, fy] = tilePosition(lat, lon, z), tx = Math.floor(fx), ty = Math.floor(fy);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const x = Math.round((fx - tx - dx) * EXTENT), y = Math.round((fy - ty - dy) * EXTENT);
      if (x >= -BUFFER && x <= EXTENT + BUFFER && y >= -BUFFER && y <= EXTENT + BUFFER) add(tx + dx, ty + dy, {id, kind, minor, tags, link, railway, x, y});
    }
  }
  const out = new Map();
  for (const [key, points] of tiles) {
    let features;
    if (detail) {
      features = points.sort((a, b) => morton(a.x + BUFFER, a.y + BUFFER) - morton(b.x + BUFFER, b.y + BUFFER))
        .map(p => ({type: 1, id: p.id, geometry: [[p.x, p.y]], tags: {...(p.tags === null ? {tags_unreadable: true} : p.tags),
          kind: p.kind, ...(p.railway ? {railway: p.railway} : {}), ...(p.minor ? {minor: true} : {}), ...(p.link ? {track_link: p.link} : {})}}));
    } else {
      features = [];
      for (const kind of ['road', 'foot']) for (const minor of [false, true]) {
        // Crossings on the same spot (both tracks of a line) draw one dot.
        const seen = new Map();
        for (const p of points) if (p.kind === kind && !!p.minor === minor) seen.set(`${p.x},${p.y}`, [p.x, p.y]);
        if (seen.size) features.push({type: 1, geometry: [...seen.values()].sort((a, b) => morton(a[0] + BUFFER, a[1] + BUFFER) - morton(b[0] + BUFFER, b[1] + BUFFER)), tags: minor ? {kind, minor: true} : {kind}});
      }
    }
    out.set(key, vtpbf.fromGeojsonVt({level_crossings: {features}}, {version: 2, extent: EXTENT}));
  }
  return out;
}

// The files of a crossing snapshot, as the site loads them: the ODbL table
// (crossings.tsv.gz), the overview and detail tiles ('z/x/y.pbf.gz') and
// their index, by path, with the counts its manifest gives. Both builders
// write these (build-crossings.mjs from Overpass, build-extract-crossings.mjs
// from the Geofabrik extracts), so the same table gives the same files.
export function crossingFiles(table) {
  const files = new Map([['crossings.tsv.gz', gzipSync(writeTable(table), {level: 9})]]);
  const index = [];
  let tileBytes = 0;
  for (const [z, detail] of [[OVERVIEW_ZOOM, false], [DETAIL_ZOOM, true], [TRAM_ZOOM, true]]) {
    for (const [key, data] of buildTiles(table, z, {detail})) {
      const gz = gzipSync(data, {level: 9});
      tileBytes += gz.length;
      files.set(`${key}.pbf.gz`, gz);
      index.push(key);
    }
  }
  files.set('index.json', JSON.stringify({tiles: index.sort()}));
  const counts = {road: 0, foot: 0, minor: 0, tram: {road: 0, foot: 0}, trackLinks: {track: 0, mixed: 0, other: 0, unlinked: 0, unknown: 0}};
  for (const [, [, , kind, minor, , link, railway]] of table) {
    counts[kind]++;
    if (railway) counts.tram[kind]++;
    if (minor) counts.minor++;
    counts.trackLinks[link ?? 'unknown']++;
  }
  return {files, tiles: index.length, tileBytes, counts};
}
