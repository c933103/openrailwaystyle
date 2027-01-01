import {createRequestPool} from './request-pool.mjs';
import {ByteCache} from './byte-cache.mjs';
import {readAssetBytes} from './asset-request.mjs';
import {decodeBundle} from './tile-bundles.mjs';
import {indexRailParent, snapshotTileRequest, sliceRailParent} from './rail-snapshot-tiles.mjs';
import {validProviderVectorTile} from './vector-tile-validation.mjs';

const MiB = 1024**2;
const archive = 'https://raw.githubusercontent.com/c933103/openrailwaystyle';
export const SNAPSHOT_MANIFEST = archive+'/rail-snapshot-data/current.json';
const hash = /^[0-9a-f]{64}$/;
const sha256 = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
  byte => byte.toString(16).padStart(2,'0')).join('');
const json = bytes => JSON.parse(new TextDecoder().decode(bytes));
const sliceKey = ({layer,z,x,y}) => `${layer}/${z}/${x}/${y}`;
const invalid = () => new Error('Invalid Atlas rail snapshot');

// One release pointer on the project's data branch, pinned for this page.
// Its regional directories and packs are immutable. No arbitrary hosts or tile coordinates in requests
// to the archive. Verify compressed bytes before bounded decompression.
export function createRailSnapshot({fetcher=fetch,timeout=12000,now=Date.now,defer}) {
  const root = SNAPSHOT_MANIFEST;
  const parents = new ByteCache({maxBytes:12*MiB,maxEntries:6});
  const slices = new ByteCache({maxBytes:8*MiB,maxEntries:128});
  async function download(url,{signal},retry = true) {
    let bytes;
    try {
      const response = await fetcher(url,{signal,redirect:'error',credentials:'omit',referrerPolicy:'no-referrer'});
      if (!response.ok) return response;
      if (response.status !== 200 || !response.body) {
        void response.body?.cancel().catch(()=>{});
        throw invalid();
      }
      bytes = await readAssetBytes(response.body,url === root ? 128*1024 : 4*MiB);
    } catch (error) {
      // A single manifest or pack can serve many visible tiles. Retry one
      // interrupted transfer for all its readers inside the original timeout.
      // HTTP failures, bad data and cancelled requests do not get this retry.
      if (!retry || !(error instanceof TypeError) || signal.aborted || pool.originPaused(root)) throw error;
      return download(url,{signal},false);
    }
    return {ok:true,async arrayBuffer(){
      if (url === root) return bytes.buffer;
      if (await sha256(bytes) !== url.split('/').at(-1)) throw invalid();
      signal.throwIfAborted();
      const decoded = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      return (await readAssetBytes(decoded,16*MiB)).buffer;
    }};
  }
  const pool = createRequestPool({timeout,now,defer,retries:[],cache:new ByteCache({maxBytes:16*MiB,maxEntries:64}),
    fetcher:download});
  let release, retryManifestAt = 0;
  // Derived tiles keep the original bytes until the bounded cache evicts
  // them. An unrelated provider cooldown must not hide already cached data.
  function cachedBytes(address) {
    const request = snapshotTileRequest(address);
    return request && slices.get(sliceKey(request));
  }
  function manifest(bytes) {
    const m = json(bytes);
    return m.format === 'atlas-rail-1' && m.world === true && /^[a-f0-9]{40}$/.test(m.revision) &&
      /^\d{8}T\d{6}Z-[1-9]\d*$/.test(m.source) &&
      Date.parse(m.fromUTC) <= Date.parse(m.throughUTC) &&
      Number.isSafeInteger(m.tileCount) && m.tileCount > 0 &&
      Number.isSafeInteger(m.packCount) && m.packCount > 0 && m.packCount <= m.tileCount &&
      m.regions?.overview && Object.keys(m.regions).length === m.regionCount &&
      Object.entries(m.regions).every(([region,h])=>hash.test(h) &&
        (region === 'overview' || /^(?:[0-9]|[12][0-9]|3[01])-(?:[0-9]|[12][0-9]|3[01])$/.test(region)));
  }
  async function read(request,address,signal,priority) {
    signal?.throwIfAborted();
    const {key,family,region} = request;
    const id = sliceKey(request);
    if (slices.has(id)) return slices.get(id);
    if (!release) {
      if (now()<retryManifestAt || pool.originPaused(root)) throw invalid();
      try {
        const bytes = await pool.get(root,signal,{priority,validate:manifest});
        release ??= json(bytes);
      } catch (error) {
        // Coalesce the initial outage, then allow the first visible-tile
        // retry to reach Atlas. The pool still enforces server cooldowns.
        if (!signal?.aborted) retryManifestAt = now()+5000;
        throw error;
      }
    }
    const object = digest => {
      if (!hash.test(digest)) throw invalid();
      const url = `${archive}/${release.revision}/objects/${digest.slice(0,2)}/${digest}`;
      if (pool.originPaused(root) && !pool.cachedBytes(url)) throw invalid();
      return pool.get(url,signal,{priority});
    };
    // Only the complete, verified index can establish an empty cell. A
    // failed pack read, missing member or bad MVT is a real error.
    const directory = release.regions[region];
    if (!directory) return new ArrayBuffer(0);
    const {tiles,files} = json(await object(directory));
    if (!tiles || typeof tiles !== 'object' || Array.isArray(tiles) || !Array.isArray(files) ||
        !files.length || !Object.keys(tiles).length) throw invalid();
    const index = tiles[family+'/'+key];
    if (index === undefined) return new ArrayBuffer(0);
    if (!Number.isSafeInteger(index) || !files[index]) throw invalid();
    const tile = decodeBundle(await object(files[index])).get(key);
    signal?.throwIfAborted();
    if (!tile?.byteLength) throw invalid();
    let data;
    if (family === 'detail') {
      const parent = parents.get(key) || indexRailParent(tile);
      if (!parents.has(key)) parents.set(key,parent);
      data = sliceRailParent(parent,request);
    } else data = tile.slice().buffer;
    if (!validProviderVectorTile(address,200,data)) throw invalid();
    slices.set(id,data);
    return data;
  }
  return {read,cachedBytes,dispose:pool.dispose};
}

// The style's endpoint describes the requested layer and XYZ address.
// Always read Atlas first. Only a failed Atlas read may use the public
// provider. Verified empty tiles and cancelled views never fall through.
export function createRailTileReader({pool,snapshot}) {
  return async function get(address,signal,options) {
    const request = snapshotTileRequest(address);
    if (request) {
      try { return await snapshot.read(request,address,signal,options.priority); }
      catch {
        signal?.throwIfAborted();
        // If both sources fail, retain the provider status and Retry-After
        // so the existing renderer recovery can retry the visible cells.
      }
    }
    return pool.get(address,signal,options);
  };
}
