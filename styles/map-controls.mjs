// MapLibre 5.24.0 terrain.pointCoordinate uses this same framebuffer and
// decoding. Queue both pixels into a GPU buffer and read only after its fence
// signals. Do not use native terrain unproject as a fallback: it blocks on
// exactly this read, including when a coordinate is missing.
function requestScaleTerrainPixels(map, points, signal) {
  const terrain = map.terrain, painter = terrain.painter;
  const context = painter?.context, gl = context?.gl;
  if (!gl?.fenceSync || !gl.getBufferSubData || gl.isContextLost()) return null;
  painter.maybeDrawDepth(true);
  painter.maybeDrawCoords();
  const slots = terrain.coordsIndex.map(id => id && [id, terrain.tileManager.getTileByID(id)]);
  const ratio = painter.pixelRatio / devicePixelRatio;
  const height = Math.round(painter.height / devicePixelRatio);
  const bytes = new Uint8Array(points.length * 4);
  const buffer = gl.createBuffer();
  if (!buffer) return null;
  let fence;
  try {
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes.length, gl.STREAM_READ);
    context.bindFramebuffer.set(terrain.getFramebuffer('coords').framebuffer);
    points.forEach(([x, y], i) => {
      gl.readPixels(Math.round(x * ratio), height - Math.round(y * ratio) - 1,
        1, 1, gl.RGBA, gl.UNSIGNED_BYTE, i * 4);
    });
    fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (fence) gl.flush();
  } catch (error) {
    if (fence) gl.deleteSync(fence);
    gl.deleteBuffer(buffer);
    throw error;
  } finally {
    context.bindFramebuffer.set(null);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  }
  if (!fence) {
    gl.deleteBuffer(buffer);
    return null;
  }
  const deadline = performance.now() + 3000;
  return new Promise((resolve, reject) => {
    let frame;
    const finish = (result, error) => {
      cancelAnimationFrame(frame);
      signal.removeEventListener('abort', abort);
      gl.deleteSync(fence);
      gl.deleteBuffer(buffer);
      if (error) reject(error);
      else resolve(result);
    };
    const abort = () => finish(null);
    const poll = () => {
      try {
        if (gl.isContextLost() || map.terrain !== terrain || performance.now() > deadline)
          return finish(null);
        const status = gl.clientWaitSync(fence, 0, 0);
        if (status === gl.TIMEOUT_EXPIRED) {
          frame = requestAnimationFrame(poll);
          return;
        }
        if (status !== gl.ALREADY_SIGNALED && status !== gl.CONDITION_SATISFIED) return finish(null);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
        try {
          gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, bytes);
        } finally {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        }
        const coords = [];
        for (let i = 0; i < bytes.length; i += 4) {
          const slot = slots[255 - bytes[i + 3]];
          if (!slot?.[1]) {
            coords.push(null);
            continue;
          }
          const [id, tile] = slot;
          if (terrain.tileManager.getTileByID(id) !== tile) return finish(null);
          const x = bytes[i] + ((bytes[i + 2] >> 4) << 8);
          const y = bytes[i + 1] + ((bytes[i + 2] & 15) << 8);
          const size = terrain._coordsTextureSize;
          const world = (1 << tile.tileID.canonical.z) * size;
          coords.push(new maplibregl.MercatorCoordinate(
            (tile.tileID.canonical.x * size + x) / world + tile.tileID.wrap,
            (tile.tileID.canonical.y * size + y) / world,
            terrain.getElevation(tile.tileID, x, y, size)
          ));
        }
        finish(coords);
      } catch (error) {
        finish(null, error);
      }
    };
    signal.addEventListener('abort', abort, {once:true});
    if (signal.aborted) abort();
    else frame = requestAnimationFrame(poll);
  });
}

// Calculate at the view centre just as the pinned MapLibre scale does, but
// never unproject synchronously inside move: on terrain it reads GPU depth.
export function createAtlasScaleControl({document, unit, detail}) {
  let map, node, pending, revision = 0, retries = 0, dirty = true, contextLost = false;
  const invalidate = () => {
    dirty = true;
    revision++;
    retries = 0;
  };
  const sourceChanged = ({sourceId, sourceDataType}) => {
    if (sourceDataType === 'content' && sourceId && sourceId === map?.getTerrain()?.source) invalidate();
  };
  const lost = () => {
    contextLost = true;
    invalidate();
    node.hidden = true;
    pending?.abort();
  };
  const restored = () => {
    contextLost = false;
    invalidate();
    map.triggerRepaint();
  };
  const draw = async () => {
    if (!dirty || !map || pending || contextLost) return;
    dirty = false;
    const {clientWidth: width, clientHeight: height} = map.getContainer();
    if (!(width > 0 && height > 0)) return;
    const k = 2 ** detail, sample = Math.min(100 * k, width);
    const points = [[(width - sample) / 2, height / 2], [(width + sample) / 2, height / 2]];
    let left, right;
    if (!map.terrain) {
      [left, right] = points.map(point => map.unproject(point));
    } else {
      const view = map, seq = revision;
      const controller = pending = new AbortController();
      let coords;
      try {
        coords = await requestScaleTerrainPixels(view, points, controller.signal);
      } catch {
        // A GPU or pinned renderer seam failure is not a reason to stall the UI.
      } finally {
        if (pending === controller) pending = undefined;
      }
      if (view !== map || controller.signal.aborted || seq !== revision) {
        if (dirty && !contextLost) map?.triggerRepaint();
        return;
      }
      if (!coords) {
        node.hidden = true;
        if (retries++ < 2) {
          dirty = true;
          view.triggerRepaint();
        }
        return;
      }
      // Match MapLibre's native empty-pixel projection without another GPU read.
      [left, right] = coords.map((coordinate, i) => coordinate?.toLngLat() ??
        view.transform.screenPointToLocation(new maplibregl.Point(...points[i])));
    }
    const projectedWidth = Math.round(map.project(right).x - map.project(left).x);
    const meters = left.distanceTo(right);
    if (!(meters > 0 && Number.isFinite(meters) && projectedWidth > 0)) {
      node.hidden = true;
      return;
    }
    const feet = meters * 3.2808;
    const [maxDistance, suffix] = unit === 'imperial'
      ? (feet > 5280 ? [feet / 5280, 'mi'] : [feet, 'ft'])
      : (meters >= 1000 ? [meters / 1000, 'km'] : [meters, 'm']);
    const magnitude = 10 ** Math.floor(Math.log10(maxDistance));
    const step = [5, 3, 2, 1].find(n => n * magnitude <= maxDistance) || 1;
    const distance = Number((step * magnitude).toPrecision(12));
    node.hidden = false;
    node.textContent = `${distance} ${suffix}`;
    node.style.width = `${Math.min(sample, projectedWidth) / k * distance / maxDistance}px`;
  };
  const events = ['move', 'resize', 'terrain', 'projectiontransition'];
  return {
    onAdd(view) {
      map = view;
      node = Object.assign(document.createElement('div'), {className:'maplibregl-ctrl maplibregl-ctrl-scale', hidden:true});
      for (const event of events) map.on(event, invalidate);
      map.on('sourcedata', sourceChanged);
      map.on('webglcontextlost', lost);
      map.on('webglcontextrestored', restored);
      map.on('render', draw);
      contextLost = false;
      invalidate();
      return node;
    },
    onRemove() {
      for (const event of events) map.off(event, invalidate);
      map.off('sourcedata', sourceChanged);
      map.off('webglcontextlost', lost);
      map.off('webglcontextrestored', restored);
      map.off('render', draw);
      pending?.abort();
      pending = undefined;
      node.remove(); map = node = undefined;
    },
    setView(nextUnit, nextDetail) {
      if (unit === nextUnit && detail === nextDetail) return;
      unit = nextUnit; detail = nextDetail;
      invalidate();
      map?.triggerRepaint();
    },
  };
}

// The app overrides MapLibre's default density to compensate for its 2x/4x
// detail layout. That override must follow the display just like a normal map.
// A resolution query is armed for the current DPR, not a fixed breakpoint.
// Observe ordinary resize/visibility changes and already-requested map frames,
// which also handles hosts that update DPR before notifying the window.
export function trackWebglDisplayDensity(map, detail, window = globalThis.window) {
  let observedDensity = window.devicePixelRatio, query, frame, disposed = false;
  const desired = () => window.devicePixelRatio / 2 ** detail();
  const differs = () => observedDensity !== window.devicePixelRatio || map.getPixelRatio() !== desired();
  const rearm = () => {
    query?.removeEventListener?.('change', request);
    observedDensity = window.devicePixelRatio;
    query = window.matchMedia?.(`(resolution: ${observedDensity}dppx)`);
    query?.addEventListener?.('change', request);
  };
  const update = () => {
    frame = undefined;
    if (disposed) return;
    if (observedDensity !== window.devicePixelRatio) rearm();
    const ratio = desired();
    if (map.getPixelRatio() !== ratio) {
      map.setPixelRatio(ratio);
      map.triggerRepaint();
    }
  };
  function request() {
    if (!disposed && frame === undefined && differs()) {
      // A MapLibre render event follows drawing; changing canvas size there
      // synchronously would discard the frame just drawn. Coalesce on the
      // next animation turn, outside the renderer. No idle frame polling.
      frame = window.requestAnimationFrame(update);
    }
  }
  function pageHide(event) { if (!event.persisted) dispose(); }
  function dispose() {
    if (disposed) return;
    disposed = true;
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined;
    query?.removeEventListener?.('change', request);
    window.removeEventListener('resize', request);
    window.visualViewport?.removeEventListener?.('resize', request);
    window.document.removeEventListener('visibilitychange', request);
    window.removeEventListener('pageshow', request);
    window.removeEventListener('pagehide', pageHide);
    map.off('render', request);
    map.off('remove', dispose);
  }
  rearm();
  window.addEventListener('resize', request);
  window.visualViewport?.addEventListener?.('resize', request);
  window.document.addEventListener('visibilitychange', request);
  window.addEventListener('pageshow', request);
  window.addEventListener('pagehide', pageHide);
  map.on('render', request);
  map.on('remove', dispose);
  request();
  return dispose;
}

// MapLibre 5.24.0 prepares tile clipping before renderLayer rejects hidden
// layers. Skip that work with the very same visibility predicate, before any
// stencil state changes. Keep the immutable vendor distribution/prototype
// untouched; visibility and zoom are read afresh for every frame/style.
const hiddenTileMaskGuards = new WeakMap();
export function installHiddenTileMaskGuard(map) {
  const painter = map?.painter, original = painter?._renderTileClippingMasks;
  if (typeof original !== 'function' || !Number.isFinite(painter?.transform?.zoom))
    throw new Error('Pinned MapLibre tile-mask boundary unavailable');
  // The existing WebGL setup hook is also called after context restoration.
  installRasterRefreshGuard(map);
  if (hiddenTileMaskGuards.get(painter) === original) return;
  const guarded = function(layer, ...args) {
    if (layer.isHidden(this.transform.zoom)) return;
    return original.call(this, layer, ...args);
  };
  painter._renderTileClippingMasks = guarded;
  hiddenTileMaskGuards.set(painter, guarded);
}

// MapLibre 5.24.0 marks an explicitly refreshed errored tile 'expired'.
// For a raster tile with no previous texture, that makes an undrawable
// tile renderable before its replacement arrives. Keep existing textures
// drawable, but acquire a missing one exactly as a first load. Limit the
// pinned private seam to the synchronous refresh call on this map instance.
const rasterRefreshGuards = new WeakMap();
export function installRasterRefreshGuard(map) {
  const original = map?.refreshTiles;
  if (typeof original !== 'function') return;
  if (rasterRefreshGuards.get(map) === original) return;
  const guarded = function(sourceId, ...args) {
    const manager = this.style?.tileManagers?.[sourceId], reload = manager?._reloadTile;
    if (manager?.getSource?.()?.type !== 'raster' || typeof reload !== 'function' ||
        typeof manager.getTileByID !== 'function') {
      return original.call(this, sourceId, ...args);
    }
    const own = Object.hasOwn(manager, '_reloadTile');
    manager._reloadTile = function(id, state, ...rest) {
      const tile = this.getTileByID(id);
      if (state === 'expired' && tile?.state === 'errored' && !tile.texture) state = 'loading';
      return reload.call(this, id, state, ...rest);
    };
    try {
      return original.call(this, sourceId, ...args);
    } finally {
      if (own) manager._reloadTile = reload;
      else delete manager._reloadTile;
    }
  };
  map.refreshTiles = guarded;
  rasterRefreshGuards.set(map, guarded);
}

// DOM layout for the map's controls. All measurements are in visible CSS
// pixels: More detail scales the map and counter-scales its control container.
export function installControlLayout({frame, mapElement, panel, status, readout, details, corner}) {
  const document = frame.ownerDocument, window = document.defaultView, root = document.documentElement;
  const inset = document.createElement('div');
  inset.className = 'map-control-insets'; inset.setAttribute('aria-hidden', 'true');
  document.body.append(inset);
  const originalDetailsHeight = details?.style.maxHeight || '';
  let disposed = false, queued;
  const request = window.requestAnimationFrame?.bind(window) || (fn => window.setTimeout(fn, 16));
  const cancel = window.cancelAnimationFrame?.bind(window) || window.clearTimeout.bind(window);
  const set = (name, value) => {
    const next = `${Math.max(0, Math.round(value * 100) / 100)}px`;
    if (root.style.getPropertyValue(name) !== next) root.style.setProperty(name, next);
  };
  const currentCorner = () => corner ?? mapElement.querySelector('.maplibregl-ctrl-bottom-left');
  const visible = element => {
    if (!element || element.hidden) return null;
    const style = window.getComputedStyle(element), rect = element.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0 ? rect : null;
  };
  function update() {
    if (disposed) return;
    const f = frame.getBoundingClientRect();
    if (!f.width || !f.height) return;
    const vv = window.visualViewport, safe = window.getComputedStyle(inset);
    const top = Math.max(f.top, vv?.offsetTop || 0);
    const left = Math.max(f.left, vv?.offsetLeft || 0);
    const right = Math.min(f.right, vv ? vv.offsetLeft + vv.width : window.innerWidth);
    const bottom = Math.min(f.bottom, vv ? vv.offsetTop + vv.height : window.innerHeight);
    const gap = 8, sl = parseFloat(safe.paddingLeft) || 0, sr = parseFloat(safe.paddingRight) || 0;
    const st = parseFloat(safe.paddingTop) || 0, sb = parseFloat(safe.paddingBottom) || 0;
    const low = bottom - Math.max(10, sb), high = top + Math.max(10, st);
    const bottomSheet = window.matchMedia ? window.matchMedia('(max-width:650px)').matches : window.innerWidth <= 650;
    const menu = visible(panel);
    // The ruler and readout stay in the bottom-left corner; the menu above
    // them is shortened instead of pushing them into the middle of the map.
    const x = left + Math.max(10, sl);
    const creditDock = visible(mapElement.querySelector('.atlas-flat-credit-box:not(.maplibregl-ctrl-attrib)'));
    const available = Math.max(1, right - Math.max(10, sr) - x - (creditDock ? creditDock.width + gap : 42));
    set('--map-control-left', x - f.left);
    set('--map-control-width', available);
    set('--map-info-right', f.right - right + Math.max(10, sr));
    set('--map-info-bottom', f.bottom - low);
    set('--map-info-width', Math.max(1, right - left - Math.max(10, sl) - Math.max(10, sr)));
    const stackElement = currentCorner();
    if (!stackElement) {
      // A failed renderer has no scale or readout. The menu still needs to
      // scroll clear of the status message, including when it wraps.
      const notice = visible(status);
      const overlaps = menu && notice && menu.left < notice.right && menu.right > notice.left;
      const floor = overlaps ? Math.min(low, notice.top - gap) : low;
      set('--map-panel-height', Math.max(48, floor - (menu?.top ?? high)));
      return;
    }
    // Measure the actual stack after its available width is applied. A long
    // readout can wrap; its height is not a fixed 80-pixel clearance.
    const stack = stackElement.getBoundingClientRect(), height = stack.height;
    const detail = visible(details);
    const horizontalOverlap = rect => rect && rect.left < x + stack.width + gap && rect.right > x - gap;
    const desktopDetail = !bottomSheet && horizontalOverlap(detail);
    let stackTop = menu ? Math.max(high, menu.top + 48 + gap) : high;
    if (desktopDetail) stackTop = Math.max(stackTop, detail.top + 48 + gap);
    // The credits popover ends 40px above the info button's bottom. Reserve
    // space above it for the ruler/readout and the narrow menu's header, so
    // long credits scroll instead of pushing the controls above the viewport.
    set('--map-info-height', Math.max(1, low - 40 - stackTop - height - gap));
    // The status pill, bottom sheets and expanded credits are obstacles only
    // where they share the corner's column.
    let floor = low;
    for (const obstacle of [visible(status), bottomSheet ? detail : null, visible(mapElement.querySelector('.maplibregl-ctrl-attrib-inner, .atlas-flat-credit-box[open] .atlas-flat-credit-content'))]) {
      if (horizontalOverlap(obstacle) && obstacle.top < floor + gap && obstacle.bottom > floor - height - gap)
        floor = Math.min(floor, obstacle.top - gap);
    }
    set('--map-control-bottom', f.bottom - floor);
    // A top-anchored desktop panel must scroll above the footer, not push the
    // footer above its top edge. Restore the CSS bottom-sheet cap on phones.
    if (details) {
      const cap = desktopDetail ? `${Math.max(48, Math.min(f.height - 80, floor - height - gap - detail.top))}px` : originalDetailsHeight;
      if (details.style.maxHeight !== cap) details.style.maxHeight = cap;
    }
    // Reserve the bottom controls' measured height and let the expanded menu
    // scroll above that area.
    set('--map-panel-height', menu ? Math.max(48, floor - height - gap - menu.top) : Math.max(48, bottom - high - Math.max(10, sb)));
  }
  function schedule() {
    if (disposed || queued !== undefined) return;
    queued = request(() => { queued = undefined; update(); });
  }
  const resizer = typeof window.ResizeObserver === 'function' ? new window.ResizeObserver(schedule) : null;
  const attribution = mapElement.querySelector('.maplibregl-ctrl-attrib, .atlas-flat-credit-box');
  // The inset probe has an empty content box; padding changes its border box.
  resizer?.observe(inset, {box: 'border-box'});
  for (const element of [frame, panel, status, readout, details, currentCorner(), mapElement.querySelector('.atlas-flat-credit-box'), attribution?.querySelector('.maplibregl-ctrl-attrib-inner, .atlas-flat-credit-content')])
    if (element) resizer?.observe(element);
  // New status text can wrap the pill onto more lines: lay out at once, so
  // the corner never waits for a later frame's resize notification. The map
  // rewrites the same text on every idle event; only a real change counts.
  let statusText = status?.textContent;
  const text = new window.MutationObserver(() => {
    if (status.textContent === statusText) return;
    statusText = status.textContent; update();
  });
  if (status) text.observe(status, {childList: true, characterData: true, subtree: true});
  const changes = new window.MutationObserver(schedule);
  for (const element of [mapElement, panel, status, readout, details, attribution])
    if (element) changes.observe(element, {attributes: true, attributeFilter: ['class', 'hidden', 'open']});
  window.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('scroll', schedule);
  document.fonts?.ready.then(schedule);
  update();
  return {update, destroy() {
    disposed = true; if (queued !== undefined) cancel(queued);
    resizer?.disconnect(); changes.disconnect(); text.disconnect(); inset.remove();
    if (details) details.style.maxHeight = originalDetailsHeight;
    window.removeEventListener('resize', schedule);
    window.visualViewport?.removeEventListener('resize', schedule);
    window.visualViewport?.removeEventListener('scroll', schedule);
  }};
}

// MapLibre owns credit collection/sanitization. The user's explicit toggle
// owns the presentation state; data, resize and drag callbacks must not erase
// a remembered choice. No private MapLibre members are used here.
export function rememberAttribution(container, {open = false, changed = () => {}} = {}) {
  if (!container) return () => {};
  const window = container.ownerDocument.defaultView;
  const button = container.querySelector('.maplibregl-ctrl-attrib-button');
  if (!button) return () => {};
  let expanded = open === true, disposed = false;
  const showClass = 'maplibregl-compact-show';
  function apply() {
    if (disposed) return;
    if (!container.classList.contains('maplibregl-compact')) container.classList.add('maplibregl-compact');
    if (container.classList.contains(showClass) !== expanded) container.classList.toggle(showClass, expanded);
    if (container.hasAttribute('open') !== expanded) container.toggleAttribute('open', expanded);
    if (button.getAttribute('aria-expanded') !== String(expanded)) button.setAttribute('aria-expanded', String(expanded));
  }
  function click(event) {
    // Own only the presentation toggle. Cancelling the native <summary>
    // action prevents a second, inverted toggle after the event handlers.
    event.preventDefault(); event.stopImmediatePropagation();
    expanded = !expanded; apply(); changed(expanded);
  }
  function keydown(event) {
    if (event.key !== 'Escape' || !expanded) return;
    event.preventDefault(); event.stopPropagation(); expanded = false;
    apply(); changed(false); button.focus();
  }
  apply();
  const observer = new window.MutationObserver(apply);
  observer.observe(container, {attributes: true, attributeFilter: ['class', 'open']});
  button.addEventListener('click', click, true);
  container.addEventListener('keydown', keydown);
  return () => { disposed = true; observer.disconnect(); button.removeEventListener('click', click, true); container.removeEventListener('keydown', keydown); };
}

// Installation belongs to the page shell: it must work even if the renderer
// or a map provider fails. Nothing here loads map code or contacts a service.
export function installPwaInstall({window = globalThis.window, document = window.document} = {}) {
  const byId = id => document.getElementById(id);
  const opener = byId('pwa-install-open'), dialog = byId('pwa-install');
  const closeButton = byId('pwa-install-close'), nativeButton = byId('pwa-install-native');
  const ios = byId('pwa-install-ios'), generic = byId('pwa-install-generic'), status = byId('pwa-install-status');
  if (!opener || !dialog || !closeButton || !nativeButton || !ios || !generic || !status) return {destroy() {}};

  const navigator = window.navigator;
  // iPad Safari can use a desktop Mac user agent. This heuristic only chooses
  // relevant instructions; it never decides whether the app is installed.
  const iosInstructions = /iPad|iPhone|iPod/.test(navigator.userAgent || '')
    || (/Mac/.test(navigator.platform || navigator.userAgent || '') && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.('(display-mode: standalone)');
  let deferredPrompt = null, prompting = false, installedThisSession = false, destroyed = false;
  let returnFocus = null, fallback = null;
  const listeners = [];
  const listen = (target, type, callback, options) => {
    target.addEventListener(type, callback, options);
    listeners.push(() => target.removeEventListener(type, callback, options));
  };
  // This describes the current window only. Do not persist an "installed"
  // flag: installation and removal in other contexts cannot be detected here.
  const runningAsApp = () => navigator.standalone === true || standalone?.matches === true;
  const unavailable = () => runningAsApp() || installedThisSession;
  // Native dialogs reflect this attribute through .open; unsupported
  // browsers have only the attribute used by our fallback.
  const isOpen = () => dialog.hasAttribute('open');
  const saveStyle = (element, property) => [element.style.getPropertyValue(property), element.style.getPropertyPriority(property)];
  const restoreStyle = (element, property, [value, priority]) => {
    if (value) element.style.setProperty(property, value, priority);
    else element.style.removeProperty(property);
  };
  const restoreAttribute = (element, name, value) => {
    if (value === null) element.removeAttribute(name);
    else element.setAttribute(name, value);
  };
  function restoreFocus() {
    if (fallback) {
      const state = fallback;
      fallback = null;
      state.backdrop.remove();
      dialog.classList.remove('pwa-install-fallback');
      restoreAttribute(dialog, 'role', state.role);
      restoreStyle(document.body, 'overflow', state.overflow);
      for (const {element, ariaHidden, pointerEvents, inert} of state.background) {
        restoreAttribute(element, 'aria-hidden', ariaHidden);
        restoreStyle(element, 'pointer-events', pointerEvents);
        if (state.supportsInert) element.inert = inert;
      }
    }
    const target = returnFocus;
    returnFocus = null;
    if (target?.isConnected && !target.closest('[hidden], [inert]') && !unavailable()) target.focus();
  }
  function close() {
    if (isOpen()) {
      if (!fallback && typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
    restoreFocus();
  }
  function render() {
    if (destroyed) return;
    const hidden = unavailable();
    const nativeHidden = hidden || (!deferredPrompt && !prompting);
    const nativeFocused = document.activeElement === nativeButton;
    // Disabling or hiding the active action can synchronously move focus to
    // the body. Transfer it first, without disturbing a user's later focus.
    if (nativeFocused && (nativeHidden || prompting) && !hidden && isOpen()) closeButton.focus();
    opener.hidden = hidden;
    // Keep the toolbar action focusable while the browser prompt is pending.
    // The click guard prevents another prompt or an accidental help dialog.
    if (prompting) {
      opener.setAttribute('aria-busy', 'true');
      opener.setAttribute('aria-disabled', 'true');
    } else {
      opener.removeAttribute('aria-busy');
      opener.removeAttribute('aria-disabled');
    }
    if (deferredPrompt || prompting) {
      opener.removeAttribute('aria-haspopup');
      opener.removeAttribute('aria-controls');
    } else {
      opener.setAttribute('aria-haspopup', 'dialog');
      opener.setAttribute('aria-controls', dialog.id);
    }
    ios.hidden = !iosInstructions;
    generic.hidden = iosInstructions;
    nativeButton.hidden = nativeHidden;
    nativeButton.disabled = prompting;
    nativeButton.textContent = prompting ? 'Waiting for browser…' : 'Install app';
    if (hidden) close();
  }
  function open() {
    if (destroyed || unavailable() || document.body.dataset.ui === 'watch' || isOpen()) return;
    // WebKit pointer clicks need not focus buttons. Restore the invoking
    // control even when the previously focused control remains active.
    returnFocus = opener;
    render();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else {
      // Browsers predating dialog also predate inert. The backdrop, pointer
      // guards, focus guards and aria-hidden work independently of that API.
      const backdrop = document.createElement('div');
      backdrop.id = 'pwa-install-backdrop';
      backdrop.setAttribute('aria-hidden', 'true');
      fallback = {
        backdrop, role: dialog.getAttribute('role'), overflow: saveStyle(document.body, 'overflow'),
        supportsInert: 'inert' in window.HTMLElement.prototype,
        background: [...document.body.children].filter(element => element !== dialog && !element.contains(dialog))
          .map(element => ({element, ariaHidden: element.getAttribute('aria-hidden'),
            pointerEvents: saveStyle(element, 'pointer-events'), inert: element.inert})),
      };
      for (const {element} of fallback.background) {
        element.setAttribute('aria-hidden', 'true');
        element.style.setProperty('pointer-events', 'none', 'important');
        if (fallback.supportsInert) element.inert = true;
      }
      document.body.style.setProperty('overflow', 'hidden', 'important');
      document.body.append(backdrop);
      dialog.classList.add('pwa-install-fallback');
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('open', '');
    }
    closeButton.focus();
  }
  const setStatus = text => {
    if (destroyed || unavailable()) return;
    status.textContent = text;
    status.hidden = !text;
  };
  async function requestInstall({direct = false} = {}) {
    if (!deferredPrompt || prompting || destroyed || unavailable() || document.body.dataset.ui === 'watch') return;
    const prompt = deferredPrompt;
    const initialFocus = document.activeElement, initialLocation = window.location.href;
    let failed = false;
    // Each browser event is usable once, even if the prompt is dismissed or
    // fails. A later beforeinstallprompt event can offer a fresh attempt.
    deferredPrompt = null;
    prompting = true;
    setStatus('Follow your browser’s installation prompt.');
    render();
    try {
      // Invoke prompt synchronously from this click to retain user activation.
      const result = await prompt.prompt();
      const choice = await (prompt.userChoice || result);
      setStatus(choice?.outcome === 'accepted'
        ? 'Your browser accepted the installation request. Finish any browser steps, then open Railway Atlas from your apps.'
        : choice?.outcome === 'dismissed'
          ? 'Installation dismissed. You can still use the browser menu instructions below.'
          : 'Finish any installation steps shown by your browser, or use the menu instructions below.');
    } catch {
      failed = true;
      setStatus('Your browser could not open the installation prompt. Use the browser menu instructions below.');
    } finally {
      prompting = false;
      render();
      // A failed direct prompt can fall back to instructions, but a delayed
      // result must not interrupt another control or a changed map location.
      const sameInteraction = direct && !destroyed && !unavailable() && document.body.dataset.ui !== 'watch'
        && window.location.href === initialLocation
        && [initialFocus, opener, document.body].includes(document.activeElement);
      if (sameInteraction && !isOpen()) {
        if (failed) open();
        else if (document.activeElement === document.body) opener.focus();
      }
    }
  }
  listen(opener, 'click', () => {
    if (prompting || destroyed || unavailable() || document.body.dataset.ui === 'watch') return;
    if (deferredPrompt) requestInstall({direct: true});
    else open();
  });
  listen(closeButton, 'click', close);
  listen(nativeButton, 'click', () => requestInstall());
  listen(dialog, 'close', () => { if (!isOpen()) restoreFocus(); });
  listen(dialog, 'cancel', event => { event.preventDefault(); close(); });
  listen(dialog, 'keydown', event => {
    if (fallback) event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'Tab') return;
    const items = [...dialog.querySelectorAll('button:not([disabled]), a[href], [tabindex="0"]')]
      .filter(element => !element.closest('[hidden], [inert]'));
    const first = items[0], last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  });
  const blockBackground = event => {
    if (!fallback || !isOpen() || (event.target instanceof window.Node && dialog.contains(event.target))) return;
    if (event.cancelable) event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'keydown' && event.key === 'Escape') close();
    else if (/^(?:focus|key|click)/.test(event.type)) closeButton.focus();
  };
  // Capture also covers focus()/click() from another control and pointer
  // capture left over from a map gesture; the backdrop alone cannot do that.
  for (const type of ['focus', 'focusin', 'keydown', 'keyup', 'click', 'dblclick', 'contextmenu',
    'pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mousemove', 'mouseup',
    'touchstart', 'touchmove', 'touchend', 'wheel']) listen(window, type, blockBackground, {capture: true, passive: false});
  listen(window, 'beforeinstallprompt', event => {
    if (typeof event.prompt !== 'function') return;
    event.preventDefault();
    if (unavailable()) return;
    deferredPrompt = event;
    setStatus('');
    render();
  });
  listen(window, 'appinstalled', () => { installedThisSession = true; deferredPrompt = null; render(); });
  listen(window, 'pageshow', render);
  listen(document, 'visibilitychange', render);
  if (standalone?.addEventListener) listen(standalone, 'change', render);
  else if (standalone?.addListener) { standalone.addListener(render); listeners.push(() => standalone.removeListener(render)); }
  render();
  return {destroy() {
    destroyed = true;
    deferredPrompt = null;
    for (const remove of listeners) remove();
    close();
  }};
}

// MapLibre attribution hardening stays in an existing, versioned app module:
// an older worker already precaches it during an interrupted shell upgrade.
// Preserve upstream attribution fix 1da69f3cd913a39fa948708e01478663bf48bc27
// and retain GeoJSON raw bytes across interrupted parses. Inputs and output
// are pinned; the public v5 renderer API stays unchanged.
//
// The atlas.4 repair adds traditional Mongolian label shaping inside the
// distribution, at the same hook the RTL text plugin's Arabic shaping
// uses: atlasMongolianShapeText (defined below, embedded verbatim
// between the atlas-mongolian markers) runs inside the text transform, so
// Mongolian letters become private-use contextual forms before glyph
// collection and shaping, and atlasMongolianVerticalize restacks each
// Mongolian run vertically at the end of shaping, breaking long runs
// into further columns at the label's size budget. The glyph supply for
// the forms is the atlas's own (glyph-fallback.mjs). atlas.4 supersedes
// the atlas.3 shaping, whose generated forms carried advances measured
// without their trailing joiner (the stacked column's joining spine
// broke at the letter joints) and whose runs formed one unbounded
// column.
// Joining model (DerivedJoiningType, Unicode 17; the Mongolian shaping
// model of the Unicode Mongolian shaping draft): Mongolian letters are
// dual-joining. Free variation selectors (U+180B–U+180D, U+180F) are
// transparent and select the preceding letter's variant. U+180A NIRUGU
// and U+200D ZWJ are join-causing: they join on both sides and take no
// form of their own. U+180E MVS and U+202F NNBSP are the Mongolian
// model's mid-word spaces: a letter joins forward across them (the
// letter before one takes the form it would take before a joining
// neighbour — the standardized variants confirm a medial context
// there), but not backward (the letter after one starts as at a word
// start). Everything else — spaces, digits, other scripts — breaks the
// word. The letter span U+1820–U+18AA is treated uniformly as
// dual-joining; U+1807, a syllable boundary marker, is treated as a
// break. Substitution replaces letters one-for-one and passes every
// other character through, so the string's length never changes.
export function atlasMongolianShapeText(text) {
  if (!/[\u1800-\u18AF\u{11660}-\u{1167F}]/u.test(text)) return text;
  const chars = [...text];
  const codes = chars.map(char => char.codePointAt(0));
  const isLetter = code => (code >= 0x1820 && code <= 0x18AA) || (code >= 0x11660 && code <= 0x1167F);
  const isSelector = code => code === 0x180B || code === 0x180C || code === 0x180D || code === 0x180F;
  const selectorValue = code => code === 0x180B ? 1 : code === 0x180C ? 2 : code === 0x180D ? 3 : 4;
  const isJoiner = code => code === 0x180A || code === 0x200D;
  const isMidSpace = code => code === 0x180E || code === 0x202F;
  const out = chars.slice();
  let i = 0;
  while (i < codes.length) {
    if (!isLetter(codes[i]) && !isJoiner(codes[i])) { i++; continue; }
    // One word: letters with their selectors, join-causing marks and
    // mid-word spaces.
    let end = i;
    const letters = [];
    while (end < codes.length && (isLetter(codes[end]) || isSelector(codes[end]) || isJoiner(codes[end]) || isMidSpace(codes[end]))) {
      if (isLetter(codes[end])) letters.push(end);
      end++;
    }
    for (const at of letters) {
      // The nearest word member on each side, selectors aside: a letter
      // joins backward to a letter or a join-causing mark, and forward
      // to those or to a mid-word space.
      let prev = false, next = false;
      for (let j = at - 1; j >= i; j--) {
        if (isSelector(codes[j])) continue;
        prev = isLetter(codes[j]) || isJoiner(codes[j]);
        break;
      }
      for (let j = at + 1; j < end; j++) {
        if (isSelector(codes[j])) continue;
        next = isLetter(codes[j]) || isJoiner(codes[j]) || isMidSpace(codes[j]);
        break;
      }
      const form = prev && next ? 2 : prev ? 3 : next ? 1 : 0;
      const fvs = at + 1 < codes.length && isSelector(codes[at + 1]) ? selectorValue(codes[at + 1]) : 0;
      const code = codes[at];
      const index = code <= 0x18AA ? code - 0x1820 : 139 + (code - 0x11660);
      out[at] = String.fromCodePoint(fvs === 0
        ? 0xF0000 + index * 4 + form
        : 0xF0300 + (index * 4 + form) * 4 + (fvs - 1));
    }
    i = end;
  }
  return out.join('');
}

// The layout half, called from the patched shaping entry with the
// finished horizontal shaping: each Mongolian run inside a line is
// restacked as vertical columns at the run's own place — glyphs keep
// the run's starting x, and y advances downward by each glyph form's
// advance (the horizontal advance of the form, which the 90-degree
// rotation turns into the vertical step). Glue characters between the
// run's first and last letters (spaces between the words of a name, the
// vowel separator, narrow no-break spaces, joiners, nirugu) stack with
// it, so a multi-word name forms one column with vertical gaps.
// A run whose column would exceed the label's own size budget wraps
// into further columns, the way horizontal lines wrap at maxWidth:
// maxWidth is the bound determineLineBreaks applies to a line's
// advance sum, reinterpreted here as the column's height budget (the
// same value, the label's one size constraint). A break prefers the
// run's spaces — word boundaries; the space stays with the column it
// ends — and a single word longer than the bound breaks mid-word at
// the bound, as horizontal shaping breaks long words; a lone glyph
// taller than the bound is placed anyway. Columns progress in +x from
// the run's x, each starting at the run's top, by the column pitch:
// the shaping's line height, or the column's ink width when that is
// wider (or no line height was passed), so columns never overlap.
// Glyph order stays reading order. The shaping's right and bottom grow
// to cover every column's ink and stack, so collision keeps other
// labels clear. Glyphs outside runs are untouched.
// Vertical-orientation shapings (writingMode 2) and line placement —
// which shapes with an infinite maxWidth — keep the horizontal run.
export function atlasMongolianVerticalize(shaping, writingMode, maxWidth, lineHeight) {
  if (writingMode === 2 || !isFinite(maxWidth)) return;
  const isForm = code => (code >= 0xF0000 && code < 0xF02AC) || (code >= 0xF0300 && code < 0xF0DB0);
  const isGlue = code => code === 0x20 || code === 0x180E || code === 0x202F || code === 0x200D || code === 0x180A;
  const isSpace = code => code === 0x20 || code === 0x180E || code === 0x202F;
  // Runs are gathered across the shaping's lines: horizontal shaping
  // has already wrapped a long label at the same bound, so one
  // Mongolian run can span two positioned lines — restacking each
  // line's piece separately would start the second piece at the same x
  // one line lower, interleaving its glyphs with the first piece's
  // column. In reading order across the lines, a run simply continues
  // (any intervening text would appear between the pieces and break
  // the span), so the pieces merge back into one run here.
  const glyphs = [];
  for (const line of shaping.positionedLines) glyphs.push(...line.positionedGlyphs);
  let i = 0;
  while (i < glyphs.length) {
    if (!isForm(glyphs[i].glyph) && !isGlue(glyphs[i].glyph)) { i++; continue; }
    let end = i, first = -1, last = -1;
    while (end < glyphs.length && (isForm(glyphs[end].glyph) || isGlue(glyphs[end].glyph))) {
      if (isForm(glyphs[end].glyph)) { if (first < 0) first = end; last = end; }
      end++;
    }
    if (first >= 0) {
      // Partition the run into columns by unscaled advance sum, the
      // comparison determineLineBreaks makes against maxWidth.
      const columns = [];
      let column = [], height = 0, forms = 0, spaceAt = -1, spaceHeight = 0;
      for (let k = first; k <= last; k++) {
        const glyph = glyphs[k];
        if (isForm(glyph.glyph) && forms > 0 && height + glyph.metrics.advance > maxWidth) {
          if (spaceAt > 0) {
            columns.push(column.slice(0, spaceAt));
            column = column.slice(spaceAt);
            height -= spaceHeight;
            forms = column.reduce((count, at) => count + (isForm(glyphs[at].glyph) ? 1 : 0), 0);
            spaceAt = -1;
            if (forms > 0 && height + glyph.metrics.advance > maxWidth) {
              columns.push(column); column = []; height = 0; forms = 0;
            }
          } else {
            columns.push(column); column = []; height = 0; forms = 0;
          }
        }
        column.push(k);
        height += glyph.metrics.advance;
        if (isForm(glyph.glyph)) forms++;
        else if (isSpace(glyph.glyph) && forms > 0) { spaceAt = column.length; spaceHeight = height; }
      }
      if (column.length) columns.push(column);
      let x = glyphs[first].x;
      const top = glyphs[first].y;
      for (const members of columns) {
        let y = top, inkLeft = Infinity, inkRight = -Infinity, scale = 1;
        for (const k of members) {
          const glyph = glyphs[k];
          glyph.x = x;
          glyph.y = y;
          y += glyph.metrics.advance * glyph.scale;
          scale = glyph.scale;
          if (isForm(glyph.glyph)) {
            if (glyph.metrics.left < inkLeft) inkLeft = glyph.metrics.left;
            if (glyph.metrics.left + glyph.metrics.width > inkRight) inkRight = glyph.metrics.left + glyph.metrics.width;
            const right = x + (glyph.metrics.left + glyph.metrics.width - 1) * glyph.scale;
            if (right > shaping.right) shaping.right = right;
            const bottom = glyph.y + (-glyph.metrics.top - 1 + glyph.metrics.height) * glyph.scale;
            if (bottom > shaping.bottom) shaping.bottom = bottom;
          }
        }
        if (y > shaping.bottom) shaping.bottom = y;
        const inkWidth = inkRight > inkLeft ? inkRight - inkLeft : 0;
        x += Math.max(isFinite(lineHeight) && lineHeight > 0 ? lineHeight : 0, inkWidth) * scale;
      }
    }
    i = end;
  }
}

// Recovery verifies each rebuilt distribution byte for byte. The packaged
// entry supplies the original function text before the minifier rewrites it.
export const MAPLIBRE_MONGOLIAN_SOURCE = import.meta.atlasMongolianSource ??
  `/*atlas-mongolian-start*/${atlasMongolianShapeText.toString()}\n${atlasMongolianVerticalize.toString()}/*atlas-mongolian-end*/`;
export const MAPLIBRE_MONGOLIAN_EDITS = Object.freeze([
  Object.freeze(['function Mh(t,e,n){', `${MAPLIBRE_MONGOLIAN_SOURCE}function Mh(t,e,n){`]),
  Object.freeze(['Bs.applyArabicShaping&&(t=Bs.applyArabicShaping(t)),t}',
    'Bs.applyArabicShaping&&(t=Bs.applyArabicShaping(t)),t=atlasMongolianShapeText(t),t}']),
  Object.freeze(['(_,n,r,i,g,a,l,u,p,c,f,y),!function(t){for(const e of t)if(0!==e.positionedGlyphs.length)return !1;return !0}(w)&&_}',
    '(_,n,r,i,g,a,l,u,p,c,f,y),atlasMongolianVerticalize(_,p,o,a),!function(t){for(const e of t)if(0!==e.positionedGlyphs.length)return !1;return !0}(w)&&_}']),
]);
// Track separate load invocations before async request transforms, native
// actor reads after admission, and actual provider cancellation. Workers own
// their own latest in-flight tile writes. Untracked MapLibre requests do not
// acquire an Atlas lease or change their provider cancellation path.
export function createMapLibreTileDemand(){
  const active=new Map();
  const owners=new WeakMap();
  const latest=new WeakMap();
  const entries=new WeakMap();
  const evictedTiles=new WeakSet();
  const expired=AbortSignal.abort(new DOMException('Tile demand ended','AbortError'));
  let sequence=0;
  // Invocations can settle transformRequest out of order. Keep the order
  // before any await, independently of admitted/queued worker reads.
  function enter(tile,retain,url){
    const previous=entries.get(tile),token={release:retain?.(url)};
    entries.set(tile,token);
    if(previous&&!previous.admitted) release(tile,previous);
    return token;
  }
  function release(tile,token){
    if(entries.get(tile)===token) entries.delete(tile);
    token?.release?.();
    if(token) token.release=undefined;
  }
  function entryCurrent(tile,token){return entries.get(tile)===token && !evictedTiles.has(tile);}
  function begin(tile,entry){
    if(entry)entry.admitted=true;
    const id=++sequence;
    const controller=new AbortController();
    if(!owners.has(tile))owners.set(tile,new Set());
    owners.get(tile).add(id);
    active.set(id,{provider:controller,native:null,entry});
    latest.set(tile,id);
    return {atlasTileDemand:id};
  }
  function attach({atlasTileDemand:id},native){
    const item=active.get(id);
    if(!item)throw new Error("Missing tile generation");
    item.native=native;
  }
  function current(tile,{atlasTileDemand:id}){return latest.get(tile)===id && !evictedTiles.has(tile);}
  function finish(tile,{atlasTileDemand:id}){
    const ids=owners.get(tile);
    if(!ids?.delete(id))return false;
    if(ids.size===0)owners.delete(tile);
    release(tile,active.get(id)?.entry);
    active.delete(id);
    return true;
  }
  function retire(tile){
    const ids=owners.get(tile);
    latest.delete(tile);
    release(tile,entries.get(tile));
    if(!ids?.size)return false;
    for(const id of [...ids]){
      const entry=active.get(id);
      finish(tile,{atlasTileDemand:id});
      entry?.native?.abort(expired.reason);
      entry?.provider.abort(expired.reason);
    }
    return true;
  }
  function evict(tile){evictedTiles.add(tile);return retire(tile);}
  function evicted(tile){return evictedTiles.has(tile);}
  function tracks(url){return url.startsWith('atlasrail://')||url.startsWith('atlastext://')||url.startsWith('atlastracks://');}
  // The provider never sees an already-obsolete renderer lease. A worker
  // cancelling one of its reads does not retire the whole tile generation.
  async function read(params,workerController,delegate){
    if(!Object.hasOwn(params,'atlasTileDemand'))return delegate(params,workerController);
    const local=active.get(params.atlasTileDemand)?.provider.signal??expired;
    local.throwIfAborted();
    const worker=workerController.signal;
    worker.throwIfAborted();
    if(typeof AbortSignal.any==='function')return delegate(params,{signal:AbortSignal.any([local,worker])});
    const controller=new AbortController();
    const abortLocal=()=>controller.abort(local.reason), abortWorker=()=>controller.abort(worker.reason);
    local.addEventListener('abort',abortLocal,{once:true});worker.addEventListener('abort',abortWorker,{once:true});
    try{return await delegate(params,controller);}
    finally{local.removeEventListener('abort',abortLocal);worker.removeEventListener('abort',abortWorker);}
  }
  return {tracks,read,enter,release,entryCurrent,begin,attach,current,finish,retire,evict,evicted};
}

// Build the older, pinned intermediate generations from their original
// selector. Only the final .14 -> .15 step enables count-tile leases.
const priorSelector = "url.startsWith('atlastext://')";
const countSelector = priorSelector+"||url.startsWith('atlastracks://')";
const demandSource = (import.meta.atlasDemandSource ?? createMapLibreTileDemand.toString())
  .replace(countSelector,priorSelector);
const MAPLIBRE_DEMAND_EDITS = [
  ['function B(){return L||(L=new k(F(),t.M),L.registerMessageHandler("GR",((e,i,o)=>t.m(i,o)))),L}',
    `const atlasTileDemand=(${demandSource})();function B(){return L||(L=new k(F(),t.M),L.registerMessageHandler("GR",((e,i,o)=>atlasTileDemand.read(i,o,t.m)))),L}`],
  ['const t=e.tileID.canonical.url(this.tiles,this.map.getPixelRatio(),this.scheme),i={request:yield this.map._requestManager.transformRequest(t,"Tile"),uid:e.uid,',
    'const t=e.tileID.canonical.url(this.tiles,this.map.getPixelRatio(),this.scheme),entered=atlasTileDemand.tracks(t)?atlasTileDemand.enter(e,(!this.map._requestManager._transformRequestFn&&e.tileID.canonical.z<=this.maxzoom)?this.map._atlasRetainTileRead:null,t):null;let i;try{i={request:yield this.map._requestManager.transformRequest(t,"Tile"),uid:e.uid,'],
  ['overzoomParameters:yield this._getOverzoomParameters(e),etag:e.etag};i.request.collectResourceTiming=this._collectResourceTiming;let o="RT"',
    'overzoomParameters:yield this._getOverzoomParameters(e),etag:e.etag}}catch(error){const stale=entered&&!atlasTileDemand.entryCurrent(e,entered);if(entered)atlasTileDemand.release(e,entered);if(stale)return{atlasObsolete:true};throw error}if(entered&&!atlasTileDemand.entryCurrent(e,entered)){atlasTileDemand.release(e,entered);return{atlasObsolete:true}}i.request.collectResourceTiming=this._collectResourceTiming;let o="RT"'],
  ['e.abortController=new AbortController;try{const t=yield e.actor.sendAsync({type:o,data:i},e.abortController);if(delete e.abortController,e.aborted)return;this._afterTileLoadWorkerResponse(e,t);const a={};return (null==t?void 0:t.etagUnmodified)&&(a.unmodified=!0),a}catch(t){if(delete e.abortController,e.aborted)return;if(t&&404!==t.status)throw t;this._afterTileLoadWorkerResponse(e,null);}',
    'const requested=i.overzoomParameters?.overzoomRequest??i.request,tracked=atlasTileDemand.tracks(requested.url);if(tracked&&(e.aborted||atlasTileDemand.evicted(e))){if(entered)atlasTileDemand.release(e,entered);return{atlasObsolete:true}}if(!tracked&&entered)atlasTileDemand.release(e,entered);const lease=tracked?atlasTileDemand.begin(e,entered):null,native=new AbortController;if(lease){Object.assign(requested,lease);atlasTileDemand.attach(lease,native)}e.abortController=native;try{const t=yield e.actor.sendAsync({type:o,data:i},native);if(e.abortController===native)delete e.abortController;if(lease&&!atlasTileDemand.current(e,lease))return{atlasObsolete:true};if(e.aborted)return;this._afterTileLoadWorkerResponse(e,t);const a={};return (null==t?void 0:t.etagUnmodified)&&(a.unmodified=!0),a}catch(t){if(e.abortController===native)delete e.abortController;if(lease&&!atlasTileDemand.current(e,lease))return{atlasObsolete:true};if(e.aborted)return;if(t&&404!==t.status)throw t;this._afterTileLoadWorkerResponse(e,null)}finally{if(lease)atlasTileDemand.finish(e,lease)}'],
  ['if("loading"===e.state)return new Promise(((t,i)=>{e.reloadPromise={resolve:t,reject:i};}))}',
    'if("loading"===e.state){if(entered)atlasTileDemand.release(e,entered);return new Promise(((t,i)=>{e.reloadPromise={resolve:t,reject:i};}))}}'],
  ['e.abortController&&(e.abortController.abort(),delete e.abortController),e.actor&&(yield e.actor.sendAsync({type:"AT",data:{uid:e.uid,type:this.type,source:this.id}}));',
    'atlasTileDemand.retire(e);e.abortController&&(e.abortController.abort(),delete e.abortController),e.actor&&(yield e.actor.sendAsync({type:"AT",data:{uid:e.uid,type:this.type,source:this.id}}));'],
  ['e.unloadVectorData(),e.actor&&(yield e.actor.sendAsync({type:"RMT",data:{uid:e.uid,type:this.type,source:this.id}}));',
    'atlasTileDemand.evict(e)&&(e.aborted=true);e.unloadVectorData(),e.actor&&(yield e.actor.sendAsync({type:"RMT",data:{uid:e.uid,type:this.type,source:this.id}}));'],
  ['const t=yield this._source.loadTile(e);this._tileLoaded(e,i,o,t);',
    'const t=yield this._source.loadTile(e);t?.atlasObsolete||this._tileLoaded(e,i,o,t);'],
];
// Main-thread generation checks alone do not protect the worker's decoded
// cache when two physical reads were already admitted. Give only the
// WorkerTile currently owning this uid permission to update those maps.
const workerEdits=[
  ['const o=this._startRequestTiming(t),n=new s(t);this.tileState.startLoading(i,n);const a=new AbortController;n.abort=a;try{const s=yield e.o(t.request,a);if(t.etag',
    'const o=this._startRequestTiming(t),n=new s(t),managed=Object.hasOwn(t.request,"atlasTileDemand");if(managed){this._atlasVectorLoads??=new Map;this._atlasVectorLoads.set(i,n)}const owns=()=>!managed||this._atlasVectorLoads.get(i)===n;this.tileState.startLoading(i,n);const a=new AbortController;n.abort=a;try{const s=yield e.o(t.request,a);if(!owns())return null;if(t.etag'],
  ['try{return yield this._parseWorkerTile(n,t,g)}finally{this.tileState.clearParsing(i);}}catch(e){throw this.tileState.finishLoading(i),n.status="done",this.tileState.markLoaded(i,n),e}',
    'try{return yield this._parseWorkerTile(n,t,g)}finally{if(!managed||this.tileState.parsing[i]===g)this.tileState.clearParsing(i)}}catch(e){if(!owns())return null;throw this.tileState.finishLoading(i),n.status="done",this.tileState.markLoaded(i,n),e}finally{if(managed&&owns())this._atlasVectorLoads.delete(i)}'],
  ['abortTile(t){return e._(this,void 0,void 0,(function*(){this.tileState.abort(t.uid);}))}removeTile(t){return e._(this,void 0,void 0,(function*(){this.tileState.removeLoaded(t.uid);}))}}class g{',
    'abortTile(t){return e._(this,void 0,void 0,(function*(){if(this._atlasVectorLoads?.delete(t.uid))this.tileState.clearParsing(t.uid);this.tileState.abort(t.uid);}))}removeTile(t){return e._(this,void 0,void 0,(function*(){if(this._atlasVectorLoads?.delete(t.uid)){this.tileState.abort(t.uid);this.tileState.clearParsing(t.uid)}this.tileState.removeLoaded(t.uid);}))}}class g{'],
];
MAPLIBRE_DEMAND_EDITS.push(...workerEdits);

// Only these four demand call sites and the local tracker changed after
// atlas.5. Recover the same current build from an authenticated cached input.
export const MAPLIBRE_ATLAS5_HANDOFF_EDITS=Object.freeze([
  ['atlasTileDemand.enter(e):null',
    'atlasTileDemand.enter(e,(!this.map._requestManager._transformRequestFn&&e.tileID.canonical.z<=this.maxzoom)?this.map._atlasRetainTileRead:null,t):null'],
  ['catch(error){if(entered&&!atlasTileDemand.entryCurrent(e,entered))return{atlasObsolete:true};throw error}if(entered&&!atlasTileDemand.entryCurrent(e,entered))return{atlasObsolete:true};',
    'catch(error){const stale=entered&&!atlasTileDemand.entryCurrent(e,entered);if(entered)atlasTileDemand.release(e,entered);if(stale)return{atlasObsolete:true};throw error}if(entered&&!atlasTileDemand.entryCurrent(e,entered)){atlasTileDemand.release(e,entered);return{atlasObsolete:true}}'],
  ['if(tracked&&(e.aborted||atlasTileDemand.evicted(e)))return{atlasObsolete:true};const lease=tracked?atlasTileDemand.begin(e):null',
    'if(tracked&&(e.aborted||atlasTileDemand.evicted(e))){if(entered)atlasTileDemand.release(e,entered);return{atlasObsolete:true}}if(!tracked&&entered)atlasTileDemand.release(e,entered);const lease=tracked?atlasTileDemand.begin(e,entered):null'],
  ['if("loading"===e.state)return new Promise(((t,i)=>{e.reloadPromise={resolve:t,reject:i};}))}',
    'if("loading"===e.state){if(entered)atlasTileDemand.release(e,entered);return new Promise(((t,i)=>{e.reloadPromise={resolve:t,reject:i};}))}}'],
]);

function upgradeAtlas5Demand(source){
  const begin='const atlasTileDemand=(',end=')();function B()';
  const startAt=source.indexOf(begin),endAt=source.indexOf(end,startAt+begin.length);
  if(startAt<0||endAt<0||source.split(begin).length!==2||source.split(end).length!==2)
    throw new Error('Unexpected cached MapLibre demand tracker');
  let result=source.slice(0,startAt+begin.length)+demandSource+source.slice(endAt);
  for(const [before,after] of MAPLIBRE_ATLAS5_HANDOFF_EDITS){
    if(result.split(before).length!==2)throw new Error('Unexpected cached MapLibre request route');
    result=result.replace(before,()=>after);
  }
  return result;
}

// Placement and painting happen before the renderer drops retired symbol
// tiles. A removed tile can have won the final placement, hiding the still
// visible tile until an unrelated paint. Carry that actual retirement into
// one new placement generation, bypassing only the previous-generation
// recency test. No retirement means no added frame or work.
export const MAPLIBRE_SYMBOL_FADE_RELEASE_EDITS = Object.freeze([
  ["releaseSymbolFadeTiles(){for(const e of this._inViewTiles.getAllIds())this._inViewTiles.getTileById(e).holdingForSymbolFade()&&this._removeTile(e);}",
    "releaseSymbolFadeTiles(){let r=false;for(const e of this._inViewTiles.getAllIds())if(this._inViewTiles.getTileById(e).holdingForSymbolFade()){this._removeTile(e);r=true;}return r;}"],
  ["_releaseSymbolFadeTiles(){for(const e in this.tileManagers)this.tileManagers[e].releaseSymbolFadeTiles();}",
    "_releaseSymbolFadeTiles(){let r=false;for(const e in this.tileManagers)if(this.tileManagers[e].releaseSymbolFadeTiles())r=true;return this._atlasSymbolFadeRelease=r;}"],
  ["this.pauseablePlacement.isDone()&&!this.placement.stillRecent(c(),e.zoom)",
    "this.pauseablePlacement.isDone()&&(this._atlasSymbolFadeRelease||!this.placement.stillRecent(c(),e.zoom))"],
  ["this._layerOrderChanged=!1),this.pauseablePlacement.isDone()",
    "this._layerOrderChanged=!1,this._atlasSymbolFadeRelease=false),this.pauseablePlacement.isDone()"],
  ["(this._styleDirty=!0),this.style&&!this._placementDirty&&this.style._releaseSymbolFadeTiles();const _=this._sourcesDirty||this._styleDirty||this._placementDirty;",
    "(this._styleDirty=!0);const atlasFadeRelease=this.style&&!this._placementDirty&&this.style._releaseSymbolFadeTiles();const _=this._sourcesDirty||this._styleDirty||this._placementDirty||atlasFadeRelease;"],
]);

function repairSymbolFadeRelease(source){
  for(const [before,after] of MAPLIBRE_SYMBOL_FADE_RELEASE_EDITS){
    if(source.split(before).length!==2)throw new Error('Unexpected MapLibre symbol retirement path');
    source=source.replace(before,()=>after);
  }
  return source;
}

// Unit vectors can round a parallel dot product outside acos's domain.
export const MAPLIBRE_GLOBE_ANGLE_EDIT = Object.freeze(['Math.acos(t*n+e*r);return -e*n+t*r>0?o:-o', 'Math.acos(Math.max(-1,Math.min(1,t*n+e*r)));return -e*n+t*r>0?o:-o']);
function repairGlobeAngle(source) {
  const [before, after] = MAPLIBRE_GLOBE_ANGLE_EDIT;
  if (source.split(before).length !== 2) throw new Error('Unexpected MapLibre globe angle code');
  return source.replace(before, after);
}
// Skip construction while an entire worker layout family is explicitly hidden.
const MAPLIBRE_HIDDEN_WORKER_EDITS = [
 ['const t=this._layers[i.id]=e.bT(i,s);t._featureFilter=e.ah(t.filter,s),this.keyCache[i.id]&&delete this.keyCache[i.id];',
  'delete this._layers[i.id];if(i.layout?.visibility!=="none"){const t=this._layers[i.id]=e.bT(i,s);t._featureFilter=e.ah(t.filter,s);}this.keyCache[i.id]&&delete this.keyCache[i.id];'],
 ['const i=t.map((e=>this._layers[e.id])),s=i[0];if(s.isHidden())continue;',
  'if(t.every(x=>x.layout?.visibility==="none"))continue;const i=t.map((x=>{if(this._layers[x.id])return this._layers[x.id];const y=this._layers[x.id]=e.bT(x,s);y._featureFilter=e.ah(y.filter,s);return y;})),s=i[0];if(s.isHidden())continue;'],
];
function deferHiddenWorkerLayers(source) {
  for (const [before, after] of MAPLIBRE_HIDDEN_WORKER_EDITS) {
    if (source.split(before).length !== 2) throw new Error('Unexpected MapLibre worker style index');
    source = source.replace(before, () => after);
  }
  return source;
}
// For mutable GeoJSON, ownership must survive both worker and renderer completion.
export const MAPLIBRE_GEOJSON_OWNERSHIP_EDITS = Object.freeze([
  ["loadTile(t){return e._(this,void 0,void 0,(function*(){const{uid:e}=t,i=new s(t);i.abort=new AbortController;try{const s=this.loadVectorTile(t);if(!s)return null;const{vectorTile:r,rawData:o}=s;i.vectorTile=r,this.tileState.markLoaded(e,i);const n={rawData:o};this.tileState.setParsing(e,n);try{return yield this._parseWorkerTile(i,t,n)}finally{this.tileState.clearParsing(e);}}catch(t){throw i.status=\"done\",this.tileState.markLoaded(e,i),t}}))}",
   "loadTile(t){return e._(this,void 0,void 0,(function*(){const{uid:e}=t,i=new s(t);i.abort=new AbortController;let attached=false;try{const s=this.loadVectorTile(t);if(!s)return null;const{vectorTile:r,rawData:o}=s;i.vectorTile=r,this.tileState.markLoaded(e,i);attached=true;const n={rawData:o};this.tileState.setParsing(e,n);try{return yield this._parseWorkerTile(i,t,n)}finally{if(this.tileState.parsing[e]===n)this.tileState.clearParsing(e);}}catch(t){i.status=\"done\";if(!attached||this.tileState.getLoaded(e)===i)this.tileState.markLoaded(e,i);throw t}}))}"],
  ["e.abortController=new AbortController;const o=yield this.actor.sendAsync({type:t,data:i},e.abortController);delete e.abortController,e.unloadVectorData(),e.aborted||e.loadVectorData(o,this.map.painter,\"RT\"===t);",
   "const atlasGeoOwner=new AbortController;e.abortController=atlasGeoOwner;let o;try{o=yield this.actor.sendAsync({type:t,data:i},atlasGeoOwner)}catch(atlasErr){if(e.abortController!==atlasGeoOwner||e.aborted||this._removed)return{atlasObsolete:true};delete e.abortController;throw atlasErr}if(e.abortController!==atlasGeoOwner||e.aborted||this._removed)return{atlasObsolete:true};delete e.abortController;e.unloadVectorData(),e.loadVectorData(o,this.map.painter,\"RT\"===t);"]
]);
// A worker reply is not an acknowledgement: it may lose renderer ownership.
// Use one serial per worker scope and record acceptance on the source that
// actually installed the bytes. Weak keys avoid retaining removed tiles.
export const MAPLIBRE_GEOJSON_RAW_EDITS = Object.freeze([
  ["class p{constructor(e,t,i,s=f){", "let atlasGeoRawSerial=0;class p{constructor(e,t,i,s=f){"],
  ["_parseWorkerTile(t,i,s){return e._(this,void 0,void 0,(function*(){this._atlasPendingRaw||(this._atlasPendingRaw=new WeakMap);s&&this._atlasPendingRaw.set(t,s);const n=this._atlasPendingRaw.get(t);let r=yield t.parse(t.vectorTile,this.layerIndex,this.availableImages,this.actor,i.subdivisionGranularity);if(n){const{rawData:i}=n;r=e.e({rawTileData:i.slice(0),encoding:\"mvt\"},r);this._atlasPendingRaw.delete(t);}return r}))}", "_parseWorkerTile(t,i,s){return e._(this,void 0,void 0,(function*(){this._atlasPendingRaw||(this._atlasPendingRaw=new WeakMap);s&&this._atlasPendingRaw.set(t,s);const n=this._atlasPendingRaw.get(t);const token=t.atlasRawToken??(t.atlasRawToken=++atlasGeoRawSerial);let r=yield t.parse(t.vectorTile,this.layerIndex,this.availableImages,this.actor,i.subdivisionGranularity);r.atlasRawToken=token;if(i.atlasRawToken!==token){const raw=n?n.rawData.slice(0):h(t.vectorTile).rawData;r=e.e({rawTileData:raw,encoding:\"mvt\"},r);}if(this._atlasPendingRaw.get(t)===n)this._atlasPendingRaw.delete(t);return r}))}"],
  ["const atlasGeoOwner=new AbortController;", "this._atlasAcceptedRaw||(this._atlasAcceptedRaw=new WeakMap);const accepted=this._atlasAcceptedRaw.get(e);i.atlasRawToken=e.latestRawTileData?accepted:undefined;const atlasGeoOwner=new AbortController;"],
  ["e.unloadVectorData(),e.loadVectorData(o,this.map.painter,\"RT\"===t);", "e.unloadVectorData();if(!o||o.atlasRawToken!==i.atlasRawToken){e.latestRawTileData=undefined;e.latestEncoding=undefined;}e.loadVectorData(o,this.map.painter,\"RT\"===t);if(o?.rawTileData||o?.atlasRawToken===i.atlasRawToken&&e.latestRawTileData)this._atlasAcceptedRaw.set(e,o.atlasRawToken);else this._atlasAcceptedRaw.delete(e);"]
]);
// Exact edits from scripts/atlas-637-ivs/build.mjs. Keep the offline
// upgrade self-contained for clients with only the previous shell cached.
const ivsEdits = [
  ["class Vh{constructor(t=\"\",e=[],n=[])", "function atlasUnits(text) {\n    if (!/[\\uFE00-\\uFE0F\\u{E0100}-\\u{E01EF}]/u.test(text)) return text;\n    const out = [];\n    for (const ch of text) {\n        const prev = out.at(-1);\n        if (/^[\\uFE00-\\uFE0F\\u{E0100}-\\u{E01EF}]$/u.test(ch) &&\n            prev && /^[\\p{Unified_Ideograph}\\u3006\\u3007\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF\\u{20000}-\\u{2FA1F}\\u{30000}-\\u{3347F}]$/u.test(prev))\n            out[out.length - 1] += ch;\n        else out.push(ch);\n    }\n    return out;\n}\nfunction atlasSpan(unit) {\n    return unit.length > (unit.codePointAt(0) > 65535 ? 2 : 1) ? 2 : 1;\n}\nfunction atlasKey(unit) {\n    const base = unit.codePointAt(0), vs = unit.codePointAt(base > 65535 ? 2 : 1);\n    return vs === undefined ? base : 0x110000 + 256 * base + (vs < 65536 ? vs - 0xfe00 : vs - 0xe0100 + 16);\n}\nfunction atlasSections(sections) {\n    if (sections.length < 2 || !sections.some(s => /^[\\uFE00-\\uFE0F\\u{E0100}-\\u{E01EF}]/u.test(s.text))) return sections;\n    const out = [];\n    let last;\n    for (const section of sections) {\n        if (section.image) { last = null; out.push(section); continue; }\n        const copy = {text: section.text, fontStack: section.fontStack};\n        if (last && copy.text) {\n            const tail = [...last.text].at(-1), first = String.fromCodePoint(copy.text.codePointAt(0));\n            if (atlasUnits(tail + first).length === 1) {\n                last.text += first;\n                copy.text = copy.text.slice(first.length);\n            }\n        }\n        if (copy.text) { last = copy; out.push(copy); }\n    }\n    return out;\n}\nclass Vh{constructor(t=\"\",e=[],n=[])"],
  ["for(const t of v.sections)if(t.image)f[t.image.name]", "for(const t of atlasSections(v.sections))if(t.image)f[t.image.name]"],
  ["for(const s of t)if(e[s.codePointAt(0)]=!0,(n||r)&&i)", "for(const s of atlasUnits(t))if(e[atlasKey(s)]=!0,(n||r)&&i)"],
  ["n.addTextSection(r,e);return n}length()", "n.addTextSection(r,e);\n        if(n.sections.length>1){\n            const units=atlasUnits(n.text);\n            if(Array.isArray(units)){\n                let offset=0;\n                for(const u of units){\n                    if(atlasSpan(u)===2)n.sectionIndex[offset+1]=n.sectionIndex[offset];\n                    offset+=atlasSpan(u);\n                }\n            }\n        }\n        return n}length()"],
  ["determineLineBreaks(t,e,n,r,i){const s=[],o=this.determineAverageLineWidth(t,e,n,r,i),a=this.hasZeroWidthSpaces();let l=0,u=0;const c=this.text[Symbol.iterator]();let h=c.next();const p=this.text[Symbol.iterator]();p.next();let f=p.next();const d=this.text[Symbol.iterator]();d.next(),d.next();let y=d.next();for(;!h.done;){const e=this.getSection(u),m=h.value.codePointAt(0);if(Ss(m)||(l+=Ph(m,e,n,r,t,i)),!f.done){const t=ws(m),n=f.value.codePointAt(0);(Th[m]||t||\"imageName\"in e||!y.done&&Fh[n])&&s.push(Bh(u+1,l,o,s,zh(m,n,t&&a),!1));}u++,h=c.next(),f=p.next(),y=d.next();}return Ch(Bh(this.length(),l,o,s,0,!0))}determineAverageLineWidth(t,e,n,r,i){let s=0,o=0;for(const e of this.text){const a=this.getSection(o);s+=Ph(e.codePointAt(0),a,n,r,t,i),o++;}return s/Math.max(1,Math.ceil(s/e))}}", "determineLineBreaks(t,e,n,r,i){const s=[],o=this.determineAverageLineWidth(t,e,n,r,i),a=this.hasZeroWidthSpaces();let l=0,u=0;const units=atlasUnits(this.text),c=units[Symbol.iterator]();let h=c.next();const p=units[Symbol.iterator]();p.next();let f=p.next();const d=units[Symbol.iterator]();d.next(),d.next();let y=d.next();for(;!h.done;){const e=this.getSection(u),m=h.value.codePointAt(0);if(Ss(m)||(l+=Ph(atlasKey(h.value),e,n,r,t,i)),!f.done){const t=ws(m),n=f.value.codePointAt(0);(Th[m]||t||\"imageName\"in e||!y.done&&Fh[n])&&s.push(Bh(u+atlasSpan(h.value),l,o,s,zh(m,n,t&&a),!1));}u+=atlasSpan(h.value),h=c.next(),f=p.next(),y=d.next();}return Ch(Bh(this.length(),l,o,s,0,!0))}determineAverageLineWidth(t,e,n,r,i){let s=0,o=0;for(const e of atlasUnits(this.text)){const a=this.getSection(o);s+=Ph(atlasKey(e),a,n,r,t,i),o+=atlasSpan(e);}return s/Math.max(1,Math.ceil(s/e))}}"],
  ["for(const s of o.text){const a=o.getSection(w)", "for(const s of atlasUnits(o.text)){const a=o.getSection(w)"],
  ["let x;if(\"fontStack\"in a){if(x=cp(a,d,y,b,e,n)", "w+=atlasSpan(s);let x;if(\"fontStack\"in a){if(x=cp(a,atlasKey(s),y,b,e,n)"],
  ["p+=S.advance*a.scale+u,w++;}", "p+=S.advance*a.scale+u;}"],
  ["const g=e.bY(d.glyphDependencies,(e=>Object.keys(e).map(Number)))", "let hasIVS=false;const g=e.bY(d.glyphDependencies,(e=>{const ids=Object.keys(e).map(Number);if(ids[ids.length-1]>=0x110000)hasIVS=true;return ids}))"],
  ["k=new i(w),x=new e.cN(b,I)", "k=hasIVS?(function pack(map,Atlas) {\n    const packed=Object.create(null), aliases=[];\n    for (const stack in map) {\n        const entries=packed[stack]=Object.create(null);\n        for(const key in map[stack]) {\n            const glyph=map[stack][key];\n            if (+key>=0x110000 && glyph && glyph.id!==+key) {\n                entries[glyph.id]=glyph;\n                aliases.push([stack,key,glyph.id]);\n            } else entries[key]=glyph;\n        }\n    }\n    const atlas=new Atlas(aliases.length?packed:map);\n    for(const [stack,key,id] of aliases)atlas.positions[stack][key]=atlas.positions[stack][id];\n    return atlas;\n})(w,i):new i(w),x=new e.cN(b,I)"],
  ["glyphAtlasImage:k.image,imageAtlas:x", "atlasMissing:hasIVS?(function missing(map) {\n    let rows;\n    for (const stack in map) for (const id in map[stack])\n        if (+id>=0x110000 && map[stack][id]?.id!==+id) (rows??=[]).push([stack,+id]);\n    return rows;\n})(w):undefined,glyphAtlasImage:k.image,imageAtlas:x"],
  ["loadVectorData(e,i,o){if(!0!==", "loadVectorData(e,i,o){if(!e?.etagUnmodified)this.atlasMissing=e?.atlasMissing;if(!0!=="],
  ["_getAndCacheGlyphsPromise(e,i){return t._(", "_getAndCacheGlyphsPromise(e,i){\n        if(i>=0x110000){\n            const base=Math.floor((i-0x110000)/256);\n            const selected=this.atlasSelect?.(e,i);\n            if(selected)return Promise.resolve({stack:e,id:i,glyph:selected});\n            return this._getAndCacheGlyphsPromise(e,base).then(row=>({...row,id:i}));\n        }\n        return t._("],
  ["_drawGlyph(e,i,o){const a=i===w", "_drawGlyph(e,i,o,unit){const a=i===w"],
  ["const s=e[r].draw(String.fromCodePoint(o)),n=", "const s=e[r].draw(unit??String.fromCodePoint(o)),n="]
];
export const MAPLIBRE_BACKPORT = Object.freeze({
  upstreamSha256: '45a9b07a9189ce56054c620a947ccf41e291e58c95e9b61533b740aaa65ee5cb',
  previousSha256: 'a1689c6e2f7119abaff9706daeaf6c3a2e9b184cf670120db5344f27b3c6caed',
  atlas5Target: 'vendor/maplibre-gl-5.24.0-atlas.5.js',
  atlas5Sha256: 'd8680fdaa15e2ed5345d3f913612ff4122b64d2a0487ef7175f137741c10018c',
  atlas4Sha256: 'd0ed321052a01314a9b3dd5384e0acecb1399fc755f4d3e3f07681f6ba213150',
  atlas6Sha256: '8ec05e0482b754be105a5fecc95c95db56c0d9db77f1c72ad56ae351f3bc7d70',
  atlas6Target: 'vendor/maplibre-gl-5.24.0-atlas.6.js',
  atlas7Target: 'vendor/maplibre-gl-5.24.0-atlas.7.js',
  atlas7Sha256: '270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038',
  atlas9Target: 'vendor/maplibre-gl-5.24.0-atlas.9.js',
  atlas9Sha256: '222c0c8b82d954c2d22c26d1eb43e9b763c06ea923caf4329f07aed8c42b390c',
  atlas10Sha256: 'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86',
  atlas10Target: 'vendor/maplibre-gl-5.24.0-atlas.10.js',
  atlas11Sha256: '0c50f49ef1c8edf21103b7c44faeb693579beb7c4f897d09384b9674482ed31d',
  atlas11Target: 'vendor/maplibre-gl-5.24.0-atlas.11.js',
  atlas12Sha256: '2c31b14c4accedfdc629ca6b0dd3cf0139cf8c6167cd6fec79beef27369a781c',
  atlas12Target: 'vendor/maplibre-gl-5.24.0-atlas.12.js',
  atlas13Target: 'vendor/maplibre-gl-5.24.0-atlas.13.js',
  atlas13Sha256: 'eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8',
  atlas14Target: 'vendor/maplibre-gl-5.24.0-atlas.14.js',
  atlas14Sha256: '3b84f89a64435154945a11d90ec4b227fd86f4aeec6be5fa49749e41b32ec186',
  atlas15Target: 'vendor/maplibre-gl-5.24.0-atlas.15.js',
  atlas15Sha256: 'ba27f88efdb4a3595a0c9c3025dd98b46db1735703e088bf2bdcf6d3e1827ee3',
  sha256: '25ea90cbfef1cbfc8a1e124ba3d8625eba3bb65d83b6efe5f669218c3fa29c37',
  target: 'vendor/maplibre-gl-5.24.0-atlas.16.js',
});
export async function backportMapLibre524(bytes, subtle) {
  if (!subtle) throw new Error('MapLibre backport requires integrity verification');
  const digest = async value => [...new Uint8Array(await subtle.digest('SHA-256', value))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('');
  const inputHash = await digest(bytes);
  // A second measurement of an unchanged latitude can repeatedly
  // coincide with the only frame where placement has just committed.
  // Keep one completed sample per measurement instance. Never skip a
  // pending fence or infer success from the queue becoming empty: failed
  // waits also clear the queue. Re-use only the inputs of a real readback.
  const settleGlobe = async atlas15 => {
    if (await digest(atlas15) !== MAPLIBRE_BACKPORT.atlas15Sha256) throw new Error('Unexpected MapLibre output (atlas.15 intermediate)');
    let raw = new TextDecoder('utf-8', {fatal:true}).decode(atlas15);
    for (const [before,after] of [
      ["updateErrorLoop(e,t){const i=this._updateCount;return this._readbackQueue?", "updateErrorLoop(e,t){const i=this._updateCount;if(this._cachedRenderContext.context.gl.isContextLost())this._atlasMeasured=null;return this._readbackQueue?"],
      ["i>=this._lastReadbackFrame+this._measureWaitFrames&&this._renderErrorTexture(e,t),this._updateCount++", "i>=this._lastReadbackFrame+this._measureWaitFrames&&(!this._atlasMeasured||!Object.is(e,this._atlasMeasured[0])||!Object.is(t,this._atlasMeasured[1]))&&(this._renderErrorTexture(e,t),this._readbackQueue.atlasInput=[e,t]),this._updateCount++"],
      ["this._readbackQueue=null,this._measuredError=ni._parseRGBA8float(this._resultBuffer)", "this._atlasMeasured=e.isContextLost()?null:this._readbackQueue.atlasInput,this._readbackQueue=null,this._measuredError=ni._parseRGBA8float(this._resultBuffer)"],
    ]) {
      if (raw.split(before).length !== 2) throw new Error('Unexpected MapLibre globe measurement source');
      raw = raw.replace(before,()=>after);
    }
    const result = new TextEncoder().encode(raw);
    if (await digest(result) !== MAPLIBRE_BACKPORT.sha256) throw new Error('Unexpected MapLibre output');
    return result;
  };
  if (inputHash === MAPLIBRE_BACKPORT.atlas15Sha256) return settleGlobe(bytes);
  const addCountDemand = async atlas14 => {
    if (await digest(atlas14) !== MAPLIBRE_BACKPORT.atlas14Sha256) throw new Error('Unexpected MapLibre output (atlas.14 intermediate)');
    const raw = new TextDecoder('utf-8', {fatal:true}).decode(atlas14);
    if (raw.split(priorSelector).length !== 2) throw new Error('Unexpected MapLibre tile lease selector');
    const out = new TextEncoder().encode(raw.replace(priorSelector,countSelector));
    return settleGlobe(out);
  };
  if (inputHash === MAPLIBRE_BACKPORT.atlas14Sha256) return addCountDemand(bytes);
  // Move the click dead-zone test from every delta to single-touch activation.
  // Use any second contact (including a stationary one) as a hard boundary.
  const repairTouchPan = async atlas13 => {
    if (await digest(atlas13) !== MAPLIBRE_BACKPORT.atlas13Sha256) throw new Error('Unexpected MapLibre output (atlas.13 intermediate)');
    const raw = new TextDecoder('utf-8', {fatal:true}).decode(atlas13);
    const marker = '_shouldBePrevented(e){return e<(this._map.cooperativeGestures.isEnabled()?2:1)}';
    if (raw.split(marker).length !== 2) throw new Error('Unexpected MapLibre touch pan handler');
    const at = raw.indexOf(marker), start = raw.lastIndexOf('class ', at), end = raw.indexOf('class ', at);
    if (start < 0 || end < 0) throw new Error('Unexpected MapLibre touch pan bounds');
    let handler = raw.slice(start, end);
    for (const [before, after] of [
   ['this._active=!1,this._touches={}','this._atlasSingleAccepted=!1,this._atlasPureSingle=!0,this._active=!1,this._touches={}'],
   ['_calculateTransform(e,i,o){o.length>0&&(this._active=!0);','_calculateTransform(e,i,o){o.length>0&&(this._active=!0);o.length>1&&(this._atlasPureSingle=!1,this._atlasSingleAccepted=!1);'],
   ['this._sum._add(l),this._sum.mag()<this._clickTolerance?void 0:{around:r.div(n),panDelta:l}','this._sum._add(l),this._sum.mag()<this._clickTolerance&&!(this._atlasPureSingle&&this._atlasSingleAccepted)?void 0:(()=>{const d=this._atlasPureSingle&&!this._atlasSingleAccepted?new t.P(this._sum.x,this._sum.y):l;this._atlasPureSingle&&(this._atlasSingleAccepted=!0);return {around:r.div(n),panDelta:d}})()']
    ]) {
      if (handler.split(before).length !== 2) throw new Error('Unexpected MapLibre touch pan code');
      handler = handler.replace(before, () => after);
    }
    const out = new TextEncoder().encode(raw.slice(0,start) + handler + raw.slice(end));
    return addCountDemand(out);
  };
  if (inputHash === MAPLIBRE_BACKPORT.atlas13Sha256) return repairTouchPan(bytes);
  const repairIvs = async atlas12 => {
    if (await digest(atlas12) !== MAPLIBRE_BACKPORT.atlas12Sha256) throw new Error('Unexpected MapLibre output (atlas.12 intermediate)');
    let source = new TextDecoder('utf-8', {fatal:true}).decode(atlas12);
    for (const [before, after] of ivsEdits) {
      if (source.split(before).length !== 2) throw new Error('Unexpected MapLibre IVS code');
      source = source.replace(before, () => after);
    }
    return repairTouchPan(new TextEncoder().encode(source));
  };
  if (inputHash === MAPLIBRE_BACKPORT.atlas12Sha256) return repairIvs(bytes);
  const repairGeoJsonOwnership = async atlas11 => {
    if (await digest(atlas11) !== MAPLIBRE_BACKPORT.atlas11Sha256) throw new Error('Unexpected MapLibre output (atlas.11 intermediate)');
    let source = new TextDecoder('utf-8', {fatal:true}).decode(atlas11);
    for (const [before, after] of [...MAPLIBRE_GEOJSON_OWNERSHIP_EDITS, ...MAPLIBRE_GEOJSON_RAW_EDITS]) {
      if (source.split(before).length !== 2) throw new Error('Unexpected MapLibre GeoJSON ownership code');
      source = source.replace(before, () => after);
    }
    return repairIvs(new TextEncoder().encode(source));
  };
  if (inputHash === MAPLIBRE_BACKPORT.atlas11Sha256) return repairGeoJsonOwnership(bytes);
  const repairUtf8 = async atlas10 => {
    if (await digest(atlas10) !== MAPLIBRE_BACKPORT.atlas10Sha256) throw new Error('Unexpected MapLibre output (atlas.10 intermediate)');
    const source = new TextDecoder('utf-8', {fatal:true}).decode(atlas10);
    // The bundled pbf writer joins UTF-16 surrogates with OR. Use addition
    // for the plane offset; it can carry into bits set by the lead surrogate.
    const bad = 'r=i-55296<<10|r-56320|65536,i=null';
    const fixed = 'r=((i-55296)<<10)+(r-56320)+65536,i=null';
    if (source.split(bad).length !== 2) throw new Error('Unexpected MapLibre bundled UTF-8 writer');
    const out = new TextEncoder().encode(source.replace(bad, fixed));
    return repairGeoJsonOwnership(out);
  };
  if (inputHash === MAPLIBRE_BACKPORT.atlas10Sha256) return repairUtf8(bytes);
  const finish = async atlas9 => {
    if (await digest(atlas9) !== MAPLIBRE_BACKPORT.atlas9Sha256) throw new Error('Unexpected MapLibre output (atlas.9 intermediate)');
    const out = new TextEncoder().encode(deferHiddenWorkerLayers(new TextDecoder('utf-8', {fatal:true}).decode(atlas9)));
    return repairUtf8(out);
  };
  if (inputHash === MAPLIBRE_BACKPORT.atlas9Sha256) return finish(bytes);
  if ([MAPLIBRE_BACKPORT.atlas5Sha256, MAPLIBRE_BACKPORT.atlas6Sha256, MAPLIBRE_BACKPORT.atlas7Sha256].includes(inputHash)) {
    const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    const atlas7=inputHash===MAPLIBRE_BACKPORT.atlas7Sha256?source:
      repairSymbolFadeRelease(inputHash===MAPLIBRE_BACKPORT.atlas5Sha256?upgradeAtlas5Demand(source):source);
    return finish(new TextEncoder().encode(repairGlobeAngle(atlas7)));
  }
  if (![MAPLIBRE_BACKPORT.upstreamSha256, MAPLIBRE_BACKPORT.previousSha256, MAPLIBRE_BACKPORT.atlas4Sha256].includes(inputHash)) throw new Error('Unexpected MapLibre input');
  const original = 'static removeAttributes(e){for(const{name:t,value:i}of e.attributes)d.isPossiblyDangerous(t,i)&&e.removeAttribute(t);}';
  const replacement = original.replace('of e.attributes', 'of Array.from(e.attributes)');
  const source = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  const upstream = inputHash === MAPLIBRE_BACKPORT.upstreamSha256;
  if (source.split(upstream ? original : replacement).length !== 2) throw new Error('Unexpected MapLibre sanitizer');
  const workerOriginal = '_parseWorkerTile(t,i,s){return e._(this,void 0,void 0,(function*(){let r=yield t.parse(t.vectorTile,this.layerIndex,this.availableImages,this.actor,i.subdivisionGranularity);if(s){const{rawData:t}=s;r=e.e({rawTileData:t.slice(0),encoding:"mvt"},r);}return r}))}';
  const workerFixed = '_parseWorkerTile(t,i,s){return e._(this,void 0,void 0,(function*(){this._atlasPendingRaw||(this._atlasPendingRaw=new WeakMap);s&&this._atlasPendingRaw.set(t,s);const n=this._atlasPendingRaw.get(t);let r=yield t.parse(t.vectorTile,this.layerIndex,this.availableImages,this.actor,i.subdivisionGranularity);if(n){const{rawData:i}=n;r=e.e({rawTileData:i.slice(0),encoding:"mvt"},r);this._atlasPendingRaw.delete(t);}return r}))}';
  // The previous distribution already carries the worker repair; the
  // upstream distribution does not. Either input is accepted, and the
  // result carries the repair exactly once.
  const workerPresent = upstream ? workerOriginal : workerFixed;
  if (source.split(workerPresent).length !== 2) throw new Error('Unexpected MapLibre GeoJSON worker');
  // These bounded changes invalidate the upstream source map's columns. Do not
  // advertise that unchanged map for the locally modified distribution.
  let patchedSource = source.replace(upstream ? original : replacement, replacement).replace(workerPresent, workerFixed);
  if (upstream) {
    for (const [editOriginal] of MAPLIBRE_MONGOLIAN_EDITS)
      if (source.split(editOriginal).length !== 2) throw new Error('Unexpected MapLibre Mongolian shaping');
    for (const [editOriginal, editReplacement] of MAPLIBRE_MONGOLIAN_EDITS) patchedSource = patchedSource.replace(editOriginal, editReplacement);
  } else if (inputHash !== MAPLIBRE_BACKPORT.atlas4Sha256) {
    // The previous distribution already carries the Mongolian span and
    // hooks; upgrade it in place — swap the whole span for the current
    // source and pass the shaping's line height to the verticalize
    // hook. The result is byte-identical to patching upstream, which
    // the output pin below verifies.
    const startMarker = '/*atlas-mongolian-start*/', endMarker = '/*atlas-mongolian-end*/';
    const start = patchedSource.indexOf(startMarker), end = patchedSource.indexOf(endMarker);
    if (start < 0 || end < start || patchedSource.indexOf(startMarker, start + 1) >= 0 || patchedSource.indexOf(endMarker, end + 1) >= 0)
      throw new Error('Unexpected MapLibre Mongolian shaping');
    patchedSource = patchedSource.slice(0, start) + MAPLIBRE_MONGOLIAN_SOURCE + patchedSource.slice(end + endMarker.length);
    if (patchedSource.split('atlasMongolianVerticalize(_,p,o)').length !== 2) throw new Error('Unexpected MapLibre Mongolian shaping');
    patchedSource = patchedSource.replace('atlasMongolianVerticalize(_,p,o)', 'atlasMongolianVerticalize(_,p,o,a)');
  }
  for (const [before, after] of MAPLIBRE_DEMAND_EDITS) {
    if (patchedSource.split(before).length !== 2) throw new Error('Unexpected MapLibre tile demand code');
    patchedSource = patchedSource.replace(before, () => after);
  }
  return finish(new TextEncoder().encode(repairGlobeAngle(repairSymbolFadeRelease(patchedSource.replace('//# sourceMappingURL=maplibre-gl.js.map\n', '')))));
}
