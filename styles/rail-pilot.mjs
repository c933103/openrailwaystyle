// Only instantiated for ?railPilot=tokyo. One invocation pins both composites
// to one immutable generation for the lifetime of the map.
const groups = new Map([
  ...['railway_line_high','railway_text_km'].map(key => [key,'tracks']),
  ...['standard_railway_text_stations','standard_railway_text_stations_low',
    'standard_railway_text_stations_med','standard_railway_grouped_station_areas'].map(key => [key,'stations']),
]);
const digest = /^[0-9a-f]{64}$/;
const pointerName = /^manifest-([0-9a-f]{64})\.json$/;
export const PILOT_GRID = [11,1818,806,1820,807];

export function intersectsPilot(z, x, y, halo = false) {
  const scale = 2 ** (PILOT_GRID[0] - z);
  const buffer = halo && z === 14 ? scale : 0;
  return x*scale < PILOT_GRID[3]+buffer && (x+1)*scale > PILOT_GRID[1]-buffer &&
    y*scale < PILOT_GRID[4]+buffer && (y+1)*scale > PILOT_GRID[2]-buffer;
}

export function pilotRequest(address, halo = false) {
  const url = new URL(address);
  if (url.origin !== 'https://openrailwaymap.app') return undefined;
  const m = /^\/([a-z_]+)\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/.exec(url.pathname);
  if (!m) throw new Error('Unknown rail pilot request');
  const group = groups.get(m[1]), [z,x,y] = m.slice(2).map(Number);
  return group && intersectsPilot(z,x,y,halo) ? `atlas-pilot://${group}/${z}/${x}/${y}` : null;
}

// Reject the response before consuming its body if a host ignores Range.
export function archiveSource(url, bytes, fetcher) {
  return {getKey:() => url.href, async getBytes(offset, length, signal) {
    const end = Math.min(bytes-1, offset+length-1);
    const response = await fetcher(url, {signal, redirect:'error', headers:{Range:`bytes=${offset}-${end}`}});
    const range = `bytes ${offset}-${end}/${bytes}`;
    if (response.status !== 206 || response.headers.get('Content-Range') !== range ||
        Number(response.headers.get('Content-Length')) !== end-offset+1) {
      await response.body?.cancel();
      throw new Error(`Atlas archive unavailable (HTTP ${response.status}, expected ${range})`);
    }
    const data = await response.arrayBuffer();
    if (data.byteLength !== end-offset+1) throw new Error('Incomplete Atlas archive range');
    return {data};
  }};
}

export function createRailPilot({root, makeArchive, fetcher = fetch, storage, notify = () => {}, now = Date.now}) {
  let state = 'loading', sourceDate = '', selection, center, cameraZoom, retryAfter = 0, lastMessage;
  const storageKey = 'atlas-rail-pilot:' + root.href;
  const outcomes = new Map();
  const tileAt = (lng,lat,z) => {
    const n = 2**z;
    return [Math.floor((((lng+180)%360+360)%360)/360*n),
      Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)*n/2)];
  };
  function describe() {
    if (center) {
      if (!intersectsPilot(11,...tileAt(...center,11))) return 'Tokyo rail pilot · outside coverage';
    }
    if (state === 'unavailable') return 'Tokyo rail pilot · data unavailable';
    if (!sourceDate) return 'Tokyo rail pilot · loading';
    let detail = 'tracks and stations';
    if (center && Number.isFinite(cameraZoom) && cameraZoom >= 8) {
      const z = Math.min(16,Math.floor(cameraZoom)), [x,y] = tileAt(...center,z);
      const here = ['tracks','stations'].map(g => outcomes.get(`atlas-pilot://${g}/${z}/${x}/${y}`));
      if (here.includes('unavailable')) detail = 'centre tile unavailable';
      else if (here.every(v => v === 'empty')) detail = 'no tracks or stations in centre tile';
    }
    return `Tokyo rail pilot · ${state === 'stale' ? 'last-good or stale data · ' : ''}${sourceDate} · ${detail}`;
  }
  function status() {
    const message = describe();
    if (message !== lastMessage) {lastMessage = message; notify(message);}
  }
  function record(address, outcome) {
    outcomes.delete(address);
    outcomes.set(address, outcome);
    if (outcomes.size > 512) outcomes.delete(outcomes.keys().next().value);
    status();
  }
  async function json(name) {
    const response = await fetcher(new URL(name,root), {cache:'no-store', redirect:'error', signal:AbortSignal.timeout(12000)});
    if (!response.ok) throw new Error(`Atlas manifest unavailable (HTTP ${response.status})`);
    return response.json();
  }
  async function open(name) {
    const match = pointerName.exec(name);
    if (!match) throw new Error('Invalid rail generation filename');
    const manifest = await json(name);
    if (manifest.schema !== 1 || manifest.generation !== match[1] || manifest.region !== 'tokyo' ||
        String(manifest.grid) !== String(PILOT_GRID) || !/^\d{4}-\d{2}-\d{2}$/.test(manifest.source?.sourceDate))
      throw new Error('Invalid Tokyo rail manifest');
    const archives = {};
    await Promise.all(['tracks','stations'].map(async group => {
      const a = manifest.archives?.[group];
      if (!a || !digest.test(a.sha256) || a.file !== `${group}-${a.sha256}.pmtiles` ||
          !Number.isSafeInteger(a.bytes) || a.bytes <= 127 || !Number.isSafeInteger(a.tiles) || a.tiles < 1)
        throw new Error('Invalid rail archive descriptor');
      const archive = makeArchive(archiveSource(new URL(a.file,root), a.bytes, fetcher));
      const header = await archive.getHeader();
      if (header.specVersion !== 3 || header.tileType !== 1 || header.numAddressedTiles !== a.tiles ||
          header.minZoom !== a.minzoom || header.maxZoom !== a.maxzoom) throw new Error('Unexpected rail archive header');
      archives[group] = archive;
    }));
    return {manifest, archives};
  }
  async function select() {
    let pointer, saved;
    try { saved = storage?.getItem(storageKey); } catch {}
    try { pointer = await json('current.json'); } catch {}
    for (const name of new Set([pointer?.current, pointer?.previous, saved])) {
      if (!name || !pointerName.test(name)) continue;
      let selected;
      try { selected = await open(name); } catch { continue; }
      sourceDate = selected.manifest.source.sourceDate;
      state = name !== pointer?.current || now()-Date.parse(sourceDate) > 45*86400000 ? 'stale' : 'ready';
      try { storage?.setItem(storageKey,name); } catch {}
      status();
      return selected;
    }
    state = 'unavailable'; retryAfter = now()+15000; status();
    throw Object.assign(new Error('No readable Atlas rail generation'),{status:503});
  }
  return {
    camera(lngLat, zoom) { center = lngLat; cameraZoom = zoom; status(); },
    async fetchTile(address, {signal}) {
      if (now() < retryAfter) throw Object.assign(new Error('Atlas rail generation unavailable'),{status:503});
      selection ||= select().catch(error => { selection = undefined; throw error; });
      const {archives} = await selection;
      signal.throwIfAborted();
      const url = new URL(address), xyz = url.pathname.slice(1).split('/').map(Number);
      try {
        const tile = await archives[url.hostname].getZxy(...xyz, signal);
        signal.throwIfAborted();
        record(address,tile?.data?.byteLength ? 'available' : 'empty');
        return new Response(tile?.data || new ArrayBuffer(0));
      } catch (error) {
        if (!signal.aborted) record(address,'unavailable');
        throw error;
      }
    },
  };
}
