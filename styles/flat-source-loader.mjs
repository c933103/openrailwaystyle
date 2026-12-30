import {createFlatVectorLayerCache,flatVectorTile} from './flat-vector.mjs';
import {flatHttpError} from './flat-recovery.mjs';
import {DEFAULT_FLAT_TILE_CONCURRENCY} from './flat-tile-requests.mjs';

const tiledTypes = new Set(['vector', 'raster', 'raster-dem']);
const fields = ['tiles', 'minzoom', 'maxzoom', 'tileSize', 'bounds', 'scheme', 'attribution', 'encoding'];
const http = url => /^https?:\/\//i.test(url);
const scheme = url => /^[a-z][a-z0-9+.-]*:\/\//i.test(url);

function absoluteTemplate(template, base) {
  if (scheme(template)) return template;
  if (!http(base)) throw new Error('Tile provider must return absolute templates');
  // URL escapes literal braces in paths, but the addressing tokens must remain
  // available until the tile coordinate is known.
  let prefix = '__atlas_tile_field_';
  while (template.includes(prefix) || base.includes(prefix)) prefix += '_';
  const fields = [];
  const marked = template.replace(/\{[^{}]+\}/g, field => prefix + (fields.push(field) - 1) + '__');
  return new URL(marked, base).href.replace(new RegExp(prefix + '(\\d+)__', 'g'), (_, i) => fields[Number(i)]);
}

export function flatTileURL(source, {z,x,y}, {pixelRatio = 1} = {}) {
  const n = 2 ** z;
  if (!Number.isInteger(z) || z < 0 || z > 26 || !Number.isInteger(x) ||
      !Number.isInteger(y) || x < 0 || y < 0 || x >= n || y >= n)
    throw new RangeError('Invalid flat tile coordinates');
  const template = source.tiles[(x+y) % source.tiles.length];
  const reversedY = n-1-y;
  const halfWorld = Math.PI * 6378137;
  const resolution = 2 * halfWorld / n;
  const merc = value => value * resolution - halfWorld;
  let quadkey = '';
  for (let bit = 2 ** (z-1); bit >= 1; bit >>= 1)
    quadkey += (x & bit ? 1 : 0) + (y & bit ? 2 : 0);
  const values = {
    z,x,y:source.scheme === 'tms' ? reversedY : y,ratio:pixelRatio > 1 ? '@2x' : '',
    prefix:(x % 16).toString(16)+(y % 16).toString(16),quadkey,
    'bbox-epsg-3857':[merc(x),merc(reversedY),merc(x+1),merc(reversedY+1)].join(','),
  };
  return template.replace(/\{([^{}]+)\}/g, (_, key) => {
    if (!Object.hasOwn(values,key)) throw new Error('Unsupported tile template field: '+key);
    return String(values[key]);
  });
}

// Bitmap decoding cannot be cancelled once createImageBitmap has started.
// Retiring a view must free the caller's tile slot promptly, without letting
// detached decodes evade the renderer's existing raster concurrency budget.
function createBoundedRasterDecoder(decode) {
  const queued = new Set();
  let decoding = 0;
  function pump() {
    for (const job of queued) {
      if (decoding >= DEFAULT_FLAT_TILE_CONCURRENCY) return;
      queued.delete(job);
      ++decoding;
      void Promise.resolve().then(() => {
        job.signal.throwIfAborted();
        return decode(job.bytes);
      }).then(image => {
        if (!job.cancelled) job.resolve(image);
        else {
          // A cancelled bitmap has no viewport owner.
          try { image.close?.(); } catch {}
        }
      }, error => { if (!job.cancelled) job.reject(error); }).finally(() => {
        job.signal.removeEventListener('abort', job.abort);
        --decoding;
        pump();
      });
    }
  }
  return (bytes, signal) => new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const job = {bytes, signal, resolve, reject, cancelled:false};
    job.abort = () => {
      job.cancelled = true;
      queued.delete(job);
      signal.removeEventListener('abort', job.abort);
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', job.abort, {once:true});
    queued.add(job);
    pump();
  });
}

// All custom schemes pass through the app's existing registry. In particular
// a PMTiles archive URL is metadata, not an implied tile URL or HTTP endpoint.
export function createFlatSourceLoader({protocols, fetcher = fetch, decodeRaster = bytes => createImageBitmap(new Blob([bytes]))}) {
  const decodedLayers = createFlatVectorLayerCache();
  const decodeBitmap = createBoundedRasterDecoder(decodeRaster);
  const request = async (url, type, controller) => {
    controller.signal.throwIfAborted();
    if (!http(url)) {
      const result = await protocols.read({url,type},controller);
      controller.signal.throwIfAborted();
      if (result?.data == null) throw new Error('Tile provider did not return '+type);
      const rail = /^(atlasrail|atlasowner|atlasaxle):\/\//.test(url);
      return {data:result.data,url,atlasCoverage:rail||url.startsWith('atlastracks://')?result.atlasCoverage:undefined,
        speedRecheck:rail?result.speedRecheck:undefined};
    }
    const result = await fetcher(url,{signal:controller.signal});
    if (!result.ok) throw flatHttpError(result,type);
    const data = await (type === 'json' ? result.json() : result.arrayBuffer());
    controller.signal.throwIfAborted();
    return {data,url:result.url || url};
  };

  return {
    async resolve(source, {baseURL, controller}) {
      if (!tiledTypes.has(source.type)) throw new Error('Not a tiled Canvas source');
      const styleBase = String(baseURL);
      const target = source.url == null ? null : scheme(source.url) ? source.url : new URL(source.url,styleBase).href;
      const metadata = target ? await request(target,'json',controller) : {data:{},url:styleBase};
      if (!metadata.data || typeof metadata.data !== 'object' || Array.isArray(metadata.data))
        throw new Error('Invalid tile metadata');
      const selected = {type:source.type};
      for (const key of fields) {
        const value = source[key] ?? metadata.data[key];
        if (value != null) selected[key] = value;
      }
      if (!Array.isArray(selected.tiles) || !selected.tiles.length || selected.tiles.some(t => typeof t !== 'string' || !t))
        throw new Error('Tile source has no usable templates');
      if (selected.scheme && !['xyz','tms'].includes(selected.scheme)) throw new Error('Unsupported tile scheme');
      selected.tiles = selected.tiles.map(t => absoluteTemplate(t,source.tiles != null ? styleBase : metadata.url));
      return selected;
    },
    async load(source, tile, {controller, pixelRatio, rasterCredit}) {
      const url=flatTileURL(source,tile,{pixelRatio});
      const {data,atlasCoverage,speedRecheck} = await request(url,'arrayBuffer',controller);
      if (source.type === 'vector') return {vector:flatVectorTile(data,decodedLayers),
        ...(atlasCoverage&&{atlasCoverage}),...(speedRecheck&&{speedRecheck})};
      const credit=rasterCredit?.(url,tile);
      const image = await decodeBitmap(data,controller.signal);
      if (controller.signal.aborted) {
        image.close?.();
        controller.signal.throwIfAborted();
      }
      return credit ? {image,credit} : {image};
    },
  };
}
