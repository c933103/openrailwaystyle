// A terrain mesh uses the same repaired DEM as hillshade and contours, but
// the provider has no seabed elevations beyond z10. Restore only genuine sea
// cells from the coarse, bathymetry-bearing DEM; never alter inland depressions.
// All elevations remain metres, regardless of the contour-label unit setting.
import {depthTile, oceanPolygons, maskOcean, encodePng, heightGrid} from './bathymetry.mjs?v=20261224-provider-cluster-identity-reconciled';
import {encodeTerrarium} from './dem-repair.mjs?v=20261224-provider-cluster-identity-reconciled';
import {sharedTerrainTiles, terrainAbort} from './terrain-requests.mjs?v=20261224-provider-cluster-identity-reconciled';
import {globeGroundZoom, zoomForLatitude} from './globe-drag.mjs?v=20261224-provider-cluster-identity-reconciled';

// MapLibre renders its terrain DEM one zoom below the camera tile level.
// At globe/continent scales even mountains several kilometres high cover
// fewer than a few display pixels at true 1x elevation. A deliberate press of
// the 3D control therefore brings the *current centre* to a terrain-inspection
// scale, without moving to another place. The separate settings panel
// explicitly discloses any user-selected vertical exaggeration.
export const TERRAIN_3D_INSPECTION_ZOOM = 12.3;
// The 3D button uses the original 60° perspective. Gestures can tilt
// farther without the camera angle being used as a network-load throttle.
export const TERRAIN_3D_VIEW_PITCH = 60;
export const TERRAIN_3D_MAX_PITCH = 85;
// At high pitch, coarsen tiles toward the horizon with MapLibre's native
// source-tile LOD calculation. Do not suppress, invent, or 404 distant data.
// The pinned MapLibre v5.24 defaults are [9.314, 3.0].
export const HIGH_PITCH_THRESHOLD = 65;
export const HIGH_PITCH_LOD = Object.freeze({
  // Larger zoom-level span makes resolution decay more quickly with distance.
  general: Object.freeze([11, 2]),
  terrain: Object.freeze([12, 1.5]),
  normal: Object.freeze([9.314, 3]),
});
// This bounds per-source *cached* tiles, independently from the LOD limit on
// requested visible tiles. Cache size does not impose an active-tile limit.
export const HIGH_PITCH_TILE_CACHE_LIMIT = 96;
const tileLodStates = new WeakMap();
// Public style source IDs are cheap to enumerate on LOD transitions. Do not
// enumerate/clone the entire multi-MB style on each pitch animation frame.
function currentTileSources(map) {
  const result = new Map();
  for (const id of Object.keys(map.getStyle?.()?.sources || {})) {
    const source = map.getSource(id);
    if (source) result.set(id, source);
  }
  return result;
}
export function syncHighPitchTileBudget(map, changedSourceId = null) {
  const source = map?.getSource?.('terrain3d');
  if (!source) return false;
  if (typeof map.setSourceTileLodParams !== 'function')
    throw new Error('Pinned MapLibre renderer lacks high-pitch tile LOD support');
  const pitch = map.getPitch();
  if (!Number.isFinite(pitch)) throw new RangeError('Invalid camera pitch');
  const high = pitch > HIGH_PITCH_THRESHOLD;
  const previous = tileLodStates.get(map);
  if (changedSourceId !== null) {
    if (typeof changedSourceId !== 'string' || !changedSourceId)
      throw new TypeError('Invalid updated map source ID');
    // A dynamically registered station, railway or basemap source inherits
    // the default MapLibre LOD, not the all-source policy installed earlier.
    // Apply the budget to that source exactly once per source instance.
    if (!high) return false;
    if (!previous || previous.source !== source || previous.high !== high)
      return syncHighPitchTileBudget(map);
    const added = map.getSource(changedSourceId);
    if (!added || previous.sources.get(changedSourceId) === added) return false;
    const lod = changedSourceId === 'terrain3d' ? HIGH_PITCH_LOD.terrain : HIGH_PITCH_LOD.general;
    // Record first: MapLibre requests a repaint when the LOD changes. This
    // prevents recursive sourcedata notifications causing repeated updates.
    previous.sources.set(changedSourceId, added);
    try { map.setSourceTileLodParams(...lod, changedSourceId); }
    catch (error) { previous.sources.delete(changedSourceId); throw error; }
    return true;
  }
  if (previous?.source === source && previous.high === high) return false;
  if (!high && !previous) {
    // A fresh overhead camera already uses MapLibre's native defaults.
    tileLodStates.set(map, {source, high:false, sources:new Map()});
    return false;
  }
  const [levels, ratio] = high ? HIGH_PITCH_LOD.general : HIGH_PITCH_LOD.normal;
  // One call for all currently registered tile sources. The source list is
  // snapshotted only after this state change. Newly installed sources are
  // handled separately through their metadata/install notifications.
  map.setSourceTileLodParams(levels, ratio);
  if (high) map.setSourceTileLodParams(...HIGH_PITCH_LOD.terrain, 'terrain3d');
  tileLodStates.set(map, {source, high, sources:high ? currentTileSources(map) : new Map()});
  return true;
}
export function terrain3DViewTarget({zoom, detail = 0, active = false, globe = false, latitude = 0}) {
  if (!Number.isFinite(zoom) || !Number.isInteger(detail) || detail < 0 || detail > 2 ||
      (globe && (!Number.isFinite(latitude) || Math.abs(latitude) > 90))) {
    throw new RangeError('Invalid 3D terrain view');
  }
  if (active) return {pitch: 0};
  // MapLibre's globe zoom is relative to the latitude: near the pole a
  // ground-scale view of z12.3 can have a NEGATIVE camera zoom. Using the
  // raw camera zoom to target 12.3 violently zooms in by 20–30 levels,
  // ruining the polar view and potentially exhausting the renderer.
  // Convert the desired *ground* scale back into a camera zoom for the
  // current latitude; this is the inverse of MapLibre's globe compensation.
  const targetGroundZoom = TERRAIN_3D_INSPECTION_ZOOM + detail;
  const currentGroundZoom = globe ? globeGroundZoom(zoom, latitude) : zoom;
  const targetCameraZoom = globe ? zoomForLatitude(targetGroundZoom, 0, latitude) : targetGroundZoom;
  return {pitch: TERRAIN_3D_VIEW_PITCH,
    ...(currentGroundZoom + 1e-8 < targetGroundZoom ? {zoom: targetCameraZoom} : {})};
}

// A deliberately bounded visual exaggeration, not a modification of stored
// DEM samples. True-scale measurements and contour elevation labels continue
// to use the original elevation data.
export const TERRAIN_EXAGGERATION_OPTIONS = Object.freeze([1, 2, 3, 5]);
export const DEFAULT_TERRAIN_EXAGGERATION = 3;
export function terrainExaggeration(value) {
  if (!TERRAIN_EXAGGERATION_OPTIONS.includes(value))
    throw new RangeError('Invalid 3D vertical exaggeration');
  return value;
}

export const TERRAIN_3D_SOURCE = 'terrain3d';
export const TERRAIN_3D_MAXZOOM = 14;
export const TERRAIN_TILE_SIZE = 256;
const HEIGHT_MIN = -11500, HEIGHT_MAX = 9000;
const TERRAIN_3D_TIMEOUT_MS = 45_000;

// Tilt can select 3D automatically, but cannot deselect it. Rendering mode
// is separate from the camera pitch and may stay 3D when viewed overhead.
export const terrain3DSelectedForPitch = pitch => Number.isFinite(pitch) && pitch > 0.25;

export function terrain3DEnabled(relief, selected) {
  return Boolean(relief) && selected === true;
}

export function syncTerrain3D(map, relief, exaggeration = 1,
  selected = terrain3DSelectedForPitch(map?.getPitch?.())) {
  // The default remains physical 1× for direct API consumers and isolated
  // browser fixtures. The app passes its independently validated preference.
  terrainExaggeration(exaggeration);
  // isStyleLoaded() is false while *any* visible tile is loading, including
  // ordinary rail and imagery tiles. The DEM source only has to be registered.
  if (!map?.getSource?.(TERRAIN_3D_SOURCE)) return;
  const enabled = terrain3DEnabled(relief, selected);
  const current = map.getTerrain();
  const wanted = enabled ? {source: TERRAIN_3D_SOURCE, exaggeration} : null;
  if (!wanted && !current) return;
  if (wanted && current?.source === wanted.source && current?.exaggeration === exaggeration) return;
  map.setTerrain(wanted);
}

export function needsSeabedRecovery(fine, z) {
  if (z <= 10) return false;
  assertHeights(fine);
  // High-zoom Mapzen tiles encode the ocean as exactly zero, including
  // coastlines. If none are present, avoid requesting basemap/ocean masks.
  return fine.data.some(height => height === 0);
}

export class TerrainTileDataError extends Error {}

function assertHeights(tile) {
  if (![256, 512].includes(tile?.width) || tile.height !== tile.width ||
      tile.data?.length !== tile.width * tile.height) {
    throw new TerrainTileDataError('Invalid 3D elevation tile dimensions');
  }
}

export function oceanMask(vectorTile) {
  const polygons = oceanPolygons(vectorTile);
  if (!polygons.length) return null;
  const image = makeCanvas(), context = image.getContext('2d', {willReadFrequently: true});
  if (!context) throw new Error('Cannot render ocean elevation mask');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, TERRAIN_TILE_SIZE, TERRAIN_TILE_SIZE);
  // The same even-odd mask as bathymetry preserves islands and lakes and
  // unions overlapping sea polygons.
  maskOcean(context, polygons, TERRAIN_TILE_SIZE);
  return context.getImageData(0, 0, TERRAIN_TILE_SIZE, TERRAIN_TILE_SIZE).data;
}

function makeCanvas() {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(TERRAIN_TILE_SIZE, TERRAIN_TILE_SIZE);
  if (typeof document === 'undefined') throw new Error('No canvas for 3D elevation');
  const image = document.createElement('canvas');
  image.width = image.height = TERRAIN_TILE_SIZE;
  return image;
}

export function sampleSeabed(dem, tile, px, py) {
  assertHeights(dem);
  if (!tile || !Number.isInteger(tile.scale) || tile.scale < 1 ||
      !Number.isInteger(tile.ox) || !Number.isInteger(tile.oy) ||
      tile.ox < 0 || tile.oy < 0 || tile.ox >= tile.scale || tile.oy >= tile.scale) {
    throw new TerrainTileDataError('Invalid seabed tile position');
  }
  return sampleGrid(dem, (tile.ox + (px + 0.5) / TERRAIN_TILE_SIZE) / tile.scale,
    (tile.oy + (py + 0.5) / TERRAIN_TILE_SIZE) / tile.scale);
}

// Input rasters contain pixel-centred samples over the same XYZ tile bounds.
// Normalize at the 256-pixel mesh boundary, never in the shared source cache.
// This is resampling, not new surveyed detail or a vertical-datum conversion.
function sampleGrid(dem, u, v) {
  const size = dem.width, clamp = value => Math.max(0, Math.min(size - 1, value));
  const sx = clamp(u * size - 0.5), sy = clamp(v * size - 0.5);
  const x0 = Math.floor(sx), x1 = Math.min(size - 1, x0 + 1), fx = sx - x0;
  const y0 = Math.floor(sy), y1 = Math.min(size - 1, y0 + 1), fy = sy - y0;
  const sample = (x, y, weight) => {
    if (!weight) return 0;
    const value = dem.data[y * size + x];
    // Unknown/out-of-range contributors cannot be averaged into plausible land.
    if (!Number.isFinite(value) || value < HEIGHT_MIN || value > HEIGHT_MAX)
      throw new TerrainTileDataError('Invalid 3D elevation height');
    return value;
  };
  const a = sample(x0,y0,(1-fx)*(1-fy)), b = sample(x1,y0,fx*(1-fy));
  const c = sample(x0,y1,(1-fx)*fy), d = sample(x1,y1,fx*fy);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

export function composeTerrainHeights(fine, coarse = null, tile = null, mask = null) {
  assertHeights(fine);
  if (mask && (!coarse || !tile || mask.length !== TERRAIN_TILE_SIZE ** 2 * 4)) {
    throw new TerrainTileDataError('Ocean mask lacks matching bathymetry');
  }
  const values = new Float32Array(TERRAIN_TILE_SIZE ** 2);
  for (let i = 0; i < values.length; i++) {
    const inSea = mask && mask[i * 4 + 3] >= 128;
    const height = inSea ? sampleSeabed(coarse, tile, i % TERRAIN_TILE_SIZE, Math.floor(i / TERRAIN_TILE_SIZE))
      : fine.width === TERRAIN_TILE_SIZE ? fine.data[i]
        : sampleGrid(fine, (i % TERRAIN_TILE_SIZE + 0.5) / TERRAIN_TILE_SIZE,
          (Math.floor(i / TERRAIN_TILE_SIZE) + 0.5) / TERRAIN_TILE_SIZE);
    // A bogus or absent height must not be encoded as a plausible 0 m cell.
    if (!Number.isFinite(height) || height < HEIGHT_MIN || height > HEIGHT_MAX) {
      throw new TerrainTileDataError('Invalid 3D elevation height');
    }
    values[i] = height;
  }
  return values;
}

export async function encodeTerrainPng(heights) {
  if (!heights || heights.length !== TERRAIN_TILE_SIZE ** 2) throw new TerrainTileDataError('Invalid 3D elevation pixel count');
  // The tile is CPU-generated and read back immediately for PNG encoding.
  // Keep this pixel buffer off the shared graphics queue used by the map.
  const image = makeCanvas(), context = image.getContext('2d', {willReadFrequently: true});
  if (!context) throw new Error('Cannot encode 3D elevation');
  const pixels = context.createImageData(TERRAIN_TILE_SIZE, TERRAIN_TILE_SIZE);
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i];
    if (!Number.isFinite(h) || h < HEIGHT_MIN || h > HEIGHT_MAX) throw new TerrainTileDataError('Invalid 3D elevation height');
    const rgb = encodeTerrarium(h), at = i * 4;
    pixels.data[at] = rgb[0]; pixels.data[at + 1] = rgb[1];
    pixels.data[at + 2] = rgb[2]; pixels.data[at + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  return encodePng(image);
}

function paintWorker(create) {
  const worker = create(), pending = new Map();
  let sequence = 0, failed = false;
  const fail = error => {
    if (failed) return;
    failed = true; worker.terminate?.();
    const failure = Object.assign(new Error(error?.message || '3D terrain worker failed'), {workerFailed: true});
    for (const task of pending.values()) task.reject(failure);
    pending.clear();
  };
  worker.onmessage = ({data}) => {
    const task = pending.get(data?.id);
    if (!task) return;
    // A failed tile (for example, invalid provider heights) is not a
    // worker failure. Retry only if the worker itself becomes unavailable.
    if (data.error) {
      const error = new Error(data.error);
      if (data.tileDataError === true) task.reject(error);
      else fail(error);
      return;
    }
    task.resolve(data.data);
  };
  worker.onerror = fail;
  worker.onmessageerror = fail;
  return {
    get failed() { return failed; },
    paint(message, signal) {
      if (failed) return Promise.reject(Object.assign(new Error('3D terrain worker failed'), {workerFailed: true}));
      if (signal.aborted) return Promise.reject(terrainAbort());
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const cleanup = () => { pending.delete(id); signal.removeEventListener('abort', abort); };
        const abort = () => { cleanup(); reject(terrainAbort()); };
        pending.set(id, {
          resolve(value) {cleanup(); resolve(value);},
          reject(error) {cleanup(); reject(error);},
        });
        signal.addEventListener('abort', abort, {once: true});
        try { worker.postMessage({...message, id}); }
        catch (error) { fail(error); }
      });
    },
  };
}

// Each reader has independent cancellation. The shared output LRU is bounded,
// and DEM fetches continue to use the existing repaired, bounded DEM manager.
export function installTerrain3D(maplibre, dem, {waterTile, readTile, createWorker, keep = 32, seabedDem = dem}) {
  let worker, workerAttempted = false;
  const load = sharedTerrainTiles(async (key, signal) => {
    const [z, x, y] = key.split('/').map(Number);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, {once: true});
    try {
      if (signal.aborted) throw terrainAbort();
      // Canvas and ordinary overhead maps never request a mesh. On the
      // first real request, let worker startup overlap the DEM transfer.
      if (!workerAttempted) {
        workerAttempted = true;
        if (createWorker && typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
          try { worker = paintWorker(createWorker); } catch { /* Paint on the page. */ }
        }
      }
      const fine = await dem.getDemTile(z, x, y, controller);
      if (signal.aborted) throw terrainAbort();
      let coarse = null, water = null, tile = null;
      if (needsSeabedRecovery(fine, z)) {
        const result = await waterTile(z, x, y, controller);
        if (signal.aborted) throw terrainAbort();
        // Do not import coarse ocean heights for inland areas such as the
        // Dead Sea, below-sea valleys, lakes or DEM zero-height plains.
        if (result.data?.byteLength && oceanPolygons(readTile(result.data)).length) {
          tile = depthTile(z, x, y);
          coarse = await seabedDem.getDemTile(tile.z, tile.x, tile.y, controller);
          water = result.data;
          if (signal.aborted) throw terrainAbort();
        }
      }
      const message = {fine: heightGrid(fine), coarse: coarse ? heightGrid(coarse) : null, tile, water};
      if (worker && !worker.failed) {
        try { return await worker.paint(message, signal); }
        catch (error) { if (!error?.workerFailed) throw error; }
      }
      const mask = water ? oceanMask(readTile(water)) : null;
      return encodeTerrainPng(composeTerrainHeights(message.fine, message.coarse, tile, mask));
    } finally {
      signal.removeEventListener('abort', abort);
      controller.abort();
    }
  }, {keep, timeoutMs: TERRAIN_3D_TIMEOUT_MS});

  maplibre.addProtocol('atlas-terrain', async ({url}, controller) => {
    const match = /^atlas-terrain:\/\/(\d+)\/(\d+)\/(\d+)$/.exec(url);
    if (!match) throw new Error('Invalid 3D elevation tile address');
    const [z, x, y] = match.slice(1).map(Number);
    if (z > TERRAIN_3D_MAXZOOM || x >= 2 ** z || y >= 2 ** z) {
      throw new Error('3D elevation tile outside source bounds');
    }
    const data = await load(`${z}/${x}/${y}`, controller.signal);
    controller.signal.throwIfAborted();
    return {data: data.slice(0)};
  });
}
