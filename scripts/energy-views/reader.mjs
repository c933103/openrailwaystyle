// Staging reader for a pinned manifest and a seekable local pack. The
// caller supplies the transport. No URL or host is implicit in either file.
import {createAssetCache, readAssetBytes, waitForSignal, withAssetDeadline} from '../../styles/asset-request.mjs';
import {ByteCache} from '../../styles/byte-cache.mjs';
import {ENERGY_SOURCES} from '../energy-network-schema.mjs';
import {address, child, FORMAT, LIMIT, PAGE, REF, RANGE, HASH, reference} from './format.mjs';
import {MAX_RAW, decodeDisplay, inspectionFeature} from './tile.mjs';

const digest = /^[a-f0-9]{64}$/;
const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
const invalid = () => Error('Invalid energy view manifest');

async function check(bytes, expected, size) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length >= LIMIT ||
      (size !== undefined && bytes.length !== size) ||
      hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))) !== expected)
    throw Error('Energy response size or digest mismatch');
  return bytes;
}

function parse(bytes) {
  const m = JSON.parse(new TextDecoder().decode(bytes));
  if (m?.format !== FORMAT || !digest.test(m.source) || !digest.test(m.tilesSha256) || !digest.test(m.sha256) ||
      !Number.isSafeInteger(m.tileBytes) || m.tileBytes < 1 || m.tileBytes >= m.size ||
      !m.selectionFilters?.region || !m.selectionFilters?.gap ||
      !Number.isSafeInteger(m.size) || m.size <= 0 || !Number.isSafeInteger(m.tiles) || m.tiles <= 0)
    throw invalid();
  const roots = new Map();
  for (const {minzoom,maxzoom} of Object.values(ENERGY_SOURCES)) {
    for (let z = minzoom; z <= maxzoom; z++) {
      const value = m.roots?.[z];
      if (value === null) roots.set(z, null);
      else {
        if (typeof value !== 'string' || value.length !== 2 * REF || !/^[a-f0-9]+$/.test(value)) throw invalid();
        const ref = Uint8Array.from(value.match(/../g), pair => parseInt(pair, 16));
        if (reference(ref, m.size).size > PAGE) throw invalid();
        roots.set(z, ref);
      }
    }
  }
  if (!roots.get(20) || Object.keys(m.roots).length !== roots.size) throw invalid();
  return {roots, size:m.size, tileBytes:m.tileBytes};
}

const inflate = bytes => readAssetBytes(
  new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')), MAX_RAW
);

export function createViewReader({manifestSha256, manifest, range, active, timeout = 20000}) {
  if (!digest.test(manifestSha256)) throw invalid();
  const once = createAssetCache(1), pending = createAssetCache(0);
  const cache = new ByteCache({maxEntries:512, maxBytes:8 * 1024 * 1024});
  function ready(signal) {
    signal?.throwIfAborted();
    if (!active()) throw new DOMException('Power inactive', 'AbortError');
  }
  // Coalesce simultaneous reads. Each caller can cancel independently.
  // Only verified, complete bytes enter the bounded cache.
  function load(ref, signal) {
    ready(signal);
    const hash = hex(ref.sha256), key = [ref.start, ref.size, hash].join('/');
    if (cache.has(key)) return cache.get(key);
    return waitForSignal(pending(key, async () => {
      const bytes = await withAssetDeadline(timeout, async abort =>
        check(await range(ref.start, ref.size, abort), hash, ref.size));
      cache.set(key, bytes);
      return bytes;
    }), signal);
  }

  async function block(ref, signal) {
    if (ref.size <= RANGE) return load(ref, signal);
    const head = await load({...ref, size:RANGE}, signal);
    ready(signal);
    const n = Math.ceil(ref.size / RANGE) - 1;
    if (n * HASH >= RANGE) throw Error('Invalid energy range count');
    const tails = await Promise.all(Array.from({length:n}, (_, i) => {
      const offset = (i + 1) * RANGE;
      return load({start:ref.start + offset, size:Math.min(RANGE, ref.size - offset),
        sha256:head.subarray(i * HASH, (i + 1) * HASH)}, signal);
    }));
    const bytes = new Uint8Array(ref.size - n * HASH);
    bytes.set(head.subarray(n * HASH));
    for (let i = 0; i < n; i++) bytes.set(tails[i], (i + 1) * RANGE - n * HASH);
    return bytes;
  }

  async function lookup(z, x, y, signal) {
    ready(signal);
    const key = address(z, x, y);
    const index = await waitForSignal(once('manifest', () => withAssetDeadline(timeout,
      async abort => parse(await check(await manifest(abort), manifestSha256)))), signal);
    if (!index.roots.has(z)) throw Error('Invalid energy zoom');
    let ref = index.roots.get(z), end = index.size;
    for (let i = Math.ceil(z / 2) - 1; i >= 0 && ref; i--) {
      const page = reference(ref, end);
      if (page.start < index.tileBytes || page.size > PAGE) throw Error('Oversized energy page');
      const bytes = await load(page, signal);
      ref = child(bytes, Math.floor(key / 16 ** i) % 16);
      end = page.start;
    }
    ready(signal);
    if (!ref) return null;
    const leaf = reference(ref, Math.min(end, index.tileBytes)), data = await block(leaf, signal);
    ready(signal);
    if (data[0] === 0) return {body:data.subarray(1)};
    if (data[0] !== 1) throw Error('Invalid energy view block');
    return {body:data.subarray(REF + 1), source:reference(data.subarray(1, REF + 1), leaf.start)};
  }

  async function protocol({url}, controller) {
    if (!active()) return {data:new ArrayBuffer(0)};
    const match = /^energynetwork:\/\/(overview|context|detail|equipment)\/(\d+)\/(\d+)\/(\d+)$/.exec(url);
    if (!match) throw Error('Invalid energy tile');
    const {minzoom, maxzoom} = ENERGY_SOURCES[match[1]], [z,x,y] = match.slice(2).map(Number);
    if (z < minzoom || z > maxzoom) throw Error('Invalid energy tier');
    const {signal} = controller;
    const tile = await lookup(z, x, y, signal);
    if (!tile) return {data:new ArrayBuffer(0)};
    const raw = await inflate(tile.body);
    ready(signal);
    const bytes = tile.source ? decodeDisplay(raw, z, x, y, manifestSha256) : raw;
    // MapLibre transfers ownership. Never detach a shared cache entry.
    return {data:bytes.slice().buffer};
  }

  async function inspect(locator, signal) {
    const match = /^([a-f0-9]{64})\/(\d+)\/(\d+)\/(\d+)\/(\d+)$/.exec(locator);
    if (!match || match[1] !== manifestSha256) throw Error('Stale energy selection');
    const [z,x,y,i] = match.slice(2).map(Number);
    const tile = await lookup(z, x, y, signal);
    if (!tile?.source) throw Error('Missing energy selection');
    const full = await block(tile.source, signal);
    if (full[0] !== 0) throw Error('Invalid energy source');
    const raw = await inflate(full.subarray(1));
    ready(signal);
    return inspectionFeature(raw, z, x, y, i);
  }
  return {protocol, inspect};
}
