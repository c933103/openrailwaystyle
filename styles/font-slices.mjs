// One loader per font collection. Share the index and each font load across
// tiles, while each tile has its own deadline for drawing without a glyph.
export function createFontSlices({root, fetcher = fetch, FontFace = globalThis.FontFace,
  fonts = globalThis.document?.fonts, wait = 8000, retryDelay = 60000,
  indexTimeout = 30000, now = Date.now, onLoad, notifyDelay = 1000} = {},
  {keyFor, readIndex, createFace}) {
  const pending = new Map(), failures = new Map(), loaded = new Set();
  const missed = new Set(), late = new Set();
  const indexKey = Symbol('font index');
  let index, listed, notifyTimer, retryTimer, retryAt = Infinity;
  const needed = key => !loaded.has(key) && (!listed || listed.has(key));

  // A single wake-up covers a burst of failed slices. Each slice retains
  // its own backoff, including when another slice becomes eligible first.
  function schedule(at) {
    if (at >= retryAt) return;
    clearTimeout(retryTimer);
    retryAt = at;
    retryTimer = setTimeout(async () => {
      retryAt = Infinity;
      if (!missed.size) return;
      const have = await available();
      if (have) for (const key of missed) if (have.has(key)) load(key);
    }, Math.max(0, at - now()) + 50);
    retryTimer.unref?.();
  }
  function failed(key) {
    const last = failures.get(key);
    const delay = last ? Math.min(last.delay * 2, retryDelay * 16) : retryDelay;
    const until = now() + delay;
    failures.set(key, {delay, until});
    schedule(until);
  }
  function cooling(key) {
    const failure = failures.get(key);
    if (!failure || now() >= failure.until) return false;
    schedule(failure.until);
    return true;
  }
  function available() {
    if (index) return index;
    if (cooling(indexKey)) return Promise.resolve(null);
    const controller = new AbortController();
    const request = Promise.resolve().then(async () => {
      const response = await fetcher(new URL('index.json', root).href, {signal:controller.signal});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    });
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('Font index timed out'));
      }, indexTimeout);
    });
    index = Promise.race([request, deadline]).finally(() => clearTimeout(timer))
      .then(data => {
        listed = readIndex(data);
        failures.delete(indexKey);
        for (const key of missed) if (!listed.has(key)) missed.delete(key);
        return listed;
      })
      .catch(() => { index = undefined; failed(indexKey); return null; });
    return index;
  }
  function notify(key) {
    late.add(key);
    notifyTimer ??= setTimeout(() => {
      notifyTimer = undefined;
      const keys = new Set(late);
      late.clear();
      onLoad?.(keys);
    }, notifyDelay);
  }
  function load(key) {
    if (pending.has(key)) return pending.get(key);
    if (loaded.has(key) || cooling(key)) return;
    let face;
    // Construction and registration can also fail synchronously. In that
    // case the tile should still draw using its existing font stack.
    const work = Promise.resolve().then(() => {
      face = createFace(FontFace, root, key);
      fonts.add(face);
      return face.load();
    }).then(() => {
      pending.delete(key);
      loaded.add(key);
      failures.delete(key);
      if (missed.delete(key)) notify(key);
    }, () => {
      pending.delete(key);
      if (face) try { fonts.delete(face); } catch { /* The face may never have been registered. */ }
      failed(key);
    });
    pending.set(key, work);
    return work;
  }
  async function ensure(requests) {
    if (!requests?.size || !FontFace || !fonts) return;
    const keys = [];
    for (const request of requests) {
      const key = keyFor(request);
      if (needed(key)) keys.push(key);
    }
    if (!keys.length) return;
    const work = available().then(have => have && Promise.all(keys.filter(key => have.has(key)).map(load)));
    let timer;
    await Promise.race([work, new Promise(resolve => { timer = setTimeout(resolve, wait); })]);
    clearTimeout(timer);
    for (const key of keys) if (needed(key)) missed.add(key);
  }
  return {ensure, isLoaded: request => loaded.has(keyFor(request))};
}
