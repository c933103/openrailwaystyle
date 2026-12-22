// Maintenance build only: map data for the polar caps beyond 85.05°, which
// Web Mercator tiles do not reach (styles/polar.mjs). Writes snapshot/polar/:
//   {cap}-{units}-{band}-{tx}-{ty}.json  contour tiles (ETOPO 2022, NOAA, public domain)
//   {cap}-index.json           which contour tiles exist
//   {cap}-features.json        OpenStreetMap water, runways and place names
//   {cap}-carto-{tx}-{ty}.json  Carto-only buildings, roads/paths and facilities
//   {cap}-relief.png           slopes for the relief shading (ETOPO 2022)
//   {cap}-depth.png            true sea depths in metres, RGB16 + validity
// Elevation is fetched once and kept in .snapshot-cache; OpenStreetMap
// data is re-fetched when older than POLAR_OSM_MAX_AGE_DAYS (default 28).
import {appendFile, readFile, writeFile, mkdir, stat, rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {POLAR_SATELLITE, fetchPolarSatellite, validatePolarSatellite} from './polar-satellite.mjs';
import {createPolarTextFetcher} from './polar-fetch.mjs';
import polygonClipping from 'polygon-clipping';
import {CAP_RADIUS, POLAR_BANDS, FEET, toPolar, encodeLine, fromPolar} from '../styles/polar.mjs';
import {DETAIL_SIDE, detailQuery, detailTiles} from './polar-features.mjs';
import {png, encodePolarDepth, POLAR_DEPTH_FORMAT, POLAR_DEPTH_MAX} from './polar-depth.mjs';
import {isolineSegments, joinSegments, clipToDisc, clipToRect, simplify, levels} from './polar-contours.mjs';
import {POLAR_CAPS as CAPS, promoteCheckedPolar} from './polar-publication.mjs';
import {createPolarOsm, publishedPolarOsm, summarizePolarOsm, WESTS} from './polar-osm.mjs';
import {polarDigests} from './polar-pages.mjs';
const USER_AGENT = 'OpenRailwayAtlas-snapshot/1.0 (+https://github.com/c933103/openrailwaystyle)';
const ETOPO = 'https://www.ngdc.noaa.gov/thredds/dodsC/global/ETOPO2022/60s/60s_surface_elev_netcdf/ETOPO_2022_v1_60s_N90W180_surface.nc';
const OVERPASS = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
const LON_STRIDE = 10; // every 10th arc-minute of longitude (≤ 1.6 km at 85°)
const STEP = 1.5;      // km between polar grid points
const TOLERANCE = [1.2, 0.6, 0.25]; // km, per zoom band
// Restore all three existing contour bands, which the Atlas Map and Carto
// both sample where visible. Their finer tiles remain view-limited.
// Contour tiles per side, per zoom band: the cap square is split so the
// finer bands load only where viewed.
export const TILES_PER_SIDE = [1, 2, 4];
await mkdir('.snapshot-cache', {recursive: true});
// Build in staging; do not discard the previous complete assets on failure.
const output = 'snapshot/polar.tmp';
await rm(output, {recursive: true, force: true});
await mkdir(output, {recursive: true});

const fetchText = createPolarTextFetcher({userAgent: USER_AGENT});
const days = Number(process.env.POLAR_OSM_MAX_AGE_DAYS || 28);
const receipt = 'snapshot/polar-osm.json';
await rm(receipt, {force:true});
const base = process.env.BASE_POLAR;
const baseline = base === undefined ? null : publishedPolarOsm('.',base);
if (base) {
  const status = baseline ? 'Oldest published OSM base ' + baseline.oldestOsmBase :
    'Published OSM source dates unknown (undated seed)';
  console.log(status);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, status + '\n');
}
const osm = createPolarOsm({cache:'.snapshot-cache', days, baseline});

async function cachedElevation(file, maxAgeDays, load, validate) {
  try {
    const info = await stat(file);
    if (Date.now() - info.mtimeMs < maxAgeDays * 86400000) { const text = await readFile(file, 'utf8'); validate(text); return text; }
  } catch {}
  try { const text = await load(); validate(text); await writeFile(file, text); return text; }
  catch (error) {
    try { console.warn('Using the previous copy:', error.message); const text = await readFile(file, 'utf8'); validate(text); return text; }
    catch { throw error; }
  }
}

// Elevation: the 300 rows (5°) of ETOPO 2022 nearest each pole, from its
// 1-arc-minute grid (rows run south to north).
async function elevation(cap) {
  const rows = cap === 'south' ? '0:1:299' : '10500:1:10799';
  let values;
  const validate = text => {
    const start = text.indexOf('z.z[');
    if (start < 0) throw new Error(`Elevation for the ${cap} cap is incomplete`);
    values = [];
    for (const line of text.slice(start).split('\n').slice(1)) {
      if (!line.startsWith('[')) continue;
      values.push(Float32Array.from(line.slice(line.indexOf(',') + 1).split(',').map(v => v.trim() ? Number(v) : NaN)));
      if (values.length === 300) break;
    }
    if (values.length !== 300 || values.some(row => row.length !== 2160 || row.some(v => !Number.isFinite(v)))) throw new Error(`Elevation for the ${cap} cap is incomplete`);
  };
  await cachedElevation(`.snapshot-cache/polar-dem-${cap}.txt`, 36500, () =>
    fetchText(`${ETOPO}.ascii?z%5B${rows}%5D%5B0:${LON_STRIDE}:21599%5D`), validate);
  const firstLat = cap === 'south' ? -90 + 1 / 120 : 85 + 1 / 120, lonStep = LON_STRIDE / 60, firstLon = -180 + 1 / 120;
  const cols = values[0].length;
  // Bilinear, wrapping in longitude and holding the edge rows.
  return (lng, lat) => {
    const fi = Math.max(0, Math.min(299, (lat - firstLat) * 60)), i0 = Math.min(298, Math.floor(fi)), ti = fi - i0;
    let fj = ((lng - firstLon) / lonStep) % cols; if (fj < 0) fj += cols;
    const j0 = Math.floor(fj), j1 = (j0 + 1) % cols, tj = fj - j0;
    const row = (r) => values[r][j0] * (1 - tj) + values[r][j1] * tj;
    return row(i0) * (1 - ti) + row(i0 + 1) * ti;
  };
}
function polarGrid(cap, sample) {
  const extent = CAP_RADIUS + 3 * STEP, cols = Math.ceil(2 * extent / STEP) + 1, x0 = -extent, y0 = -extent;
  const values = new Float32Array(cols * cols);
  for (let j = 0; j < cols; j++) for (let i = 0; i < cols; i++) {
    const x = x0 + i * STEP, y = y0 + j * STEP;
    values[j * cols + i] = Math.hypot(x, y) > extent ? NaN : sample(...fromPolar(cap, [x, y]));
  }
  return {values, cols, rows: cols, x0, y0, step: STEP};
}
function contours(grid, units) {
  const scale = units === 'imperial' ? FEET : 1;
  const scaled = {...grid, values: grid.values.map(v => v * scale)};
  let min = Infinity, max = -Infinity;
  for (const v of scaled.values) if (!Number.isNaN(v)) { min = Math.min(min, v); max = Math.max(max, v); }
  return POLAR_BANDS[units].map((band, index) => {
    const wanted = [
      ...levels(Math.max(min, 0), max, band.land[0]).map(level => [level, band.land[1]]),
      ...levels(min, Math.min(max, 0), band.seabed[0]).filter(level => !band.shelfOnly || level > -200).map(level => [level, band.seabed[1]]),
    ];
    const n = TILES_PER_SIDE[index], size = 2 * CAP_RADIUS / n, tiles = new Map();
    for (const [level, major] of wanted) {
      const joined = clipToDisc(joinSegments(isolineSegments(scaled, level)), CAP_RADIUS).map(line => simplify(line, TOLERANCE[index]));
      for (let ty = 0; ty < n; ty++) for (let tx = 0; tx < n; tx++) {
        const x0 = -CAP_RADIUS + tx * size, y0 = -CAP_RADIUS + ty * size;
        for (const piece of clipToRect(joined, [x0, y0, x0 + size, y0 + size])) {
          const key = `${tx}-${ty}`;
          if (!tiles.has(key)) tiles.set(key, []);
          tiles.get(key).push([level, level % major === 0 ? 1 : 0, ...encodeLine(piece)]);
        }
      }
    }
    return {band: index, from: band.from, n, tiles};
  });
}

// Relief: the slope of the ground (metres per metre) along the polar x and y
// axes, as an RGB PNG over the square around the cap: red for x, green for
// y, each 128 ± 127·√|slope| (slopes beyond 1 held at 1), which keeps gentle
// slopes precise and filters smoothly. Blue is unused.
function relief(grid) {
  const {cols, values} = grid, rgb = new Uint8Array(cols * cols * 3).fill(128);
  const at = (i, j) => { const v = values[Math.max(0, Math.min(cols - 1, j)) * cols + Math.max(0, Math.min(cols - 1, i))]; return Number.isNaN(v) ? null : v; };
  const encode = slope => Math.round(128 + 127 * Math.sign(slope) * Math.sqrt(Math.min(1, Math.abs(slope))));
  for (let j = 0; j < cols; j++) for (let i = 0; i < cols; i++) {
    const l = at(i - 1, j), r = at(i + 1, j), d = at(i, j - 1), u = at(i, j + 1), k = 3 * (j * cols + i);
    if (l === null || r === null || d === null || u === null) continue;
    rgb[k] = encode((r - l) / (2000 * STEP)); rgb[k + 1] = encode((u - d) / (2000 * STEP)); rgb[k + 2] = 0;
  }
  return png(cols, cols, rgb);
}

// OpenStreetMap: what the basemap draws elsewhere — water areas, ice
// shelves, runways and place names — clipped to the cap.
const disc = (() => { const ring = []; for (let k = 0; k <= 720; k++) { const a = k / 720 * 2 * Math.PI; ring.push([CAP_RADIUS * Math.cos(a), CAP_RADIUS * Math.sin(a)]); } return [[ring]]; })();
function rings(members) {
  // Join member ways into closed rings.
  const lines = members.map(m => m.geometry.map(p => [p.lon, p.lat])).filter(l => l.length >= 2);
  const out = [];
  while (lines.length) {
    let ring = lines.shift();
    for (let grew = true; grew && (ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1]);) {
      grew = false;
      for (let k = 0; k < lines.length; k++) {
        const l = lines[k], end = ring.at(-1), same = (a, b) => a[0] === b[0] && a[1] === b[1];
        if (same(l[0], end)) ring = [...ring, ...l.slice(1)];
        else if (same(l.at(-1), end)) ring = [...ring, ...[...l].reverse().slice(1)];
        else continue;
        lines.splice(k, 1); grew = true; break;
      }
    }
    if (ring.length >= 4) out.push(ring);
  }
  return out;
}
async function features(cap) {
  const bbox = cap === 'north' ? '85,-180,90,180' : '-90,-180,-85,180';
  const query = `[out:json][timeout:240];(way[natural=water](${bbox});rel[natural=water][type=multipolygon](${bbox});way["glacier:type"=shelf](${bbox});rel["glacier:type"=shelf][type=multipolygon](${bbox});way[aeroway=runway](${bbox});node[place][name](${bbox}););out geom;`;
  const json = await osm.read(cap, null, query, () =>
    fetchText(OVERPASS, {method: 'POST', redirect:'error', body: new URLSearchParams({data: query})}));
  const project = ring => ring.map(([lon, lat]) => toPolar(cap, [lon, lat]));
  // An area as polygons in the polar plane, within the cap: its outer rings
  // less its inner ones.
  const area = e => {
    const outer = e.type === 'way' ? [e.geometry.map(p => [p.lon, p.lat])] : rings((e.members || []).filter(m => m.role !== 'inner' && m.geometry));
    const inner = e.type === 'way' ? [] : rings((e.members || []).filter(m => m.role === 'inner' && m.geometry));
    if (!outer.length) return [];
    let shape = polygonClipping.union(...outer.map(r => [[project(r)]]));
    if (inner.length) shape = polygonClipping.difference(shape, ...inner.map(r => [[project(r)]]));
    return polygonClipping.intersection(shape, disc).map(piece => piece.map(r => encodeLine(simplify(r, 0.02))));
  };
  const water = [], iceShelves = [], runways = [], places = [];
  for (const e of json.elements || []) {
    const t = e.tags || {};
    if (e.type === 'node') {
      const [x, y] = toPolar(cap, [e.lon, e.lat]);
      if (Math.hypot(x, y) > CAP_RADIUS) continue;
      const names = Object.fromEntries(Object.entries(t).filter(([k]) => k === 'name' || k.startsWith('name:')));
      places.push({x: +x.toFixed(2), y: +y.toFixed(2), place: t.place, ...names});
    } else if (t.natural === 'water') {
      water.push(...area(e));
    } else if (t['glacier:type'] === 'shelf') {
      iceShelves.push(...area(e));
    } else if (t.aeroway === 'runway' && e.geometry) {
      for (const line of clipToDisc([project(e.geometry.map(p => [p.lon, p.lat]))], CAP_RADIUS)) runways.push(encodeLine(line));
    }
  }
  return {cap, water, iceShelves, runways, places};
}

for (const cap of CAPS) {
  const grid = polarGrid(cap, await elevation(cap)), index = {cap, radius: CAP_RADIUS, units: {}};
  for (const units of ['metric', 'imperial']) {
    index.units[units] = [];
    for (const band of contours(grid, units)) {
      for (const [key, lines] of band.tiles) await writeFile(`${output}/${cap}-${units}-${band.band}-${key}.json`, JSON.stringify({lines}));
      index.units[units].push({from: band.from, n: band.n, tiles: [...band.tiles.keys()]});
      console.log(cap, units, 'band', band.band, band.tiles.size, 'tiles,', [...band.tiles.values()].reduce((s, l) => s + l.length, 0), 'lines');
    }
  }
  await writeFile(`${output}/${cap}-relief.png`, relief(grid));
  // RGB depth is packed as metres/validity, not baked colours. The viewer
  // applies the SAME DEPTH_COLOURS stops as the ordinary sea raster, after
  // bilinear depth interpolation. Land/no-data remains transparent.
  await writeFile(`${output}/${cap}-depth.png`, png(grid.cols, grid.rows, encodePolarDepth(grid)));
  index.relief = {x0: grid.x0, step: grid.step, size: grid.cols};
  index.depth = {x0: grid.x0, step: grid.step, size: grid.cols,
    format: POLAR_DEPTH_FORMAT, maxDepth: POLAR_DEPTH_MAX};
  await writeFile(`${output}/${cap}-index.json`, JSON.stringify(index));
  const data = await features(cap);
  await writeFile(`${output}/${cap}-features.json`, JSON.stringify(data));
  console.log(cap, 'features:', data.water.length, 'water,', data.iceShelves.length, 'ice shelves,', data.runways.length, 'runways,', data.places.length, 'places');
  const elements = [];
  for (const west of WESTS) {
    const query = detailQuery(cap, west, west + 90);
    const json = await osm.read(cap, west, query, () =>
      fetchText(OVERPASS, {method: 'POST', redirect:'error', body: new URLSearchParams({data: query})}));
    elements.push(...json.elements);
  }
  const tiles = detailTiles(cap, elements);
  for (const [key, tile] of tiles) await writeFile(`${output}/${cap}-carto-${key}.json`, JSON.stringify(tile));
  index.carto = {from: 10, n: DETAIL_SIDE, tiles: [...tiles.keys()]};
  // This remains ETOPO's 60 arc-second surface product, resampled to 1.5 km.
  // Denser isolines do not imply a finer DEM or subglacial bedrock heights.
  // Optional imagery has independent provenance and never makes terrain
  // publication depend on an imagery service's availability.
  try {
    const cache = `.snapshot-cache/polar-blue-marble-v1-${cap}.jpg`;
    let image;
    try { image = validatePolarSatellite(await readFile(cache)); }
    catch { image = await fetchPolarSatellite(cap); await writeFile(cache, image); }
    await writeFile(`${output}/${cap}-satellite.jpg`, image);
    index.satellite = {...POLAR_SATELLITE, projection:cap==='north'?'EPSG:3413':'EPSG:3031', sha256:createHash('sha256').update(image).digest('hex')};
  } catch (error) { console.warn(`${cap} satellite unavailable; retaining cartographic fallback:`, error.message); }
  index.elevation = {source: 'NOAA ETOPO 2022', product: 'surface', arcSeconds: 60, gridStepKm: STEP};
  await writeFile(`${output}/${cap}-index.json`, JSON.stringify(index));
  console.log(cap, 'Carto detail:', tiles.size, 'tiles');
}
// Publish a complete pair of caps together. On any source/build failure the
// previous published assets survive, rather than being replaced by half a cap.
// Keep changing provenance out of the published tree, including on a no-op.
const files = await polarDigests(output);
const summary = summarizePolarOsm(osm.inputs, days, Date.now(), baseline);
await writeFile(receipt, JSON.stringify({days, inputs:osm.inputs, ...summary, files}) + '\n');
console.log('POLAR_OSM_SUMMARY', JSON.stringify(summary));
console.log('Validated polar publication:', await promoteCheckedPolar(output, 'snapshot/polar'), 'indexed files');
