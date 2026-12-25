import {CJKV, CHINESE, INLAND, AREAS} from './han-region-data.mjs';
// Areas whose place names may borrow Han-character names:
// 'cjkv' — China, Taiwan, Hong Kong, Macau, Japan, the Koreas and Vietnam
//          (Chinese and Japanese labels);
// 'zh'   — Singapore, Malaysia, the Russian Far East and Chinese-speaking
//          Wa State, Mong La, Kokang and Mae Fa Luang (Chinese labels only);
// 'none' — everywhere else.
// Sea within 12 nautical miles goes to the nearest land: a pier, a bridge or
// an undersea tunnel such as Seikan counts as inside when the zone's coast is
// nearer than any land border or other country's land. A point on another
// country's land never counts.
const SEA_KM = 22.2, CELL = 4, PAD = 0.21;
// Chinese area outlines already include territorial waters; the margin only
// closes gaps left by simplification between neighbouring areas.
const AREA_KM = 0.1;
const OTHER = 2;
// [west, south, east, north], including the coastal margin. CHINESE spans
// the antimeridian. The boundary-data test checks every ring against these.
export const HAN_BOUNDS = {
  INLAND: [97, 19, 101, 25],
  CJKV: [70, 8, 156, 55],
  CHINESE: [96, -5, -166, 85],
};
function within([west, south, east, north], lon, lat) {
  return lat >= south && lat <= north && (west <= east
    ? lon >= west && lon <= east
    : lon >= west || lon <= east);
}

// Store endpoints once. Latitude bands reference them by numeric offset and
// only columns actually visited by a label get a list of nearby edges.
// Each edge holds [ax, ay, bx, by, kind, first column, last column].
const EDGE_SIZE = 7, COLUMNS_PER_BAND = 128;
function index(polygons, others = [], scale = 1000) {
  const count = polygons.reduce((n, [line]) => n + line.length / 2 - 1, 0)
    + others.reduce((n, line) => n + line.length / 2 - 1, 0);
  const edges = new Float64Array(count * EDGE_SIZE), rows = new Map();
  let offset = 0;
  function append(line, spans) {
    const border = spans && new Uint8Array(line.length / 2);
    if (spans) for (let i = 0; i < spans.length; i += 2) border.fill(1, spans[i]+1, spans[i+1]+1);
    let x = line[0], y = line[1];
    for (let i = 2; i < line.length; i += 2) {
      const ax = x / scale, ay = y / scale;
      x += line[i]; y += line[i+1];
      const bx = x / scale, by = y / scale;
      const south = Math.min(ay,by), north = Math.max(ay,by);
      const padX = PAD / Math.cos(Math.min(85, Math.max(Math.abs(south),Math.abs(north))+PAD)*Math.PI/180);
      edges[offset] = ax; edges[offset+1] = ay; edges[offset+2] = bx; edges[offset+3] = by;
      edges[offset+4] = border ? border[i/2] : OTHER;
      edges[offset+5] = Math.floor((Math.min(ax,bx)-padX)*CELL);
      edges[offset+6] = Math.floor((Math.max(ax,bx)+padX)*CELL);
      for (let band = Math.floor((south-PAD)*CELL); band <= Math.floor((north+PAD)*CELL); band++) {
        let row = rows.get(band);
        if (!row) rows.set(band, row = {outline:[], nearby:[], cells:new Map()});
        row.nearby.push(offset);
        if (border && band >= Math.floor(south*CELL) && band <= Math.floor(north*CELL)) row.outline.push(offset);
      }
      offset += EDGE_SIZE;
    }
  }
  for (const [line, spans] of polygons) append(line, spans);
  for (const line of others) append(line);
  return {edges, rows};
}
function distance(lon, lat, edges, i, k) {
  const ax = (edges[i]-lon)*k, bx = (edges[i+2]-lon)*k, ay = edges[i+1]-lat, by = edges[i+3]-lat;
  const dx = bx-ax, dy = by-ay, t = dx||dy ? Math.max(0, Math.min(1, -(ax*dx+ay*dy)/(dx*dx+dy*dy))) : 0;
  return Math.hypot(ax+t*dx, ay+t*dy)*111.2;
}
function inside(edges, outline, lon, lat) {
  let odd = false;
  for (const i of outline) {
    const yi = edges[i+1], yj = edges[i+3];
    if ((yi > lat) !== (yj > lat) && lon < (edges[i+2]-edges[i])*(lat-yi)/(yj-yi)+edges[i]) odd = !odd;
  }
  return odd;
}
// Distance in km to the zone: 0 inside, to its coast within the margin,
// Infinity outside.
function reach({rows, edges}, lon, lat, margin = SEA_KM) {
  const row = rows.get(Math.floor(lat*CELL));
  if (!row) return Infinity;
  const column = Math.floor(lon*CELL);
  let near = row.cells.get(column);
  if (typeof near === 'number') return near;
  if (!near) {
    near = row.nearby.filter(i => column >= edges[i+5] && column <= edges[i+6]);
    // A cell with no outline nearby has one answer throughout.
    if (!near.length) near = inside(edges, row.outline, lon, lat) ? 0 : Infinity;
    // Bound the per-band cache during long pans across the world.
    if (row.cells.size >= COLUMNS_PER_BAND) row.cells.clear();
    row.cells.set(column, near);
    if (typeof near === 'number') return near;
  }
  if (inside(edges, row.outline, lon, lat)) return 0;
  const k = Math.cos(lat*Math.PI/180);
  let coast = Infinity, other = Infinity;
  for (const i of near) {
    const d = distance(lon, lat, edges, i, k);
    if (edges[i+4]) other = Math.min(other, d); else coast = Math.min(coast, d);
  }
  return coast <= margin && other > coast + 0.01 ? coast : Infinity;
}
const contains = (zone, lon, lat) => reach(zone, lon, lat) < Infinity;
let inland, cjkv, chinese, areas;
const normalize = lon => ((lon + 180) % 360 + 360) % 360 - 180;
export function hanRegion(lon, lat) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || lat < -5 || lat > 85) return 'none';
  lon = normalize(lon);
  // Conservative bounds enclose the complete outlines and sea margin.
  // Inland outlines take precedence over the Natural Earth borders.
  if (within(HAN_BOUNDS.INLAND, lon, lat) && contains(inland ||= index(...INLAND), lon, lat)) return 'zh';
  if (within(HAN_BOUNDS.CJKV, lon, lat) && contains(cjkv ||= index(...CJKV), lon, lat)) return 'cjkv';
  if (within(HAN_BOUNDS.CHINESE, lon, lat) && contains(chinese ||= index(...CHINESE), lon, lat)) return 'zh';
  return 'none';
}
// Which of mainland China ('CN'), Taiwan ('TW'), Hong Kong ('HK') or Macau
// ('MO') a point is in, or '' elsewhere, by time zone (see
// build-han-region.mjs). OSM Chinese name keys are used differently in each.
export function chineseArea(lon, lat) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || lat < 3 || lat > 55) return '';
  lon = normalize(lon);
  if (lon < 70 || lon > 136) return '';
  areas ||= Object.entries(AREAS).map(([code, polygons]) => [code, index(polygons, [], 10000)]);
  let best = '', nearest = Infinity;
  for (const [code, zone] of areas) {
    const d = reach(zone, lon, lat, AREA_KM);
    if (d < nearest) { best = code; nearest = d; }
  }
  return best;
}
