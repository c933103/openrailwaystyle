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
export const BUNDLE_FORMAT = 'atlas-tile-bundle-1';
const MAGIC = [0x41, 0x54, 0x42, 0x31];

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
    if (body + offset + size > bytes.length) throw new Error('Truncated tile bundle');
    result.set(`${z}/${x}/${y}`, bytes.subarray(body + offset, body + offset + size));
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
// last `keep` geographic parent groups stay decoded (both bands if read).
// For authenticated bands, pending reads remain coalesced until settlement
// even if their parent is evicted; the validated station index has at most
// 64 parents and two bands per parent. Non-banded readers keep their old
// admission semantics. A failed index or bundle is fetched
// again by the next tile that needs it.
export function createBundleReader({root, fetcher = fetch, keep = 24, decompress = gunzip, validatedBundleIndex, bundleIdentity, bandIdentity}) {
  let index=validatedBundleIndex
    ? Promise.resolve({zoom:validatedBundleIndex.zoom,bundles:new Set(validatedBundleIndex.bundles)})
    : undefined;
  const bundles = new Map(), inFlight = bandIdentity ? new Map() : null;
  const url = path => new URL(path, root).href;
  const readIndex = () => index ||= fetcher(url('index.json')).then(async response => {
    if (!response.ok) throw new Error(`Tile index returned ${response.status}`);
    const data = await response.json();
    return Array.isArray(data.bundles)
      ? {zoom: data.zoom, bundles: new Set(data.bundles)}
      : {tiles: new Set(Array.isArray(data.tiles) ? data.tiles : [])};
  }).catch(error => { index = undefined; throw error; });
  const groupKey = key => bandIdentity ? key.replace(/\.(coarse|detail)$/, '') : key;
  const touchGroup = key => {
    const parent = groupKey(key), group = bundles.get(parent) ?? new Map();
    bundles.delete(parent); bundles.set(parent, group);
    while (bundles.size > keep) bundles.delete(bundles.keys().next().value);
    return group;
  };
  const readBundle = key => {
    const group = touchGroup(key);
    if (group.has(key)) return group.get(key);
    const existing = inFlight?.get(key);
    if (existing) { group.set(key, existing); return existing; }
    const identity = (bandIdentity ?? bundleIdentity)?.get(key);
    const memberPath = identity?.immutable ? `members/${identity.expected}/${key}.bundle.gz` : `${key}.bundle.gz`;
    const location = new URL(memberPath, root);
    if (identity && !identity.immutable) location.searchParams.set('atb1', identity.expected);
    const pending = fetcher(location.href).then(async response => {
      if (!response.ok) throw new Error(`Tile bundle returned ${response.status}`);
      const bytes = await decompress(await response.arrayBuffer());
      if (identity && await identity.digest(bytes) !== identity.expected)
        throw new Error('Station bundle does not belong to the selected release');
      return decodeBundle(bytes);
    });
    inFlight?.set(key,pending);
    group.set(key,pending);
    pending.then(() => {
      if (inFlight?.get(key) === pending) inFlight.delete(key);
    }, () => {
      if (inFlight?.get(key) === pending) inFlight.delete(key);
      const current = bundles.get(groupKey(key));
      if (current?.get(key) === pending) {
        current.delete(key);
        if (!current.size) bundles.delete(groupKey(key));
      }
    });
    return pending;
  };
  async function tile(z, x, y, signal) {
    const known = await readIndex();
    signal?.throwIfAborted();
    const key = `${z}/${x}/${y}`;
    if (known.tiles) {
      if (!known.tiles.has(key)) return null;
      const response = await fetcher(url(`${key}.pbf.gz`), {signal});
      if (!response.ok) throw new Error(`Tile returned ${response.status}`);
      return decompress(await response.arrayBuffer());
    }
    const bundle = bundleKey(z, x, y, known.zoom);
    if (!bundle || !known.bundles.has(bundle)) return null;
    const parent = `${known.zoom}/${bundle}`;
    const member = bandIdentity ? parent + (z===known.zoom ? '.coarse' : '.detail') : parent;
    // Explicit null is an authoritative empty band; a missing map entry is invalid metadata.
    if (bandIdentity && bandIdentity.get(member)===null) return null;
    if (bandIdentity && !bandIdentity.has(member)) throw new Error('Missing station band identity');
    const tiles = await readBundle(member);
    signal?.throwIfAborted();
    const bytes = tiles.get(key);
    return bytes ? bytes.slice().buffer : null;
  }
  return {tile};
}
