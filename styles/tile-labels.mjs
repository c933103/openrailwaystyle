import {hasTraditionalMongolian, markMongolianTextFields, MONGOLIAN_LABEL_FIELDS, mongolianAnchorLayer, mongolianRouteAnchor, withMongolianVectorLayers} from './mongolian-line-labels.mjs';
export {createBasemapSourceFactory, warmInitialBasemapArchive} from './basemap-range-source.mjs';
export {createGlyphFallback, emptyGlyphRangePbf} from './glyph-fallback.mjs';
import {waitForViewport} from './viewport-settle.mjs';
import {createRequestPool} from './request-pool.mjs';
export {createStationTileReader} from './station-tiles.mjs';
import {isRetryableProviderError, providerRetryDelay} from './provider-retry.mjs';
export {createMetadataRetries} from './provider-retry.mjs';
import {groupedRailwayLine, railTileMetadata, zoomOverrides, railTileNeedsGlyphs, railProviderTileURL, visibleRailTilePriority} from './rail-source-catalog.mjs';
import {createTrackCounter} from './track-work.mjs';
import {correctSharedSpeed, detailSpeedWay, sharedSpeedReader, SHARED_SPEED_RETRY, stageContext} from './shared-speeds.mjs';
import {waitForSignal} from './asset-request.mjs';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import encode from 'vt-pbf';
import './pbf-utf8.mjs'; // names beyond U+1FFFF intact
import {chooseName, mergeStationTranslation, stationLanguages, stationPending, ORM, ownerColor} from './map-model.mjs';
import {hanRegion, chineseArea} from './han-region.mjs';
import {individualWayId} from './speed-tags.mjs';
import {axleLoad, providerAxleProperties, readAxleFields} from './axle-load.mjs';
import {isLocalFamily} from './cjk-font.mjs';
import {emptyGlyphRangePbf} from './glyph-fallback.mjs';
import {rareHanBlocks,waitForTileGlyphs} from './rare-han.mjs';
import {decodeLoadingGauges, loadingInspector} from './loading-gauge-list.mjs';
import {validProviderVectorTile} from './vector-tile-validation.mjs';
import {createRailSnapshot,createRailTileReader} from './rail-snapshot.mjs';
export {hanRegion, chineseArea};
export const buildInfo=typeof __ATLAS_BUILD_INFO__ === 'undefined' ? {version:'development',commit:''} : __ATLAS_BUILD_INFO__;

// MapLibre 5.24 uses an explicit layer font stack for local Han glyphs. Our
// packaged CJK family therefore belongs in that stack, while Latin glyphs
// still download from the provider's original Noto Sans stack.
export function glyphRequestURL(value){
 const url=new URL(value.replace(/^atlasglyph:\/\//,'')),parts=url.pathname.split('/'),stack=decodeURIComponent(parts.at(-2));
 parts[parts.length-2]=encodeURIComponent(stack.split(',').filter(f=>!isLocalFamily(f)).join(','));
 url.pathname=parts.join('/');return url.href;
}

// Raw tile-coordinate pieces of one layer, for measuring objects across tile
// edges (platform-length.mjs): {id, type (1 point, 2 line, 3 polygon), extent,
// geometry: rings or lines of [x, y]}.
// Bounded: a tile over `limits` gives no pieces (so no lengths) rather than
// parsing every feature on the page's thread.
// The points loadGeometry() would return, counted from the command stream
// without building them (@mapbox/vector-tile 1.3.1 keeps the stream's
// position in _geometry; closePath repeats the first point).
export function geometryVertices(feature){
 const pbf=feature._pbf;pbf.pos=feature._geometry;
 const end=pbf.readVarint()+pbf.pos;let count=0,cmd=1,length=0;
 while(pbf.pos<end){
  if(length<=0){const value=pbf.readVarint();cmd=value&7;length=value>>3;}
  length--;
  if(cmd===1||cmd===2){pbf.readVarint();pbf.readVarint();count++;}else if(cmd===7)count++;else throw new Error('unknown command '+cmd);
 }
 return count;
}
export function platformTilePieces(data,layerName,limits={bytes:1024*1024,features:4096,vertices:131072}){
 if(data.byteLength>limits.bytes)return [];
 const layer=new VectorTile(new Pbf(new Uint8Array(data))).layers[layerName];if(!layer||layer.length>limits.features)return [];
 const pieces=[];let vertices=0;
 for(let i=0;i<layer.length;i++){
  const f=layer.feature(i);vertices+=geometryVertices(f);if(vertices>limits.vertices)return [];
  const geometry=f.loadGeometry().map(ring=>ring.map(p=>[p.x,p.y]));
  pieces.push({id:f.properties.id??f.id,type:f.type,extent:layer.extent,geometry});
 }
 return pieces;
}

export function readTile(data, onlyLayers) {
  const tile = new VectorTile(new Pbf(new Uint8Array(data)));
  // vector-tile creates a new object on each feature() call. Retain mutations
  // and the original integer geometry/extent rather than round-tripping GeoJSON.
  for (const [name, layer] of Object.entries(tile.layers)) {
    if (onlyLayers && !onlyLayers.includes(name)) continue;
    const features = Array.from({length:layer.length},(_,i)=>layer.feature(i));
    layer.feature = i => features[i];
  }
  return tile;
}
// Skip station dependencies only for a definitely empty response body.
// A non-empty payload is kept conservative even if it decodes to no features:
// provider encoding quirks or malformed data must retain the old worker path.
export function tileHasFeatures(data) {
  return Boolean(data?.byteLength);
}
const features = tile => Object.values(tile.layers).flatMap(layer=>Array.from({length:layer.length},(_,i)=>layer.feature(i)));
const sourceFeatures = (tile, name) => { const layer=tile.layers[name];return layer?Array.from({length:layer.length},(_,i)=>layer.feature(i)):[]; };
// An MVT feature ID is scoped to a layer. A provider's station ID can
// include an OSM type and cluster suffix, so keep the entire value.
function stationLabelKey(layer, feature) {
  const tagged = feature.properties.id != null;
  const id = tagged ? feature.properties.id : feature.id;
  if (typeof id === 'string' ? !id.trim() : !Number.isSafeInteger(id)) return null;
  return JSON.stringify([layer, tagged, String(id)]);
}
function stationTranslations(tile, sourceLayer) {
  const unique = new Map();
  for (const name of sourceLayer ? [sourceLayer] : Object.keys(tile.layers)) {
    for (const f of sourceFeatures(tile, name)) {
      const key = stationLabelKey(name, f);
      if (key !== null) unique.set(key, unique.has(key) ? null : f.properties);
    }
  }
  return unique;
}
export const tileCoordinates = url => {
  const match = /\/(\d+)\/(\d+)\/(\d+)(?:\.[a-z.]+)?(?:[?#].*)?$/i.exec(url || '');
  return match && {z:+match[1],x:+match[2],y:+match[3]};
};
// Han-name region and Chinese naming area (mainland China, Taiwan, Hong Kong
// or Macau) of a point, as label properties. The region decides; the area
// only distinguishes places within it.
export function locate(lon, lat) {
  const atlas_han = hanRegion(lon, lat);
  return {atlas_han, atlas_zh: atlas_han === 'cjkv' ? chineseArea(lon, lat) : ''};
}
// Record the Han-name region at each feature's centre. Every tile URL used
// by the map ends in z/x/y, so every labelled feature has a location.
export function locateFeatures(tile, coordinates, sourceLayer) {
  if (!coordinates) throw new Error('Label tile has no z/x/y coordinates');
  const {z,x,y} = coordinates, n = 2 ** z;
  for (const f of sourceLayer ? sourceFeatures(tile,sourceLayer) : features(tile)) {
    const [w,s,e,north] = f.bbox();
    const tx = x + (w+e)/2/f.extent, ty = y + (s+north)/2/f.extent;
    Object.assign(f.properties, locate(tx/n*360-180, Math.atan(Math.sinh(Math.PI*(1-2*ty/n)))*180/Math.PI));
  }
}
// `found` (optional) collects the rare-Han blocks of the names written, so
// their glyph slices can load before the tile is drawn (rare-han.mjs).
export function writeLabels(tile, lang, found, sourceLayer) {
  let lineHasMongolianName=false;
  for (const f of sourceLayer ? sourceFeatures(tile,sourceLayer) : features(tile)) {
    f.properties.atlas_name = chooseName(f.properties,lang);
    f.properties.atlas_language = lang;
    lineHasMongolianName ||= f.type!==1 && hasTraditionalMongolian(f.properties.atlas_name);
    if (found) rareHanBlocks(f.properties.atlas_name, found);
  }
  if(lineHasMongolianName)addMongolianAnchors(tile,sourceLayer);
  const result = encode(tile);
  return result.buffer.slice(result.byteOffset,result.byteOffset+result.byteLength);
}
export function localizeTile(data, lang, coordinates, found) {
  if (!data?.byteLength) return data;
  try {
    const tile = readTile(data);
    locateFeatures(tile,coordinates);
    return writeLabels(tile,lang,found);
  } catch (error) {
    // A labelling failure must not hide map data; styles fall back to the
    // names recorded in the tile.
    console.error('Map labels unavailable:', error?.message || String(error));
    return data;
  }
}

// A PMTiles source whose byte-range requests (header, directories and tiles)
// give up after `ms`. PMTiles sets no timeout of its own, so a request the
// server never answers would stay open and its part of the map stay blank.
export function timedSource(inner, ms) {
  return {
    getKey: () => inner.getKey(),
    async getBytes(offset, length, signal, etag) {
      const controller = new AbortController(), stop = () => controller.abort(signal?.reason);
      const timeout = () => controller.abort(new DOMException('Basemap request timed out', 'TimeoutError'));
      if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, {once: true});
      const timer = setTimeout(timeout, ms);
      try { return await inner.getBytes(offset, length, controller.signal, etag); }
      catch (error) { throw controller.signal.aborted ? controller.signal.reason : error; }
      finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
    },
  };
}
// Rare Han blocks in a tile's string values: each layer's value table, which
// @mapbox/vector-tile 1.3.1 decodes with the layer (_values) without reading
// features or geometry. Numbers, IDs and geometry are never mistaken for text.
// Inspect the value table before decoding geometry. Non-Mongolian tiles
// and point-only layers return the original bytes without re-encoding.
function addMongolianAnchors(tile,onlyLayer,raw=false) {
  let changed=false;
  for(const [name,layer] of Object.entries(tile.layers)) {
    if(onlyLayer&&name!==onlyLayer || name.endsWith('__atlas_mongolian_anchors') ||
       raw&&!layer._values.some(hasTraditionalMongolian)) continue;
    const rows=Array.from({length:layer.length},(_,i)=>layer.feature(i));
    const anchors=[];
    for(const f of rows) {
      if(f.type===1) continue;
      markMongolianTextFields(f.properties);
      if(!f.properties[MONGOLIAN_LABEL_FIELDS])continue;
      const at=mongolianRouteAnchor(f.loadGeometry(),layer.extent);
      if(!at){delete f.properties[MONGOLIAN_LABEL_FIELDS];continue;}
      anchors.push({id:f.id,type:1,properties:f.properties,loadGeometry:()=>[[at]]});
    }
    if(!anchors.length)continue;
    const anchorName=mongolianAnchorLayer(name);
    tile.layers[anchorName]={name:anchorName,version:layer.version,extent:layer.extent,length:anchors.length,
      feature:i=>anchors[i]};
    layer.feature=i=>rows[i];
    changed=true;
  }
  return changed;
}
function encodeStoredTile(data, tile, changed) {
  if (!addMongolianAnchors(tile, undefined, true) && !changed) return data;
  const encoded = encode(tile);
  return encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength);
}
export function markStoredMongolianLines(data) {
  if (!data?.byteLength) return data;
  try {
    const tile=new VectorTile(new Pbf(new Uint8Array(data)));
    return encodeStoredTile(data, tile, false);
  } catch {
    return data;
  }
}
export function tileTextBlocks(data, found = new Set()) {
  try {
    for (const layer of Object.values(new VectorTile(new Pbf(new Uint8Array(data))).layers))
      for (const value of layer._values) rareHanBlocks(value, found);
  } catch {}
  return found;
}
export function installLabelProtocols(maplibregl, pmtilesProtocol, fetcher = fetch, {dataRoot, timeout = 12000, basemapRetries = [500, 2000], basemapArchive, tileRetries = [1000], rareGlyphs, glyphFallback, onRequestChange, onSharedSnapshot, isMoving} = {}) {
  // Rare-Han glyph slices for a tile's labels load before the tile is drawn.
  const withGlyphs = async (data, found, signal) => {
    signal.throwIfAborted();
    if (found.size && rareGlyphs) await waitForTileGlyphs(rareGlyphs, found, signal);
    return data;
  };
  // A tile drawn as stored: the rare Han of its text values.
  const storedGlyphs = (data, url, signal) => {
    signal.throwIfAborted();
    return url && !railTileNeedsGlyphs(url) ? data : withGlyphs(data, tileTextBlocks(data), signal);
  };
  // A settled view can start track counting just before another move.
  // Re-evaluate at dispatch, including later directory, pack and station
  // dependencies, without blocking active reads, cache hits or shared geometry.
  const trackPriority=2;
  const defer=isMoving && (priority=>priority===trackPriority && isMoving());
  const pool = createRequestPool({fetcher, timeout, defer, retries: tileRetries, onChange:onRequestChange});
  // Both renderers, z14 halos, multilingual station lookups and platform
  // measurements share the Atlas source before any public provider fallback.
  const snapshot = dataRoot && createRailSnapshot({fetcher,timeout,defer});
  const railRead = snapshot && createRailTileReader({pool,snapshot});
  function get(url, signal, json = false, priority = 0) {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const metadata = json && railTileMetadata(url, ORM);
    // The public proxy requires a composite path for several standalone MVT
    // source layers. Translate at the fetch boundary, before request pooling,
    // so stations, platform geometry and track counts share the same bytes.
    const requestURL = json ? url : railProviderTileURL(url, ORM);
    const validate = !json ? (data => validProviderVectorTile(requestURL, 200, data, ORM)) : undefined;
    if (metadata) return Promise.resolve(metadata);
    const read = !json && railRead ? railRead : pool.get;
    return read(requestURL, signal, {json, priority, validate});
  }
  // Glyph ranges pass through the packaged-font fallback (glyph-fallback.mjs):
  // code points the remote range lacks are generated from the world font
  // slices before MapLibre sees the range. Any failure keeps the range as
  // downloaded. The returned buffer is copied: MapLibre detaches it.
  maplibregl.addProtocol('atlasglyph',async(params,controller)=>{
    const url=glyphRequestURL(params.url);
    let data;
    try{data=(await get(url,controller.signal,false,1)).slice(0);}
    catch(error){
      // A range the glyph server does not serve at all (astral ranges
      // 404) is an empty range, not a failure: substitute the empty
      // range so the packaged-font fallback can generate its glyphs.
      if(error?.status!==404)throw error;
      data=emptyGlyphRangePbf(url);
      if(!data)throw error;
    }
    if(!glyphFallback)return {data};
    try{return {data:(await glyphFallback.augment(url,data)).slice(0)};}catch{return {data};}
  });
  // Track counts: a vector source of their own (atlastracks://14/x/y; see
  // track-tiles.mjs), counted in a worker off the page's main thread
  // (track-worker.mjs) from the provider's zoom-14 railway tiles (the ones
  // the map shows at zoom 14) with their neighbours, station areas and
  // stations, all through the shared cache. MapLibre enlarges zoom-14 tiles
  // beyond, so a place has the same count at every zoom.
  const orm = path => `${ORM}/${path}`;
  const countZoom14=createTrackCounter(async(x,y,signal)=>{
      await waitForViewport(signal, isMoving);
      signal.throwIfAborted();
      // This tile and the eight around it, of each source: tracks near the
      // edges are counted with those beside them, and a station area
      // reaching into a neighbour is seen whole, with all its stations.
      let retryableGap = false;
      const optional = promise => promise.catch(error => {
        signal.throwIfAborted();
        if (error?.name === 'AbortError') throw error;
        retryableGap ||= isRetryableProviderError(error);
        return null;
      });
      const coverage = complete => complete ? 'complete' : retryableGap ? 'retryable-partial' : 'partial';
      const around = source => {
        const list = [];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const n = 2 ** 14, tx = (x + dx + n) % n, ty = y + dy;
          if (ty < 0 || ty >= n) continue;
          const read = get(orm(`${source}/14/${tx}/${ty}`), signal, false, trackPriority);
          // A missing center line tile prevents any count. Preserve its
          // transport error so visible failed counts can recover with Atlas.
          // Neighbors and station context can still give partial evidence.
          const required = source === 'railway_line_high' && !dx && !dy;
          list.push((required ? read : optional(read)).then(data => data && {dx, dy, data}));
        }
        return Promise.all(list);
      };
      // Stage track geometry before station dependencies instead of issuing all 27 candidates at once.
      const tiles = await around('railway_line_high');
      signal.throwIfAborted();
      // Only when all returned railway bodies in the 3x3 halo are zero-length
      // can we prove there is no track input; station geometry then cannot
      // produce a track count on its own.
      const completeRailHalo = tiles.every(Boolean);
      if (!tiles.some(t => t && tileHasFeatures(t.data))) {
        // countTile has no lines to count and uses its default extent here.
        // A missing neighbour is not proof: keep the partial/retry path.
        if (completeRailHalo) return {emptyRailHalo:true,atlasCoverage:'complete'};
        return {tiles,areas:[],stations:[],y,atlasCoverage:coverage(false)};
      }
      // One unlocalized physical composite carries both logical layers.
      // Preserve raw names for counting (label-language variants are not
      // interchangeable); the worker still reads each layer independently.
      const stationInputs = await around('standard_railway_text_stations');
      return {tiles,areas:stationInputs,stations:stationInputs,y,atlasCoverage:coverage(completeRailHalo&&stationInputs.every(Boolean))};
  },()=>new Worker(new URL(`track-worker.js${new URL(import.meta.url).search}`, import.meta.url)));
  maplibregl.addProtocol('atlastracks', async (params, controller) => {
    const coordinates = tileCoordinates(params.url);
    if (!coordinates || typeof Worker === 'undefined') return {data: new ArrayBuffer(0)};
    const {z, x, y} = coordinates, features = [];
    let extent = 4096, atlasCoverage;
    if (z === 14) {
      const result = await countZoom14(x, y, controller.signal);
      controller.signal.throwIfAborted();
      extent = result.extent;
      atlasCoverage = result.atlasCoverage;
      for (const p of result.points) features.push({x: p.x, y: p.y, p});
    }
    // A missing neighbour can change the number or its classification as
    // a station count. Keep the number for placement and sorting, and mark
    // the returned features even if the request will not be retried.
    const partial = atlasCoverage === 'partial' || atlasCoverage === 'retryable-partial';
    const layers = {atlas_track_counts: {features: features.map(({x: px, y: py, p}) => ({
      type: 1, geometry: [[Math.round(px), Math.round(py)]],
      tags: {tracks: p.tracks, ...(p.tunnel && {tunnel: true}), ...(p.station && {station: true}), ...(partial && {partial: true})},
    }))}};
    const out = encode.fromGeojsonVt(layers, {version: 2, extent});
    // Cache and retry decisions use the tile status, including empty tiles.
    return {data: out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength), atlasCoverage};
  });
  const sharedSpeeds = sharedSpeedReader(dataRoot, fetcher, Math.min(timeout, 3000));
  // Keep the provider bytes intact on failure. The tile may outlive the
  // retry delay, so compare a selected feature with the last successful
  // lookup even after another tile succeeds.
  let sharedSnapshot;
  function detailWay(feature) {
    const p = feature?.properties;
    if (!dataRoot || !p ||
        !['railway','axleRail','ownerRail'].includes(feature.source) ||
        (feature.sourceLayer ?? feature.layer?.['source-layer']) !== 'railway_line_high') return;
    return detailSpeedWay(p);
  }
  function acceptSharedSnapshot(snapshot) {
    if (sharedSnapshot === snapshot) return;
    sharedSnapshot = snapshot;
    // A successful read can resolve the warning even when none of a
    // retained tile's ways needs a correction or another render.
    if (onSharedSnapshot) queueMicrotask(onSharedSnapshot);
  }
  function matchesRecoveredSpeed(previous, candidate) {
    const id = detailWay(previous);
    if (!sharedSnapshot || !id || id !== detailWay(candidate) || previous.source !== candidate.source) return false;
    // Validate the observation using the same rule as the tile writer.
    // A lookup completed for another visible tile is insufficient. Wait
    // for the actual rendered feature, including removal of a road limit.
    const expected = {...previous.properties};
    correctSharedSpeed(expected, sharedSnapshot, id);
    return ['osm_version','feature','railway','maxspeed','speed_unit','speed_label','preferred_direction',
      'speed_scoped','speed_unscoped','speed_conflict','speed_highway','speed_snapshot']
      .every(k => expected[k] === candidate.properties[k]);
  }
  function trackStage(feature) {
    const id = detailWay(feature);
    if (!id) return;
    if (!sharedSnapshot) return {unavailable:'missing'};
    if (!sharedSnapshot.hasLifecycle) return {unavailable:'older'};
    return stageContext(feature.properties, sharedSnapshot, id);
  }
  function sharedSpeedCheck(feature) {
    const id = detailWay(feature);
    if (!id || feature.properties.speed_highway) return;
    if (!sharedSnapshot) return 'unavailable';
    if (sharedSnapshot.lifecycle.get(id)?.flagged) return 'status';
    if (sharedSnapshot.byWay.has(id)) return 'unapplied';
  }
  // Keep a URL, never the tile or its decoded features. A retained tile
  // needs another render only if the shared list recovered and applying
  // a row would change that very tile. Repeated failures use the same
  // shared read and cooldown as new viewport demand.
  const cachedRailBytes = key => snapshot?.cachedBytes(key) ?? pool.cachedBytes(key);
  function speedRecheck(url) {
    const key = railProviderTileURL(url, ORM);
    return {delay:SHARED_SPEED_RETRY, async ready() {
      if (!cachedRailBytes(key)) return false;
      const snapshot = await sharedSpeeds();
      if (!snapshot) return false;
      acceptSharedSnapshot(snapshot);
      const bytes = cachedRailBytes(key);
      if (!bytes) return false;
      const layer = readTile(bytes, ['railway_line_high']).layers.railway_line_high;
      for (let i = 0; i < layer?.length; i++) {
        const feature = layer.feature(i);
        if (feature.type === 2 && correctSharedSpeed(feature.properties, snapshot)) return true;
      }
      return false;
    }};
  }
  async function applySharedSpeeds(tile, signal, url, evidence) {
    signal?.throwIfAborted();
    const layer = tile.layers.railway_line_high;
    if (!layer?.length) return false;
    let snapshot;
    let changed = false;
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i);
      if (feature.type !== 2) continue;
      const id = detailSpeedWay(feature.properties);
      if (!id) continue;
      if (!snapshot) {
        snapshot = await waitForSignal(sharedSpeeds(), signal);
        if (snapshot) {
          acceptSharedSnapshot(snapshot);
          if (evidence) evidence.atlasCoverage = 'complete';
        } else if (evidence) evidence.speedRecheck = speedRecheck(url);
      }
      if (!snapshot) return false;
      if (correctSharedSpeed(feature.properties, snapshot, id)) changed = true;
    }
    return changed;
  }
  async function prepareRailEvidence(tile, signal, url, evidence) {
    let changed = dataRoot ? await applySharedSpeeds(tile, signal, url, evidence) : false;
    // The provider can emit "none" for one negative (e.g. railway:etcs=no)
    // with other system tags absent. Keep that code for inspection, out of
    // the slots used for whole-track claims. Atlas layers have their own
    // explicit declarations, even when they share a tile or protocol.
    for (const name of ['railway_line_high', 'signals_railway_line_low']) {
      const layer = tile.layers[name];
      if (!layer) continue;
      for (let i = 0; i < layer.length; i++) {
        const feature = layer.feature(i);
        if (feature.type !== 2) continue;
        const p = feature.properties;
        if (p.train_protection0 === 'none' && !p.train_protection1 && !p.train_protection2 &&
            !p.train_protection && !p['railway:train_protection']) {
          p.provider_protection_negative = p.train_protection0;
          delete p.train_protection0;
          changed = true;
        }
        if (p.train_protection_construction === 'none' && !p.train_protection_stages) {
          p.provider_construction_negative = p.train_protection_construction;
          delete p.train_protection_construction;
          changed = true;
        }
      }
    }
    return changed;
  }
  // Railway tiles (atlasrail) and any other provider source drawn as stored
  // (atlastext: signals, entrances, points of interest) load the rare Han of
  // their text values before they are drawn.
  for (const scheme of ['atlasrail','atlastext']) maplibregl.addProtocol(scheme,async (params,controller)=>{
    const url = params.url.slice(`${scheme}://`.length);
    if (params.type === 'json') {
      const data = await get(url,controller.signal,true);
      return {data:withMongolianVectorLayers({...data,tiles:data.tiles.map(t=>`${scheme}://${t}`)})};
    }
    // MapLibre transfers this buffer to its worker, detaching it. Keep the
    // cache's original for language changes, return visits and track counts.
    const data = (await get(url, controller.signal, false, visibleRailTilePriority(url, ORM))).slice(0);
    await storedGlyphs(data, url, controller.signal);
    if (scheme === 'atlasrail' && data.byteLength) {
      try {
        const tile = readTile(data, ['railway_line_high', 'signals_railway_line_low']);
        const evidence = {};
        const changed = await prepareRailEvidence(tile, controller.signal, url, evidence);
        controller.signal.throwIfAborted();
        return {data: encodeStoredTile(data, tile, changed), ...evidence};
      } catch (error) {
        controller.signal.throwIfAborted();
        // Optional decoration must not hide a railway tile.
        console.warn('Railway decoration unavailable:', error.message);
      }
    }
    return {data: markStoredMongolianLines(data)};
  });
  // Only an individual railway way can use the supplemental inspector.
  // Overview lines carry a profile directly on the grouped track layer.
  let loadingGauges;
  function loadingGaugeList() {
    loadingGauges ||= (dataRoot ? fetcher(new URL('loading-gauge.json', dataRoot)) : Promise.reject(new Error('no data location')))
      .then(response => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.json(); })
      .then(data => {
        const profiles = decodeLoadingGauges(data);
        return loadingInspector(data, profiles);
      })
      .catch(error => { console.warn('Loading gauge list unavailable:', error.message); loadingGauges = undefined; return null; });
    return loadingGauges;
  }
  async function loadingEvidence(id, currentProfile) {
    const inspect = await loadingGaugeList();
    return inspect?.(id, currentProfile) ?? null;
  }
  // Fetch the snapshot only for an individual track or a branch tile.
  function decodeAxles(data) {
    const base=decodeLoadingGauges(data,value=>Object.freeze(JSON.parse(value)));
    const extra=data.observations;
    if (extra === undefined) return {base,scope:'base'};
    try {
      if (extra.schema !== 1) throw new Error('Unknown axle fields format');
      const fields=decodeLoadingGauges(extra,value=>{
        readAxleFields(value);
        return value;
      });
      let only=0;
      for (const [id,value] of fields) {
        if (!Number.isSafeInteger(id) || id <= 0 || !value) throw new Error('Invalid axle way');
        if (!base.has(id)) only++;
      }
      if (fields.size !== extra.ways || only !== extra.supplementalOnly) throw new Error('Axle field counts differ');
      return {base,fields};
    } catch {
      // A broken extension must not erase the independent base records.
      return {base,scope:'unavailable'};
    }
  }
  let axleList;
  function axleValues() {
    axleList ||= (dataRoot ? fetcher(new URL('axle-load.json',dataRoot)) : Promise.reject(new Error('no data location')))
      .then(r=>{if(!r.ok) throw new Error(`HTTP ${r.status}`);return r.json();})
      .then(decodeAxles)
      // Do not repeatedly request a missing snapshot for every tile.
      .catch(error=>{console.warn('Axle load list unavailable:',error.message);return null;});
    return axleList;
  }
  async function axleTile(data, signal, url, evidence) {
    if(!data.byteLength) return data;
    const tile=readTile(data);
    await prepareRailEvidence(tile, signal, url, evidence);
    for(const [sourceLayer,layer] of Object.entries(tile.layers)) {
      const grouped=groupedRailwayLine({sourceLayer});
      if(!grouped && !['railway_line_high','branch_lines'].includes(sourceLayer)) continue;
      const list=grouped?null:await axleValues();
      for(let i=0;i<layer.length;i++) {
        const p=layer.feature(i).properties;
        const current=p.state==null || p.state==='present';
        const id=current && list && p.osm_way_count == null && (!p.osm_type || p.osm_type==='way') ? individualWayId(p) : undefined;
        const record=list?.base.get(id);
        const fields=list?.fields?.get(id);
        // Match one whole observation. A missing capacity in the lookup is
        // significant: the detail provider may have filled it from a class.
        const attrs=record || (fields ? {} : providerAxleProperties(p));
        for(const key of ['railway:track_class','track_class','maxaxleload','axle_load','axle_system','axle_highway','axle_lookup','axle_scope','axle_fields']) delete p[key];
        Object.assign(p,attrs);
        if(!grouped) p.axle_lookup=!current?'state':!list?'unavailable':record||fields?'matched':'missing';
        if(fields) p.axle_fields=fields;
        if(current && list?.scope) p.axle_scope=list.scope;
        delete p.axle_tonnes;
        delete p.axle_native;
        delete p.axle_units;
        delete p.axle_per_metre;
        const value=axleLoad(p);
        if(value) {p.axle_tonnes=value.tonnes;p.axle_native=value.nativeLabel;p.axle_units=value.nativeUnits;if(value.perMetre!==null)p.axle_per_metre=value.perMetre;}
      }
    }
    const result=encode(tile);
    return result.buffer.slice(result.byteOffset,result.byteOffset+result.byteLength);
  }
  maplibregl.addProtocol('atlasaxle',async(params,controller)=>{
    const url=params.url.replace(/^atlasaxle:\/\//,'');
    if(params.type==='json') {
      const data=await get(url,controller.signal,true);
      return {data:{...data,tiles:data.tiles.map(t=>`atlasaxle://${t}`)}};
    }
    const evidence = {};
    const data = await axleTile((await get(url,controller.signal)).slice(0),controller.signal,url,evidence);
    return {data:await storedGlyphs(data,url,controller.signal), ...evidence};
  });
  // Owner view: the railway tiles with each line's owner colour added
  // (owner_color, from the name; ownerColor).
  maplibregl.addProtocol('atlasowner',async (params,controller)=>{
    const url = params.url.replace(/^atlasowner:\/\//,'');
    if (params.type === 'json') {
      const data = await get(url,controller.signal,true);
      return {data:{...data,tiles:data.tiles.map(t=>`atlasowner://${t}`)}};
    }
    const data = await get(url, controller.signal);
    if (!data?.byteLength) return {data: new ArrayBuffer(0)};
    const tile = readTile(data);
    const evidence = {};
    await prepareRailEvidence(tile, controller.signal, url, evidence);
    for (const f of features(tile)) {
      const color = ownerColor(f.properties.owner);
      // A provider swatch without an owner name has no meaning on
      // the Atlas palette. It could reuse a different owner's colour.
      if (color) f.properties.owner_color = color;
      else delete f.properties.owner_color;
    }
    const result = encode(tile);
    return {data: await storedGlyphs(result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength),url,controller.signal), ...evidence};
  });
  maplibregl.addProtocol('atlasbase',async (params,controller)=>{
    const [,lang,url] = /^atlasbase:\/\/([^/]+)\/(.+)$/.exec(params.url) || [];
    if (!url) throw new Error('Invalid basemap request');
    // PMTiles keeps a failed header or directory request in its cache, so one
    // dropped connection would fail every tile under it until a reload. On a
    // transient failure the archive starts afresh (its header is read again)
    // and the request is tried twice more. Permanent responses, invalid data
    // and PMTiles exhausted ETag repair are never amplified by this wrapper.
    // `basemapArchive` makes the archive (with timed requests) for its URL.
    const archive = url.replace(/\/\d+\/\d+\/\d+$/,'');
    let result;
    for (let attempt = 0; ; attempt++) {
      controller.signal.throwIfAborted();
      if (basemapArchive && !pmtilesProtocol.tiles.has(archive)) pmtilesProtocol.tiles.set(archive, basemapArchive(archive));
      const requestedArchive = pmtilesProtocol.tiles?.get(archive);
      try { result = await pmtilesProtocol.tile({...params,url:`pmtiles://${url}`},controller); break; }
      catch (error) {
        if (controller.signal.aborted) throw controller.signal.reason;
        if (!isRetryableProviderError(error) || attempt >= basemapRetries.length) throw error;
        // Another consumer may already have replaced the failed shared archive.
        if (pmtilesProtocol.tiles?.get(archive) === requestedArchive) pmtilesProtocol.tiles?.delete(archive);
        await providerRetryDelay(basemapRetries[attempt], controller.signal);
      }
    }
    if (params.type === 'json') return {...result,data:withMongolianVectorLayers({...result.data,tiles:result.data.tiles.map(t=>t.replace('pmtiles://',`atlasbase://${lang}/`))})};
    const found = new Set();
    return {...result,data:await withGlyphs(localizeTile(result.data,lang,tileCoordinates(url),found),found,controller.signal)};
  });
  // A tile below the provider's first zoom, made from its children at that
  // zoom: points only (station tiles), duplicates across child buffers
  // dropped by ID and position. Missing IDs never identify duplicates.
  async function childTiles(requestURL, target, signal) {
    const match = /\/(\d+)\/(\d+)\/(\d+)(\.[a-z.]+)?$/i.exec(requestURL.pathname);
    const [z, x, y] = match.slice(1, 4).map(Number), n = 2 ** (target - z);
    const layers = {}, seen = new Set(), children = [];
    for (let dx = 0; dx < n; dx++) for (let dy = 0; dy < n; dy++) {
      const child = new URL(requestURL);
      child.pathname = requestURL.pathname.slice(0, match.index) + `/${target}/${x*n+dx}/${y*n+dy}${match[4] || ''}`;
      children.push(get(child.href,signal).then(data=>({dx,dy,data})));
    }
    for (const {dx,dy,data} of await Promise.all(children)) {
      const tile = readTile(data);
      for (const [name, layer] of Object.entries(tile.layers)) {
        const out = layers[name] ||= {features: []};
        for (let i = 0; i < layer.length; i++) {
          const f = layer.feature(i);
          if (f.type !== 1) continue;
          const scale = 4096 / f.extent;
          const geometry = f.loadGeometry().flat().map(p => [Math.round((dx*f.extent + p.x)*scale/n), Math.round((dy*f.extent + p.y)*scale/n)])
            .filter(([px, py]) => px >= 0 && px < 4096 && py >= 0 && py < 4096);
          if (!geometry.length) continue;
          const key = stationLabelKey(name, f);
          if (key !== null) {
            const copy = JSON.stringify([key, geometry]);
            if (seen.has(copy)) continue;
            seen.add(copy);
          }
          out.features.push({type:1, id:f.id, tags:f.properties, geometry});
        }
      }
    }
    const result = encode.fromGeojsonVt(layers, {version:2, extent:4096});
    return result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength);
  }
  // A station tile with its names in `lang`: the provider's tile in its
  // own names, merged with the translations any station still lacks.
  async function stationTile(url, lang, signal = new AbortController().signal, found) {
    let [address, fragment = ''] = url.split('#');
    const tiered = new URLSearchParams(fragment).get('stationtiers')==='1';
    const coordinates = tileCoordinates(address);
    const medium = tiered && coordinates && coordinates.z<8;
    if(medium){
      const physical=new URL(address);
      if(physical.origin!==new URL(ORM).origin || !/^\/standard_railway_text_stations\/\d+\/\d+\/\d+(?:\.pbf)?$/.test(physical.pathname) || coordinates.z<6)
        throw new Error('Invalid tiered station tile');
      physical.pathname=physical.pathname.replace('/standard_railway_text_stations/','/standard_railway_text_stations_med/');
      address=physical.href;
    }
    const target = medium ? 7 : Number(new URLSearchParams(fragment).get('underzoom'));
    const underzoom = coordinates && Number.isInteger(target) && target > coordinates.z ? target : 0;
    url = address;
    // The public station XYZ response is now composite. Only the logical
    // station layer belongs to this atlasstation source; unrelated station
    // areas/entrances/interlockings may reuse OSM IDs and must not enter the
    // translation merge or receive synthetic station label attributes.
    const stationURL=new URL(url), stationPath=/^\/(standard_railway_text_stations(?:_low|_med)?)\/\d+\/\d+\/\d+(?:\.pbf)?$/.exec(stationURL.pathname);
    const sourceLayer=stationURL.origin===new URL(ORM).origin&&!stationURL.username&&!stationURL.password&&stationPath?stationPath[1]:undefined;
    // Other providers may use arbitrary paths (e.g. /med) for their station
    // layer. Preserve the existing adapter instead of inferring their schema.
    const stationFeatures = tile => sourceLayer?sourceFeatures(tile,sourceLayer):features(tile);
    const candidates = stationLanguages(lang), fetched = new Set();
    let primary, primaryData, targets;
    for (;;) {
      // Fetch the first listed language some station could still use.
      const wanted = primary && new Set([...targets.values()].flatMap(p => p ? stationPending(p,lang,fetched) : []));
      const candidate = primary ? candidates.find(c=>!fetched.has(c) && wanted.has(c)) : candidates[0];
      if (!candidate) break;
      fetched.add(candidate);
      signal.throwIfAborted();
      const requestURL = new URL(url);
      if(candidate === 'local') requestURL.searchParams.delete('lang');
      else requestURL.searchParams.set('lang',candidate);
      let translated, data;
      try { data=await (underzoom ? childTiles(requestURL, underzoom, signal) : get(requestURL.href,signal)); translated=readTile(data,sourceLayer?[sourceLayer]:undefined); }
      catch(error) {
        if(!primary || signal.aborted) throw error;
        // One unavailable translation must not hide an otherwise loaded station.
        console.warn('Station translation unavailable',candidate,error.message);
        continue;
      }
      if (!primary) {
        primary=translated; primaryData=data;
        try { locateFeatures(primary,tileCoordinates(url),sourceLayer); }
        catch (error) { console.error('Station labels unavailable:', error?.message || String(error)); }
        // A feature's own translation needs no join, even without an ID.
        for (const f of stationFeatures(primary)) mergeStationTranslation(f.properties, f.properties, candidate);
        targets = stationTranslations(primary, sourceLayer);
        continue;
      }
      const byId = stationTranslations(translated, sourceLayer);
      for (const [key, p] of targets) {
        if (p) mergeStationTranslation(p, byId.get(key), candidate);
      }
    }
    // Rename ONLY the normalized medium station layer, after localization and
    // geometry processing against its real physical source. Other layers never
    // become station labels. Keep full typed ID, extent and geometry unchanged.
    const normalize = tile => {
      if(!medium)return tile;
      const layer=tile.layers.standard_railway_text_stations_med;
      const name='standard_railway_text_stations';
      return {layers:layer?{[name]:{...layer,name}}:{}};
    };
    try { return writeLabels(normalize(primary),lang,found,medium?'standard_railway_text_stations':sourceLayer); }
    catch (error) {
      console.error('Station labels unavailable:', error?.message || String(error));
      if(!medium)return primaryData.slice(0);
      const result=encode(normalize(readTile(primaryData,[sourceLayer])));
      return result.buffer.slice(result.byteOffset,result.byteOffset+result.byteLength);
    }
  }
  maplibregl.addProtocol('atlasstation',async (params,controller)=>{
    let [,lang,url] = /^atlasstation:\/\/([^/]+)\/(.+)$/.exec(params.url) || [];
    if (!url) throw new Error('Invalid station request');
    const signal = controller.signal;
    if (params.type === 'json') {
      // A fragment on the source URL (never requested) can override the
      // provider's zoom range. underzoom=N builds tiles below zoom N from
      // their zoom-N children, for providers that return nothing there.
      const [address, fragment = ''] = url.split('#');
      const data = await get(address,signal,true), {underzoom, ...ranges} = zoomOverrides(fragment);
      const tiered = new URLSearchParams(fragment).get('stationtiers')==='1';
      const suffix = tiered ? '#stationtiers=1' : underzoom ? `#underzoom=${underzoom}` : '';
      return {data:{...data,...ranges,tiles:data.tiles.map(t=>`atlasstation://${lang}/${t}${suffix}`)}};
    }
    const found = new Set();
    return {data:await withGlyphs(await stationTile(url,lang,controller.signal,found),found,controller.signal)};
  });
  function retainTileRead(protocolURL) {
    if(protocolURL.startsWith('atlastracks://')){
      const tile=tileCoordinates(protocolURL);
      if(tile?.z===14)return countZoom14.retainPending(tile.x,tile.y);
      return;
    }
    const [,url] = /^(?:atlasrail|atlastext):\/\/(https?:\/\/.+)$/i.exec(protocolURL) || [];
    if (!url || !tileCoordinates(url)) return;
    const address=railProviderTileURL(url, ORM);
    return snapshot?.retainActive(address) ?? pool.retainActive(address);
  }
  return {axleTile, stationTile, loadingEvidence, sharedSpeedCheck, matchesRecoveredSpeed, trackStage, retainTileRead, requestStats:pool.stats, originPaused:pool.originPaused, dispose(){snapshot?.dispose();pool.dispose();}};
}
