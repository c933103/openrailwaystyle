// Heights for the measure tool and elevation profiles, read from the terrain
// tiles the relief shading already uses (Mapzen Terrarium PNGs: height =
// R × 256 + G + B / 256 − 32768 metres, seabed included). Zoom-14 tiles
// (about 9.5 m a pixel at the equator) are finer than most of the source data.
// Their bad pixels are repaired as for the map (dem-repair.mjs), the finer
// zoom included.
import {MISSING, REFERENCE_FROM, REPAIR_FROM, referenceTile, repairPixels, witnessTiles, repairFromWitness} from './dem-repair.mjs?v=20270101-canvas-range-snapshots';
import {TERRAIN_TIMEOUT_MS, REPAIR_TIMEOUT_MS, terrainAbort, terrainTask, sharedTerrainTiles, terrainBlob, decodeTerrain} from './terrain-requests.mjs?v=20270101-canvas-range-snapshots';
import {DEPTH_ZOOM, WATER_ZOOM, oceanPolygons} from './bathymetry.mjs?v=20270101-canvas-range-snapshots';
export const ELEVATION_ZOOM = 14;
const TILE = 256, CACHE = 64, MAX_HEIGHT = 9000;
const LIMIT = Math.atan(Math.sinh(Math.PI)) * 180 / Math.PI;

export const terrarium = (r, g, b) => r * 256 + g + b / 256 - 32768;

// The tile holding a place and the place's pixel position in it.
export function tilePixel(lng, lat, z = ELEVATION_ZOOM) {
  const n = 2 ** z, clamped = Math.max(-LIMIT, Math.min(LIMIT, lat)) * Math.PI / 180;
  const fx = ((lng + 180) / 360 % 1 + 1) % 1 * n, fy = Math.max(0, Math.min(n, (1 - Math.asinh(Math.tan(clamped)) / Math.PI) / 2 * n));
  const x = Math.min(n - 1, Math.floor(fx)), y = Math.min(n - 1, Math.floor(fy));
  return {x, y, px: (fx - x) * TILE, py: (fy - y) * TILE};
}

function heightAt(data, size, i, j) {
  const o = (j * size + i) * 4;
  const value = terrarium(data[o], data[o + 1], data[o + 2]);
  return data[o + 3] && value >= MISSING && value <= MAX_HEIGHT ? value : NaN;
}
function interpolate(x, y, h) {
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.ceil(x), y1 = Math.ceil(y);
  const fx = x - x0, fy = y - y0;
  // A repair can be unavailable. Reject each missing contributor before
  // interpolation can turn it into a plausible height. At a pixel centre
  // or on a row/column of centres, ignore neighbours with zero weight.
  const mix = (a, b, f) => f === 0 ? a : a * (1 - f) + b * f;
  const row = j => mix(h(x0, j), h(x1, j), fx);
  const value = mix(row(y0), row(y1), fy);
  return Number.isFinite(value) ? value : null;
}

// Standalone rasters have an outer edge on each side.
export function sampleHeight(data, size, px, py) {
  const clamp = v => Math.max(0, Math.min(size - 1, v - 0.5));
  return interpolate(clamp(px), clamp(py), (i, j) => heightAt(data, size, i, j));
}

// On the tiled surface, coordinates are relative to pixel centres. Only
// the first and last world rows have an outer edge. Longitudes wrap.
async function surfaceSample({x, y, px, py}, n, get) {
  const tile = await get(x, y);
  if (!tile) return null;
  const {size, data} = tile;
  // Inverting a projected pixel centre can miss by a few units of the
  // world-coordinate floating-point precision. Do not request a spurious
  // neighbour (or reject a valid centre) on account of this round-off.
  const native = p => {
    const value = p * size / TILE - 0.5, centre = Math.round(value);
    return Math.abs(value - centre) <= 8 * Number.EPSILON * n * size ? centre : value;
  };
  const u = native(px);
  let v = native(py);
  if (y === 0) v = Math.max(0, v);
  if (y === n - 1) v = Math.min(size - 1, v);
  const dx = u < 0 ? -1 : u > size - 1 ? 1 : 0;
  const dy = v < 0 ? -1 : v > size - 1 ? 1 : 0;
  if (!dx && !dy) return interpolate(u, v, (i, j) => heightAt(data, size, i, j));
  const column = (x + dx + n) % n;
  const [across, vertical, corner] = await Promise.all([
    dx && get(column, y, true), dy && get(x, y + dy, true), dx && dy && get(column, y + dy, true),
  ]);
  return interpolate(u, v, (i, j) => {
    const a = i < 0 || i >= size, b = j < 0 || j >= size;
    const part = a ? b ? corner : across : b ? vertical : tile;
    if (part?.size !== size) return NaN;
    return heightAt(part.data, size, a ? i - dx * size : i, b ? j - dy * size : j);
  });
}

// Decode a browser-supported Terrarium image into its native RGBA grid.
async function loadPixels(url, signal) {
  const {blob} = await terrainBlob(url, signal);
  const {pixels} = await decodeTerrain(blob, signal);
  return {data: pixels.data, size: pixels.width};
}

// heights(points, {signal}): metres or null for missing main tiles. Raw reads
// have a 20 s deadline including body/decode; optional repair gets 5 s total.
// On repair failure keep usable fine heights. There are no automatic retries:
// failed main tiles are uncached and a subsequent call can try again.
export function createElevation(url, {zoom = ELEVATION_ZOOM, load = loadPixels,
  timeoutMs = TERRAIN_TIMEOUT_MS, repairTimeoutMs = REPAIR_TIMEOUT_MS} = {}) {
  const raw = sharedTerrainTiles((key, signal) => {
    const [z, x, y] = key.split('/');
    return load(url.replace('{z}', z).replace('{x}', x).replace('{y}', y), signal);
  }, {keep: CACHE, timeoutMs});
  const fetchTile = (z, x, y, signal) => raw(`${z}/${x}/${y}`, signal).catch(error => {
    if (signal.aborted) throw terrainAbort();
    return null;
  });
  const tile = sharedTerrainTiles(async (key, signal) => {
    const [x, y] = key.split('/').map(Number), pixels = await fetchTile(zoom, x, y, signal);
    if (!pixels || zoom < REPAIR_FROM) return pixels;
    try {
      return await terrainTask(async repairSignal => {
        const coarser = referenceTile(zoom, x, y);
        const ref = zoom >= REFERENCE_FROM ? await fetchTile(coarser.z, coarser.x, coarser.y, repairSignal) : null;
        const data = Uint8ClampedArray.from(pixels.data);
        repairPixels(data, pixels.size, zoom, x, y, ref?.data, ref?.size);
        const witness = witnessTiles(data, pixels.size, zoom, x, y);
        if (witness.tiles.length) {
          const found = new Map(await Promise.all(witness.tiles.map(async ([tx, ty]) => [`${tx}/${ty}`, await fetchTile(witness.z, tx, ty, repairSignal)])));
          repairFromWitness(data, pixels.size, zoom, x, y, (tx, ty) => { const p = found.get(`${tx}/${ty}`); return p?.size === pixels.size ? p.data : null; });
        }
        return {data, size: pixels.size};
      }, {signal, timeoutMs: repairTimeoutMs});
    } catch {
      if (signal.aborted) throw terrainAbort();
      return pixels;
    }
  }, {keep: CACHE, timeoutMs: 0}); // Its two phases above own the deadlines.
  return {
    heights: (points, {signal} = {}) => {
      // One subscription per tile per call, even for many samples in that tile.
      const tiles = new Map();
      // Native size is known only after decoding. Extra reads discovered
      // then must not restart the total main + repair clock. All primary
      // samples subscribe synchronously before any neighbour lookups.
      const extra = new AbortController();
      const cancel = () => extra.abort();
      const timer = timeoutMs > 0 ? setTimeout(cancel, timeoutMs + repairTimeoutMs) : null;
      signal?.addEventListener('abort', cancel, {once: true});
      const get = (x, y, adjacent = false) => {
        const key = `${x}/${y}`;
        if (!tiles.has(key)) {
          const request = adjacent ? tile(key, extra.signal).catch(error => {
            if (signal?.aborted || !extra.signal.aborted) throw error;
            return null;
          }) : tile(key, signal);
          tiles.set(key, request);
        }
        return tiles.get(key);
      };
      return Promise.all(points.map(([lng, lat]) => {
        if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > LIMIT) return null;
        return surfaceSample(tilePixel(lng, lat, zoom), 2 ** zoom, get);
      })).finally(() => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
      });
    },
  };
}

// Work in tile pixels, rather than world degrees. Per-feature even-odd
// winding keeps islands as holes; testing each feature separately makes
// overlapping ocean polygons a UNION instead of cancelling each other.
// A point within one pixel of a genuine shoreline is indeterminate: do not
// silently choose an overlapping, coarse seabed/land elevation there.
// Clipped edges of the vector tile are not shorelines.
export function oceanAt(polygons, px, py, margin = 1) {
  if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
  let boundary = false, insideAny = false;
  for (const polygon of polygons) {
    const scale = TILE / polygon.extent;
    if (!Number.isFinite(scale) || scale <= 0) return null;
    let inside = false, ambiguous = false;
    for (const ring of polygon.rings) {
      let inRing = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[j], b = ring[i];
        const ax = a.x * scale, ay = a.y * scale, bx = b.x * scale, by = b.y * scale;
        if (![ax, ay, bx, by].every(Number.isFinite)) return null;
        const dx = bx - ax, dy = by - ay;
        const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
        const clippedEdge = (ax === 0 && bx === 0) || (ay === 0 && by === 0) ||
          (ax === TILE && bx === TILE) || (ay === TILE && by === TILE);
        if (!clippedEdge && Math.hypot(px - ax - t * dx, py - ay - t * dy) <= margin) ambiguous = true;
        if ((ay > py) !== (by > py) && px < (bx - ax) * (py - ay) / (by - ay) + ax) inRing = !inRing;
      }
      if (inRing) inside = !inside;
    }
    if (ambiguous) boundary = true;
    else if (inside) insideAny = true;
  }
  return boundary ? null : insideAny;
}

// The fine Mapzen DEM loses bathymetry above z10. Classify genuine ocean
// using the same basemap ocean polygons as the 3D/depth renderer, then sample
// the repaired coarse DEM only there. Inland negative elevations (Dead Sea,
// etc.) remain fine land heights, and lakes are not mistaken for ocean.
// Missing/ambiguous coastlines or failed tiles yield null, never a fake 0 m.
// Water and DEM calls are shared per tile, bounded and cancellable.
export function createSurfaceElevation(url, {waterTile, readTile, load, zoom = ELEVATION_ZOOM,
  timeoutMs = TERRAIN_TIMEOUT_MS, repairTimeoutMs = REPAIR_TIMEOUT_MS} = {}) {
  if (typeof waterTile !== 'function' || typeof readTile !== 'function') throw new TypeError('A basemap water reader is required');
  const options = {zoom, timeoutMs, repairTimeoutMs, ...(load ? {load} : {})};
  const fine = createElevation(url, options);
  const seabed = zoom > DEPTH_ZOOM ? createElevation(url, {...options, zoom: DEPTH_ZOOM}) : fine;
  const water = sharedTerrainTiles(async (key, signal) => {
    const [z, x, y] = key.split('/').map(Number);
    const controller = new AbortController(), abort = () => controller.abort();
    signal.addEventListener('abort', abort, {once:true});
    try {
      if (signal.aborted) throw terrainAbort();
      const result = await waterTile(z, x, y, controller);
      if (signal.aborted) throw terrainAbort();
      if (!result?.data?.byteLength) return null; // unknown coverage, not land
      return oceanPolygons(readTile(result.data));
    } finally {
      signal.removeEventListener('abort', abort);
      controller.abort();
    }
  }, {keep: CACHE, timeoutMs});
  return {
    async heights(points, {signal} = {}) {
      if (!Array.isArray(points)) throw new TypeError('Elevation points must be an array');
      const valid = point => Array.isArray(point) && point.length >= 2 &&
        point.every(Number.isFinite) && Math.abs(point[1]) <= LIMIT;
      // Resolve the land/sea mask first: ocean elevations come from the coarse
      // DEM alone, so a missing fine terrain tile cannot delay or erase a
      // sound seabed result. Never infer classification from height sign: dry
      // land can be below sea level.
      const sea = await Promise.all(points.map(async point => {
        if (!valid(point)) return null;
        const {x, y, px, py} = tilePixel(point[0], point[1], Math.min(zoom, WATER_ZOOM));
        try {
          const polygons = await water(`${Math.min(zoom, WATER_ZOOM)}/${x}/${y}`, signal);
          return polygons ? oceanAt(polygons, px, py) : null;
        } catch (error) {
          if (signal?.aborted) throw error;
          return null;
        }
      }));
      const landPoints = [], seabedPoints = [];
      for (let i = 0; i < points.length; i++) {
        if (sea[i] === true) seabedPoints.push(points[i]);
        else if (sea[i] === false) landPoints.push(points[i]);
      }
      // The fine elevation and coarse bathymetry loaders each share pending
      // tiles across every sample, and independent map/measurement readers
      // retain cancellation without duplicate downloads.
      const [ground, depth] = await Promise.all([
        fine.heights(landPoints, {signal}), seabed.heights(seabedPoints, {signal}),
      ]);
      let landIndex = 0, seaIndex = 0;
      return sea.map(type => {
        if (type === true) {
          const value = depth[seaIndex++];
          // Mixed coastal bathymetry may sample the land side of a pixel.
          return Number.isFinite(value) && value >= MISSING && value <= 0 ? value : null;
        }
        if (type === false) {
          const value = ground[landIndex++];
          return Number.isFinite(value) && value >= MISSING && value <= MAX_HEIGHT ? value : null;
        }
        return null;
      });
    },
  };
}

// Points spread evenly along a line, with their distance from its start
// (km): [{at, point}], `count` intervals (the ends included).
export function alongLine(coordinates, count, lengthKm) {
  const pieces = coordinates.slice(1).map((p, i) => lengthKm([coordinates[i], p]));
  const total = pieces.reduce((a, b) => a + b, 0), out = [];
  for (let k = 0, i = 0, start = 0; k <= count; k++) {
    const at = total * k / count;
    while (i < pieces.length - 1 && at > start + pieces[i]) start += pieces[i++];
    const f = pieces[i] ? Math.min(1, (at - start) / pieces[i]) : 0, [a, b] = [coordinates[i], coordinates[i + 1] ?? coordinates[i]];
    // Longitude the short way round (across 180° where the line crosses it).
    let dLng = b[0] - a[0];
    if (dLng > 180) dLng -= 360; else if (dLng < -180) dLng += 360;
    let lng = a[0] + dLng * f;
    if (lng > 180) lng -= 360; else if (lng < -180) lng += 360;
    out.push({at, point: [lng, a[1] + (b[1] - a[1]) * f]});
  }
  return out;
}

// Contiguous observed stretches. Missing samples must remain gaps in both the
// chart and the summary; two valid endpoints do not establish the terrain
// between them when an intermediate tile could not be read.
export function profileSegments(profile) {
  const segments = [];
  let current;
  for (const sample of profile) {
    if (!Number.isFinite(sample.height)) { current = null; continue; }
    if (!current) { current = []; segments.push(current); }
    current.push(sample);
  }
  return segments;
}

// Summary of the observed stretches: lowest, highest, total ascent and
// descent, and the steepest gradient over a contiguous stretch of at least
// `over` km (shorter spans mostly show the terrain data's noise). A missing
// eligible stretch yields null, not an invented flat gradient.
export function profileStats(profile, over = 0.1) {
  const segments = profileSegments(profile), heights = segments.flat().map(p => p.height);
  if (!heights.length) return null;
  let ascent = null, descent = null, steepest = null;
  const total = profile.at(-1).at - profile[0].at, span = Math.min(over, total);
  for (const segment of segments) {
    for (let i = 1; i < segment.length; i++) {
      const rise = segment[i].height - segment[i - 1].height;
      ascent = (ascent ?? 0) + Math.max(0, rise);
      descent = (descent ?? 0) + Math.max(0, -rise);
    }
    for (let i = 0, j = 0; i < segment.length; i++) {
      while (j < segment.length && segment[j].at - segment[i].at < span - 1e-9) j++;
      if (j === segment.length) break;
      const [a, b] = [segment[i], segment[j]];
      if (b.at > a.at) steepest = Math.max(steepest ?? 0, Math.abs(b.height - a.height) / ((b.at - a.at) * 1000));
    }
  }
  return {min: Math.min(...heights), max: Math.max(...heights), ascent, descent, steepest, over: span};
}
