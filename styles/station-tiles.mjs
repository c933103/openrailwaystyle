// Optional delivery layout for a verified station snapshot. One bit per
// possible tile at z3–7 keeps the whole index below the metadata limit,
// even if every tile has stations. Rows run west to east, then north to south.
import Pbf from 'pbf';
import {readAssetBytes} from './asset-request.mjs';
import {ByteCache} from './byte-cache.mjs';
import {createRequestPool} from './request-pool.mjs';

// One tile must fit in the entire decoded cache. Leave room for growth
// beyond the largest current z3 tile (about 7.5 MiB).
export const STATION_TILE_LIMIT = 16 * 1024 * 1024;
const FILE_LIMIT = STATION_TILE_LIMIT + 65536; // Include gzip framing on incompressible tiles.
export const COVERAGE_BYTES = (4 ** 8 - 4 ** 3) / 3 / 8;
export const stationTileOffset = (z, x, y) => (4 ** z - 4 ** 3) / 3 + y * 2 ** z + x;

function coverageFor({generation, coverage}, count, bundles) {
  if (typeof generation !== 'string' || !/^[0-9a-f]{64}$/.test(generation) ||
      typeof coverage !== 'string' || coverage.length !== Math.ceil(COVERAGE_BYTES / 3) * 4) return null;
  let bytes;
  try { bytes = atob(coverage); } catch { return null; }
  if (bytes.length !== COVERAGE_BYTES) return null;
  const has = (z, x, y) => {
    const i = stationTileOffset(z, x, y);
    return Boolean(bytes.charCodeAt(i >> 3) & (1 << (i & 7)));
  };
  let found = 0;
  const parents = new Set();
  for (let z = 3; z <= 7; z++) {
    const n = 2 ** z;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (!has(z, x, y)) continue;
      found++;
      parents.add(`${x >> (z - 3)}/${y >> (z - 3)}`);
    }
  }
  if (found !== count || parents.size !== bundles.length || !bundles.every(key => parents.has(key))) return null;
  return has;
}

// Staging parses every tile. Check the layer and message boundaries on
// receipt without building a second copy of every station's tags and IDs.
function hasStationPoints(bytes) {
  const tile = new Pbf(bytes);
  let found = false;
  tile.readFields((tag, _, pbf) => {
    if (tag !== 3 || pbf.type !== Pbf.Bytes) return;
    const layer = new Pbf(pbf.readBytes());
    const fields = layer.readFields((field, result, message) => {
      if (message.type !== Pbf.Bytes) return;
      if (field === 1) result.name = message.readString();
      if (field === 2) result.features = true;
    }, {});
    if (layer.pos !== layer.length) throw new Error('Truncated station layer');
    if (fields.name === 'atlas_station_points' && fields.features) found = true;
  });
  return tile.pos === bytes.length && found;
}

async function decodeTile(response, signal) {
  // A .gz file is normally delivered intact. A CDN can also advertise
  // gzip as the HTTP encoding, which fetch removes before exposing the body.
  let stream = response.body, bytes;
  if (/\bgzip\b/i.test(response.headers.get('content-encoding'))) {
    const body = await readAssetBytes(stream, FILE_LIMIT);
    if (body[0] === 31 && body[1] === 139) stream = new Response(body).body;
    else bytes = body;
  }
  if (!bytes) {
    const decoded = stream.pipeThrough(new DecompressionStream('gzip'), {signal});
    bytes = await readAssetBytes(decoded, STATION_TILE_LIMIT);
  }
  if (bytes.length > STATION_TILE_LIMIT) throw new Error('Station tile exceeds byte limit');
  if (!hasStationPoints(bytes)) throw new Error('Invalid station point layer');
  return bytes.buffer;
}

// Available from the existing tile-labels bundle so neither renderer has
// to fetch another script or carry a second copy of the transport queue.
export function createStationTileReader({index, manifest, root, fetcher, fallback, logger}) {
  const layout = index.tilesV1;
  if (!layout) return fallback;
  const has = coverageFor(layout, manifest.tiles, index.bundles);
  if (!has) {
    logger.warn?.('Invalid station tile coverage, using the complete bundles');
    return fallback;
  }
  const base = new URL(`tiles/${layout.generation}/`, root);
  const pool = createRequestPool({
    retries: [], timeout: 20000, perOrigin: 6,
    cache: new ByteCache({maxBytes: STATION_TILE_LIMIT, maxEntries: 64}),
    fetcher: async (url, {signal}) => {
      const response = await fetcher(url, {signal, redirect: 'error'});
      if (!response.ok) return response;
      if (response.status !== 200 || !response.body ||
          Number(response.headers.get('content-length')) > FILE_LIMIT) {
        void response.body?.cancel().catch(() => {});
        throw new Error('Incomplete station tile response');
      }
      return {ok: true, arrayBuffer: () => decodeTile(response, signal)};
    }
  });
  return {async tile(z, x, y, signal) {
    signal?.throwIfAborted();
    if (!has(z, x, y)) return null;
    const url = new URL(`${z}/${x}/${y}.pbf.gz`, base);
    try {
      const bytes = await pool.get(url, signal);
      signal?.throwIfAborted();
      return bytes.slice(0); // MapLibre transfers and detaches the returned buffer.
    } catch (error) {
      signal?.throwIfAborted();
      // A tab can outlive its generation on Pages. Only a retired path
      // should ask for a full archive. Propagate outages and corrupt tiles.
      if (error.status !== 404 && error.status !== 410) throw error;
      const tile = await fallback.tile(z, x, y, signal);
      if (!tile?.byteLength) throw error;
      return tile;
    }
  }};
}
