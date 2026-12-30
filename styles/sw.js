// Service worker for the installed app. It keeps the app's own page, code and
// style so the app opens without a connection (the map data still needs
// one). The page comes from the network first, so an update is never held
// back. Files the page asks for with a version (?v=) are kept per version
// and served from the saved copy of that version first (a changed file gets
// a new version); a versioned request is never answered by another version,
// so a newer module is never paired with an older one it depends on. A new
// page is shown once its required files are saved. Other files
// come from the network first, the saved copy only when it fails. The map
// libraries are hosted with this page. The staged Canvas entry can install
// without WebGL. The rollback entry still requires the renderer pair.
// Their filenames pin the library version, so cached old/new app versions
// cannot overwrite one another's dependency bytes. Map tiles and data files
// are not handled here.
const PREFIX = 'atlas-shell-', CACHE = `${PREFIX}237`, KEEP_VERSIONS = 2;
const FONT_CACHE='atlas-label-fonts-v1';
// Shell 94 removes the restricted backgrounds and retains bathymetry status reporting.
// The previous shell adds ownership schema to the Mongolian failure fix (the atlas.4 MapLibre repair:
// form advances measured in full joining context, and vertical runs
// breaking into columns at the label's size budget) to the Mongolian
// label shaping shell.
// Reuse the prior 3D/high-pitch controls and terrain-source integrity.
// The complete module graph updates together; older open tabs retain their
// versioned assets and verified MapLibre attribution backport.
// Stored user settings are not touched.
// Keep in step with loadScript in app.mjs and the stylesheet in index.html.
const LIBRARIES = ['vendor/maplibre-gl-5.24.0-atlas.14.js', 'vendor/maplibre-gl-5.24.0.css', 'vendor/pmtiles-4.2.1.js'];
const LEGACY_LIBRARIES = {
  'https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.0/dist/maplibre-gl.css': 'ab1e70d59ec40465bae7e7030da2f3ccf28133fd502e62bd598eefbadfd7a732',
  'https://cdn.jsdelivr.net/npm/pmtiles@4.2.1/dist/pmtiles.js': 'afc49d216fd24c0a3c0ff3cd2e0c62d6cdaf062854c3dced778dcab168824f79',
};
// Historical pages use plain script tags without SRI. Their v5 API remains
// compatible, so future requests to either old JS URL receive verified fixed
// bytes. Do not migrate original executable JS into the replacement cache.
const MAPLIBRE_PATCHED = new URL('vendor/maplibre-gl-5.24.0-atlas.14.js', self.registration.scope).href;
const MAPLIBRE_PATCHED_SHA256 = '3b84f89a64435154945a11d90ec4b227fd86f4aeec6be5fa49749e41b32ec186';
const MAPLIBRE_PREVIOUS = new URL('vendor/maplibre-gl-5.24.0-atlas.6.js', self.registration.scope).href;
const MAPLIBRE_PREVIOUS_SHA256 = '8ec05e0482b754be105a5fecc95c95db56c0d9db77f1c72ad56ae351f3bc7d70';
const MAPLIBRE_ATLAS5 = new URL('vendor/maplibre-gl-5.24.0-atlas.5.js', self.registration.scope).href;
const MAPLIBRE_ATLAS5_SHA256 = 'd8680fdaa15e2ed5345d3f913612ff4122b64d2a0487ef7175f137741c10018c';
const MAPLIBRE_ATLAS7 = new URL('vendor/maplibre-gl-5.24.0-atlas.7.js', self.registration.scope).href;
const MAPLIBRE_ATLAS7_SHA256 = '270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038';
const MAPLIBRE_ATLAS9 = new URL('vendor/maplibre-gl-5.24.0-atlas.9.js', self.registration.scope).href;
const MAPLIBRE_ATLAS10 = new URL('vendor/maplibre-gl-5.24.0-atlas.10.js', self.registration.scope).href;
const MAPLIBRE_ATLAS11 = new URL('vendor/maplibre-gl-5.24.0-atlas.11.js', self.registration.scope).href;
const MAPLIBRE_ATLAS12 = new URL('vendor/maplibre-gl-5.24.0-atlas.12.js', self.registration.scope).href;
const MAPLIBRE_ATLAS13 = new URL('vendor/maplibre-gl-5.24.0-atlas.13.js', self.registration.scope).href;
const priorMapLibre = new Map([[MAPLIBRE_ATLAS13,'eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8'],[MAPLIBRE_ATLAS12,'2c31b14c4accedfdc629ca6b0dd3cf0139cf8c6167cd6fec79beef27369a781c'],[MAPLIBRE_ATLAS11,'0c50f49ef1c8edf21103b7c44faeb693579beb7c4f897d09384b9674482ed31d'],[MAPLIBRE_ATLAS10,'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86'],[MAPLIBRE_ATLAS9,'222c0c8b82d954c2d22c26d1eb43e9b763c06ea923caf4329f07aed8c42b390c'],[MAPLIBRE_ATLAS7,MAPLIBRE_ATLAS7_SHA256],[MAPLIBRE_PREVIOUS,MAPLIBRE_PREVIOUS_SHA256],[MAPLIBRE_ATLAS5,MAPLIBRE_ATLAS5_SHA256]]);
const LEGACY_MAPLIBRE = new Set([
  ...priorMapLibre.keys(),
  new URL('vendor/maplibre-gl-5.24.0-atlas.4.js', self.registration.scope).href,
  new URL('vendor/maplibre-gl-5.24.0-atlas.3.js', self.registration.scope).href,
  new URL('vendor/maplibre-gl-5.24.0-atlas.2.js', self.registration.scope).href,
  new URL('vendor/maplibre-gl-5.24.0-atlas.1.js', self.registration.scope).href,
  new URL('vendor/maplibre-gl-5.24.0.js', self.registration.scope).href,
  'https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.0/dist/maplibre-gl.js',
]);
const legacyMapLibre = url => LEGACY_MAPLIBRE.has(url.origin + url.pathname);
const SHELL = /\/(app\.css|[\w-]+\.mjs|vendor\/[\w.-]+\.(?:js|css)|world\.style\.json|major-stations\.geojson|manifest\.webmanifest|atlas-icon[\w-]*\.(?:png|svg))$/;
// Saved at installation, so an app installed on the first visit (before this
// worker controlled the page) also opens offline.
const PRECACHE = ['./', ...LIBRARIES, 'app.css', 'vendor/flat-controls.css', 'app.mjs', 'webgl-station-tiers.mjs', 'asset-request.mjs', 'google-maps.mjs', 'vendor/google-maps-loader.js', 'shared-tile-protocols.mjs', 'status-ui.mjs', 'legend-ui.mjs', 'feature-inspector.mjs', 'station-access.mjs', 'bathymetry.mjs', 'soviet-topo.mjs', 'soviet-coverage.mjs', 'viewport-settle.mjs', 'mode-tile-cache.mjs', 'terrain-3d.mjs', 'imagery.mjs', 'imagery-regions.mjs', 'map-model.mjs', 'owner-color.mjs', 'control-evidence.mjs', 'supply-list.mjs', 'layer-semantics.mjs', 'map-controls.mjs', 'rail-provider-recovery.mjs', 'track-coverage-recovery.mjs', 'mainline-reference.mjs', 'reference-decode-pool.mjs', 'reference-decode.mjs', 'reference-decode-worker.mjs', 'vendor/reference-gzip.js', 'station-world.mjs', 'station-location.mjs', 'station-fallback.mjs', 'station-search-reader.mjs', 'station-search-keys.mjs', 'station-spelling.mjs', 'railway-visibility.mjs', 'rail-source-catalog.mjs', 'platform-length.mjs', 'local-distance.mjs', 'context.mjs', 'cjk-font.mjs', 'rare-han.mjs', 'world-font.mjs', 'font-slices.mjs', 'mongolian-text.mjs', 'mongolian-line-labels.mjs', 'mongolian-shaping.mjs', 'mongolian-forms.mjs', 'crossing-tags.mjs', 'power-facilities.mjs', 'power-snapshot.mjs', 'power-window.mjs', 'power-window-worker.mjs', 'energy-network.mjs', 'energy-network-schema.mjs', 'data-ages.mjs', 'draw.mjs', 'elevation.mjs', 'terrain-requests.mjs', 'dem-repair.mjs', 'globe-drag.mjs', 'keyboard-pan.mjs', 'watch-map.mjs', 'tile-bundles.mjs', 'service-frequency.mjs', 'service-status.mjs', 'departures.mjs', 'departures-ui.mjs', 'polar.mjs', 'track-count.mjs', 'track-tiles.mjs', 'han-region.mjs', 'han-region-data.mjs', 'loading-gauge-list.mjs', 'speed-tags.mjs', 'stage-gauges.mjs', 'control-tags.mjs', 'owner-tags.mjs', 'axle-load.mjs', 'vendor/tile-labels.js', 'vendor/track-worker.js', 'vendor/polar-layer.js', 'vendor/flat-browser.js', 'vendor/maplibre-contour.js', 'vendor/dem-worker.js', 'vendor/depth-worker.js', 'vendor/terrain-3d-worker.js', 'world.style.json', 'major-stations.geojson', 'manifest.webmanifest', 'atlas-icon.svg', 'atlas-icon-192.png', 'atlas-icon-512.png', 'atlas-icon-maskable-512.png', 'atlas-icon-touch-180.png'];

// Only the staged entry can open without WebGL. The released entry and
// older pages still require the complete WebGL shell.
const GL_SHELL = new Set(LIBRARIES.filter(path => path.startsWith('vendor/maplibre-gl-')));
const REFERENCE_WORKER_FILES = new Set(['reference-decode-pool.mjs','reference-decode.mjs','reference-decode-worker.mjs']);
const NATIVE_REFERENCE_WORKER_FILES = new Set(['reference-decode.mjs','reference-decode-worker.mjs']);
const hasReferenceWorker = html => /<html\b[^>]*\bdata-atlas-reference-worker="1"/i.test(html);
const hasCanvasEntry = html => /<html\b[^>]*\bdata-flat-entry="staged"/i.test(html);

// The packaged page ships all static imports inside the same app.mjs URL.
// Older pages, source previews and unknown formats keep the full list. The
// optional regional outlines remain a native import in the bundled entry.
function shellFiles(html) {
  const canvas = hasCanvasEntry(html);
  const bundled = /<script type="module" src="app\.mjs\?v=[\w.-]+" data-atlas-bundle="1">/.test(html);
  return PRECACHE.filter(path => path !== './' && !(canvas && GL_SHELL.has(path)) &&
    (path !== 'vendor/reference-gzip.js' || /<html\b[^>]*\bdata-atlas-worker-gzip="1"/i.test(html)) &&
    (!REFERENCE_WORKER_FILES.has(path) || hasReferenceWorker(html)) &&
    (!bundled || !path.endsWith('.mjs') || path === 'app.mjs' || path === 'imagery-regions.mjs' || NATIVE_REFERENCE_WORKER_FILES.has(path)));
}

// The version the page asks for, read from its module script.
const pageVersion = html => html.match(/src="app\.mjs\?v=([\w.-]+)"/)?.[1] ?? null;
const versioned = (key, version) => `${key}?v=${encodeURIComponent(version)}`;
// A stalled update must not hold every later navigation behind it. The
// page and its required files share one budget. A first install or optional
// background warmup can take longer without delaying a saved page.
const NAVIGATION_MS = 20_000, BACKGROUND_MS = 60_000;
async function readShellBefore(deadline, read, parent) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error('Shell read timed out');
  if (parent?.aborted) throw parent.reason || new Error('Navigation cancelled');
  const controller = new AbortController();
  let timer, cancel;
  try {
    const stopped = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Shell read timed out')), remaining);
      cancel = () => reject(parent.reason || new Error('Navigation cancelled'));
      parent?.addEventListener('abort', cancel, {once:true});
    });
    // Readers only collect responses. Even a transport that ignores abort
    // cannot publish a late result or keep the save queue blocked.
    return await Promise.race([read(controller.signal), stopped]);
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
  }
}
function readShellPage(input, deadline) {
  return readShellBefore(deadline, async signal => {
    const response = await fetch(input, input.mode === 'navigate' ? {signal} : {signal, cache:'no-cache'});
    const html = response.ok ? await response.clone().text() : null;
    return {response, html};
  }, input.signal);
}
// One cached response publishes the navigation and its retention list together.
const SHELL_VERSIONS = 'x-atlas-shell-versions';
const shellKey = () => new URL('./', self.registration.scope).href;
const legacyVersionsKey = () => new URL('__versions', self.registration.scope).href;
const readVersions = value => {
  try {
    const values = JSON.parse(value);
    return Array.isArray(values) ? values.filter(v => typeof v === 'string' && /^[\w.-]+$/.test(v)) : [];
  } catch { return []; }
};
async function keptVersions(cache) {
  const page = await cache.match(shellKey());
  const embedded = page?.headers.get(SHELL_VERSIONS);
  if (embedded !== null && embedded !== undefined) return readVersions(embedded);
  const token = page ? pageVersion(await page.text()) : null;
  const legacy = await cache.match(legacyVersionsKey());
  return [...new Set([...(token ? [token] : []), ...readVersions(legacy ? await legacy.text() : null)])].slice(0, KEEP_VERSIONS);
}
// Compatibility responses must match the same immutable byte pins as
// app.mjs and scripts/browser-libraries.mjs before they are migrated or served.
async function verifiedLegacyLibrary(cache, url, expected = LEGACY_LIBRARIES[url]) {
  if (!expected || !self.crypto?.subtle) return null;
  try {
    const response = await cache.match(url);
    if (!response?.ok || response.type === 'opaque') return null;
    const type = (response.headers.get('content-type') || '').split(';')[0].trim();
    if (!(new URL(url).pathname.endsWith('.css') ? /^text\/css$/i.test(type) : /^(?:text|application)\/(?:x-)?(?:java|ecma)script$/i.test(type))) return null;
    const digest = await self.crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer());
    const sha256 = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    return sha256 === expected ? response : null;
  } catch { return null; }
}
// Saves the required files of one version, all fetched now (so they match each
// other), under both the plain and the versioned address; then drops the
// files of other versions. Throws if any file fails, keeping what was there.
let shellSavePending = Promise.resolve();
let navigationSequence = 0, lastCommittedNavigation = 0;
function saveVersion(cache, version, page, needed, navigation, options) {
  // A concurrent navigation can otherwise prune an entry between reusing
  // it and committing its HTML. Serialize reads through pruning; failed
  // saves still reject to their caller without poisoning the next one.
  const save = shellSavePending.then(async () => {
    // Origin HTML is fetched before acquiring the save queue. A response
    // from an older navigation must not replace a shell already committed
    // by a later one. Order navigations, not release tokens: a subsequent
    // navigation can still apply a deliberate rollback to an older release.
    if (navigation && navigation < lastCommittedNavigation) {
      return await cache.match(new URL('./', self.registration.scope).href);
    }
    await writeShellVersion(cache, version, page, needed, options);
    if (navigation) lastCommittedNavigation = navigation;
  });
  shellSavePending = save.catch(() => {});
  return save;
}
async function writeShellVersion(cache, version, page, needed, {deadline, signal:parent, install = false}) {
  const current = (await keptVersions(cache))[0] === version;
  const readAsset = async (path, signal) => {
    const url = new URL(path, self.registration.scope), key = url.origin + url.pathname;
    const saved = await cache.match(versioned(key, version));
    if (saved) return [key, saved, true];
    const response = await fetch(versioned(key, version), {cache: 'no-cache', signal});
    if (!response.ok) throw new Error(`${path} returned ${response.status}`);
    // A fetch resolves at headers. Installing workers throttle outstanding
    // requests; consume this body now rather than leaving every slot occupied
    // while Promise.all waits for the remaining fetches. Retain the original
    // Response (including URL/type/headers) for cache.put below. A truncated
    // body rejects before any of this version's files are published.
    await response.clone().arrayBuffer();
    return [key, response, false];
  };
  const files = await readShellBefore(deadline, signal => Promise.all(needed.map(path => readAsset(path, signal))), parent);
  for (const [key, response, alreadyVersioned] of files) {
    const pinned = versioned(key, version);
    // A repeat visit should not copy identical shell bytes to storage. Only
    // the current snapshot may reuse its aliases; transitions and cache misses
    // still write both names. Unknown/migrated origins still take the safe path.
    const unchanged = current && alreadyVersioned && response.url === pinned;
    if (!unchanged) await cache.put(pinned, response.clone());
    if (!unchanged || (await cache.match(key))?.url !== pinned) await cache.put(key, response);
  }
  // Stage current assets before importing earlier generations. An older
  // cache must not fill an exact current pin before the origin does.
  const known = install ? await migrate(cache, version) : await keptVersions(cache);
  // The two latest versions are kept: a page still open on the one before
  // (another tab) loads its lazy modules (the polar layer, the track worker)
  // from it. Older ones are dropped.
  const keep = [version, ...known.filter(v => v !== version)].slice(0, KEEP_VERSIONS);
  const headers = new Headers(page.headers);
  headers.set(SHELL_VERSIONS, JSON.stringify(keep));
  await cache.put(shellKey(), new Response(page.body, {status: page.status, statusText: page.statusText, headers}));
  // Once published, pruning is cleanup, not part of the commit.
  try {
    for (const request of await cache.keys()) {
      const v = new URL(request.url).searchParams.get('v');
      if (v !== null && !keep.includes(v)) await cache.delete(request);
    }
  } catch { /* Retry on the next successful shell save. */ }
}

// Brings the files of the version before over from this app's older caches
// (before they are deleted on activation), so a page still open on it keeps
// finding its lazy modules offline. Earlier caches kept each file only under
// its plain address: those belong to the version their saved page names.
async function migrate(cache, version) {
  const scope = self.registration.scope;
  let keep = await keptVersions(cache);
  for (const name of await caches.keys()) {
    if (!name.startsWith(PREFIX) || name === CACHE) continue;
    const old = await caches.open(name), page = await old.match(new URL('./', scope).href);
    const pageOf = page ? pageVersion(await page.text()) : null;
    keep = [...new Set([version, ...keep, ...(await keptVersions(old)), ...(pageOf ? [pageOf] : [])])].slice(0, KEEP_VERSIONS);
    for (const request of await old.keys()) {
      const url = new URL(request.url), v = url.searchParams.get('v');
      const priorUrl=url.origin + url.pathname, priorDigest=priorMapLibre.get(priorUrl);
      if (priorDigest) {
        // The preceding WebGL shell remains usable offline after a Canvas
        // install that legitimately did not download its optional renderer.
        if (!await verifiedLegacyLibrary(cache, priorUrl, priorDigest)) {
          const response = await verifiedLegacyLibrary(old, request.url, priorDigest);
          if (response) await cache.put(priorUrl, response);
        }
        continue;
      }
      // A staged Canvas-entry install does not fetch the optional GL CSS.
      // Preserve its genuine same-origin alias for existing WebGL users.
      if (priorUrl === new URL('vendor/maplibre-gl-5.24.0.css', scope).href) {
        const cssPin = LEGACY_LIBRARIES['https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.0/dist/maplibre-gl.css'];
        if (!await verifiedLegacyLibrary(cache, priorUrl, cssPin)) {
          const saved = await verifiedLegacyLibrary(old, request.url, cssPin);
          if (saved) await cache.put(priorUrl, saved);
        }
      }
      if (legacyMapLibre(url)) continue;
      // Older tabs may still request original CSS/PMTiles CDN URLs after the
      // new worker claims it. Transfer only copies already saved; CDN access
      // is never required for installation or for this compatibility path.
      if (Object.hasOwn(LEGACY_LIBRARIES, request.url)) {
        if (!await verifiedLegacyLibrary(cache, request.url)) {
          const response = await verifiedLegacyLibrary(old, request.url);
          if (response) await cache.put(request.url, response);
        }
        continue;
      }
      if (url.origin !== location.origin || !SHELL.test(url.pathname)) continue;
      const key = v !== null ? request.url : pageOf && versioned(url.origin + url.pathname, pageOf);
      if (!key || !keep.includes(v ?? pageOf) || await cache.match(key)) continue;
      const response = await old.match(request);
      if (response) await cache.put(key, response);
    }
  }
  return keep;
}

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  // If a required file fails, keep the existing worker and its complete shell.
  const deadline = Date.now() + BACKGROUND_MS;
  const {response, html} = await readShellPage(new URL('./', self.registration.scope), deadline);
  if (!response.ok) throw new Error(`page returned ${response.status}`);
  const version = pageVersion(html);
  if (!version) throw new Error('page names no version');
  await writeShellVersion(cache, version, response, shellFiles(html), {deadline, install:true});
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  // Only this app's older copies (their files of the version before were
  // brought over at installation): other apps on the same origin keep theirs.
  for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));
// A page asks only after the WebGL renderer actually started. On the first
// visit its assets may have loaded before this worker controlled the page.
let webglWarmup;
self.addEventListener('message', event => {
  if (event.data !== 'atlas:cache-webgl' || !event.source?.url?.startsWith(self.registration.scope)) return;
  if (!webglWarmup) webglWarmup = (async () => {
    const cache = await caches.open(CACHE);
    const warm = async (path, signal) => {
      const key = new URL(path, self.registration.scope).href;
      const saved = await cache.match(key);
      if (saved?.ok) return null;
      const response = await fetch(key, {cache: 'force-cache', signal});
      if (!response.ok) throw new Error('WebGL asset unavailable');
      await response.clone().arrayBuffer();
      return [key, response];
    };
    const files = await readShellBefore(Date.now() + BACKGROUND_MS,
      signal => Promise.all([...GL_SHELL].map(path => warm(path, signal))));
    for (const item of files) if (item) await cache.put(...item);
  })().catch(() => {}).finally(() => { webglWarmup = null; });
  event.waitUntil(webglWarmup);
});
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method === 'GET' && legacyMapLibre(url)) {
    event.respondWith(caches.open(CACHE).then(async cache => {
      const priorUrl=url.origin + url.pathname, priorDigest=priorMapLibre.get(priorUrl);
      if (priorDigest) {
        const previous = await verifiedLegacyLibrary(cache, priorUrl, priorDigest);
        if (previous) return previous;
      }
      return await verifiedLegacyLibrary(cache, MAPLIBRE_PATCHED, MAPLIBRE_PATCHED_SHA256) || Response.error();
    }));
    return;
  }
  if (request.method === 'GET' && Object.hasOwn(LEGACY_LIBRARIES, request.url)) {
    event.respondWith(caches.open(CACHE).then(async cache => {
      // Compatibility for old open pages only. An absent legacy copy must
      // not cause a new CDN download, even when the browser is online.
      return await verifiedLegacyLibrary(cache, request.url) || Response.error();
    }));
    return;
  }
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  // Fonts are immutable, optional assets. Fetch only the selected script and
  // retain it offline without making installation download both large files.
  // Rare Han slices (rare-han.mjs) are kept the same way, one per 256
  // characters, with the index that lists them: without it no saved slice is
  // used offline. World font slices (world-font.mjs) likewise, one per
  // family, weight and 256 characters, with their index.
  if(/\/fonts\/atlas-cjk-(tc|sc)-v1\.woff2$/.test(url.pathname)||/\/fonts\/rare-han-v1\/([0-9a-f]{3}\.woff2|index\.json)$/.test(url.pathname)||/\/fonts\/world-v1\/([a-z0-9-]+-\d{3}-[0-9a-f]{3,4}\.woff2|index\.json)$/.test(url.pathname)){
    // Keeping a copy is best effort: without Cache Storage, or with it full,
    // the downloaded font is still served.
    event.respondWith((async()=>{
      const cache=await caches.open(FONT_CACHE).catch(()=>null);
      const saved=await cache?.match(url.href).catch(()=>null);if(saved)return saved;
      const response=await fetch(request);
      if(response.ok&&cache)await cache.put(url.href,response.clone()).catch(()=>{});
      return response;
    })());return;
  }
  const scope = new URL(self.registration.scope).pathname, page = url.pathname === scope || url.pathname === scope + 'index.html';
  if (request.mode === 'navigate' ? !page : !SHELL.test(url.pathname)) return;
  const version = url.searchParams.get('v');
  const navigation = request.mode === 'navigate' ? ++navigationSequence : 0;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const plain = request.mode === 'navigate' ? new URL('./', self.registration.scope).href : url.origin + url.pathname;
    if (version === null && LIBRARIES.some(path => new URL(path, self.registration.scope).href === plain)) {
      const saved = await cache.match(plain);
      if (saved) return saved;
    }
    // A file of a saved version is the same file for good (a changed file
    // gets a new version), so it comes from the saved copy: a page then
    // always gets its own version's files, even the saved page shown when
    // a newer one could not be saved, while the server already has newer.
    if (version !== null && request.mode !== 'navigate') {
      const saved = await cache.match(versioned(plain, version));
      if (saved) return saved;
    }
    try {
      const deadline = Date.now() + NAVIGATION_MS;
      const {response, html} = navigation
        ? await readShellPage(request, deadline)
        : {response: await fetch(request)};
      if (request.mode === 'navigate' && [500, 502, 503, 504].includes(response.status)) {
        // fetch resolves for HTTP failures. A temporary origin outage must
        // not replace a working installed shell with the error document.
        // Do not mask other HTTP decisions or intercept data/tile failures.
        const saved = await cache.match(plain);
        if (saved) return saved;
      }
      if (response.ok && request.mode === 'navigate') {
        // A page is shown once its required files for this version are saved
        // (quick when the version is unchanged: they are all saved), so it
        // always finds its own files even if the connection then drops. If
        // they cannot all be had, the saved page, complete with its files,
        // is shown instead.
        const next = pageVersion(html);
        if (next) {
          try {
            const superseding = await saveVersion(cache, next, response.clone(), shellFiles(html), navigation,
              {deadline, signal:request.signal});
            if (superseding) return superseding;
          } catch { const saved = await cache.match(plain); if (saved) return saved; }
        }
      } else if (response.ok) {
        // A standalone asset can still be used when Cache Storage rejects a
        // write. Keep required navigation/install writes strict in saveVersion.
        await cache.put(plain, response.clone()).catch(() => {});
        // Kept under its version only while that version is kept: the server
        // answers any ?v= with the current file, so a tab still open on a
        // dropped version would otherwise have newer bytes saved as its own.
        if (version !== null) {
          // Retention is only needed to write a version pin. If storage
          // cannot confirm it, skip the pin but still return the origin bytes.
          const kept = await keptVersions(cache).catch(() => []);
          if (kept.includes(version)) {
            await cache.put(versioned(plain, version), response.clone()).catch(() => {});
          }
        }
      }
      return response;
    } catch (error) {
      // A versioned file only from the same version; anything else from its
      // one saved copy.
      const saved = await cache.match(navigation || version === null ? plain : versioned(plain, version));
      if (saved) return saved;
      throw error;
    }
  })());
});
