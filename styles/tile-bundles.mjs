// Snapshot tiles packed into bundles, one per tile at the bundle zoom (all
// finer tiles under it). Tens of thousands of tiles become a few thousand
// files, which keeps the published branch, its checkout and the site deploy
// small, and gzip compresses neighbouring tiles together. A bundle is fetched
// whole, so no HTTP range request is needed (Pages applies ranges to its
// gzip-encoded responses).
//
// Files are <bundle zoom>/<x>/<y>.bundle.gz, listed by x/y in index.json.
// Container, gzip-compressed as a file: "ATB1", the header's byte length
// (uint32, little-endian), a JSON header {"tiles": [[z, x, y, offset, length],
// ...]} and the tile bytes. Identical tiles share their bytes.
import {createAssetBudget, createAssetCache, waitForSignal, withAssetDeadline} from './asset-request.mjs?v=20270101-canvas-range-snapshots';

export const BUNDLE_FORMAT = 'atlas-tile-bundle-1';
const MAGIC = [0x41, 0x54, 0x42, 0x31];
// All snapshot readers in the page share this decoded-payload budget.
// A bundle's subarrays retain its entire backing store; compressed size
// and adding individual tile lengths (which may alias) are not valid weights.
// Pending reads, browser HTTP cache, map tile copies and object overhead
// are separate from this completed-payload limit.
export const SNAPSHOT_BUNDLE_CACHE_BYTES = 64 * 1024 * 1024;
const snapshotBundleBudget = createAssetBudget(SNAPSHOT_BUNDLE_CACHE_BYTES, 256);

export const bundleKey = (z, x, y, zoom) => z < zoom ? null : `${x >> (z - zoom)}/${y >> (z - zoom)}`;

export function encodeBundle(tiles) {
  const parts = [], offsets = new Map(), header = [];
  let offset = 0;
  for (const [key, data] of tiles) {
    const [z, x, y] = key.split('/').map(Number), bytes = new Uint8Array(data);
    const content = String.fromCharCode(...bytes.subarray(0, 64)) + bytes.length;
    let shared = offsets.get(content)?.find(entry => entry.bytes.length === bytes.length && entry.bytes.every((b, i) => b === bytes[i]));
    if (!shared) {
      shared = {bytes, offset};
      offsets.set(content, [...(offsets.get(content) || []), shared]);
      parts.push(bytes);
      offset += bytes.length;
    }
    header.push([z, x, y, shared.offset, bytes.length]);
  }
  const json = new TextEncoder().encode(JSON.stringify({tiles: header}));
  const out = new Uint8Array(8 + json.length + offset), view = new DataView(out.buffer);
  out.set(MAGIC, 0);
  view.setUint32(4, json.length, true);
  out.set(json, 8);
  let at = 8 + json.length;
  for (const bytes of parts) { out.set(bytes, at); at += bytes.length; }
  return out;
}

export function decodeBundle(data) {
  const bytes = new Uint8Array(data);
  if (bytes.length < 8 || MAGIC.some((b, i) => bytes[i] !== b)) throw new Error('Not a tile bundle');
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true);
  if (8 + length > bytes.length) throw new Error('Truncated tile bundle');
  const {tiles} = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length)));
  const body = 8 + length, result = new Map();
  for (const [z, x, y, offset, size] of tiles) {
    if (![z, x, y, offset, size].every(value => Number.isSafeInteger(value) && value >= 0))
      throw new Error('Invalid tile bundle entry');
    if (body + offset + size > bytes.length) throw new Error('Truncated tile bundle');
    const key = `${z}/${x}/${y}`;
    if (result.has(key)) throw new Error('Duplicate tile bundle entry');
    result.set(key, bytes.subarray(body + offset, body + offset + size));
  }
  return result;
}

const gunzip = async data => {
  const bytes = new Uint8Array(data);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return data;
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
};

// tile(z, x, y, signal) resolves with a copy of the tile's bytes (MapLibre
// detaches what it receives), or null where the snapshot has none. The index
// says which bundles exist; an index without `bundles` (the per-tile layout
// of earlier snapshots, or the empty index of a site deployed before the
// first build) is read tile by tile. Bundles are shared by all tiles under
// them, so a bundle request is not cancelled with one tile's request; the
// last `keep` bundles stay decoded. A failed index or bundle is fetched
// again by the next tile that needs it.
export function createBundleReader({root, fetcher = fetch, keep = 24, decompress = gunzip, validatedBundleIndex, bundleIdentity, bundleLookup, timeout = 20000, cacheBudget = snapshotBundleBudget}) {
  let indexRead, index=validatedBundleIndex
    ? {zoom:validatedBundleIndex.zoom,bundles:new Set(validatedBundleIndex.bundles)}
    : undefined;
  const bundles = createAssetCache(keep,{budget:cacheBudget,weight:value=>value.bytes});
  const url = path => new URL(path, root).href;
  // A stalled shared read must not pin a rejected or perpetually pending
  // snapshot for every future viewport. A single tile cannot cancel it.
  const shared = (path, decode) => withAssetDeadline(timeout, async signal => {
    const response = await fetcher(url(path), {signal});
    return decode(response);
  });
  const readIndex = () => indexRead ||= shared('index.json', async response => {
    if (!response.ok) throw new Error(`Tile index returned ${response.status}`);
    const data = await response.json();
    // Optional dataset-specific validation and routing. Use the same cache,
    // deadlines and cancellation semantics for variable-depth bundle trees.
    if (bundleLookup) return {lookup: bundleLookup(data)};
    if (Array.isArray(data?.bundles)) {
      if (!Number.isInteger(data.zoom) || data.zoom < 0 || data.zoom > 30) throw new Error('Invalid tile index zoom');
      return {zoom: data.zoom, bundles: new Set(data.bundles)};
    }
    if (Array.isArray(data?.tiles)) return {tiles: new Set(data.tiles)};
    throw new Error('Invalid tile index');
  }).then(value => index = value).finally(() => { indexRead = undefined; });
  const readBundle = key => bundles(key, () => {
    const identity = bundleIdentity?.get(key);
    const memberPath = identity?.immutable ? `members/${identity.expected}/${key}.bundle.gz` : `${key}.bundle.gz`;
    const location = new URL(memberPath, root);
    if (identity && !identity.immutable) location.searchParams.set('atb1', identity.expected);
    // Keep a shared, independently bounded read until its digest has passed.
    // Cancelling one viewport consumer must not discard another's work.
    return shared(location.href, async response => {
      if (!response.ok) throw new Error(`Tile bundle returned ${response.status}`);
      const bytes = await decompress(await response.arrayBuffer());
      if (identity && await identity.digest(bytes) !== identity.expected)
        throw new Error('Station bundle does not belong to the selected release');
      return {tiles:decodeBundle(bytes),bytes:bytes.byteLength};
    });
  });
  async function tile(z, x, y, signal) {
    signal?.throwIfAborted();
    const known = index ?? await waitForSignal(readIndex(), signal);
    signal?.throwIfAborted();
    const key = `${z}/${x}/${y}`;
    if (known.tiles) {
      if (!known.tiles.has(key)) return null;
      // Legacy first-party snapshots are still published. Unlike a shared
      // bundle, this work belongs to the one tile consumer, so propagate its
      // cancellation and independently bound headers, body and decoding.
      return withAssetDeadline(timeout, async ownSignal => {
        const response = await fetcher(url(`${key}.pbf.gz`), {signal:ownSignal});
        ownSignal.throwIfAborted();
        if (!response.ok) throw new Error(`Tile returned ${response.status}`);
        const bytes = await response.arrayBuffer();
        ownSignal.throwIfAborted();
        const data = await decompress(bytes);
        ownSignal.throwIfAborted();
        return data;
      },'Snapshot tile timed out',signal);
    }
    let path;
    if (known.lookup) path = known.lookup(z, x, y);
    else {
      const bundle = bundleKey(z, x, y, known.zoom);
      if (bundle && known.bundles.has(bundle)) path = `${known.zoom}/${bundle}`;
    }
    if (!path) return null;
    const {tiles} = await waitForSignal(readBundle(path), signal);
    signal?.throwIfAborted();
    const bytes = tiles.get(key);
    return bytes ? bytes.slice().buffer : null;
  }
  return {tile};
}
