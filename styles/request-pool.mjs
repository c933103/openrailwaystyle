import {retryAfterMs} from './retry-after.mjs';
import {ByteCache} from './byte-cache.mjs';

// One queue for the provider adapters: visible geometry takes precedence over
// derived track counts. Timeouts start when a request is sent, not while it is
// waiting for a slot. Successful bytes remain bounded; failures never become
// empty successful tiles. A shared request survives cancellation of one reader.
export function createRequestPool({fetcher = fetch, concurrency = 6, perOrigin = 4,
  timeout = 12000, retries = [1000], cache = new ByteCache(), now = Date.now, defer, onChange = () => {}} = {}) {
  if (![concurrency, perOrigin].every(n => Number.isInteger(n) && n > 0)) throw new RangeError('Invalid request concurrency');
  const entries = new Map(), origins = new Map(), blocked = new Map();
  const stats = {started: 0, coalesced: 0, cacheHits: 0, cancelled: 0, retried: 0, peak: 0};
  let running = 0, wakeTimer, wakeAt = Infinity, disposed = false;
  const abortError = () => new DOMException('Aborted', 'AbortError');
  const keyFor = (url, json) => `${json ? 'json' : 'bytes'}:${url}`;
  const detach = entry => { if (entries.get(entry.key) === entry) entries.delete(entry.key); };
  const finish = (entry, error, value) => {
    detach(entry);
    for (const reader of entry.readers) {
      reader.signal?.removeEventListener('abort', reader.abort);
      if (error) reader.reject(error); else reader.resolve(value);
    }
    entry.readers.clear();
  };
  const full = origin => (origins.get(origin) || 0) >= perOrigin;
  const readyAt = entry => Math.max(entry.ready, blocked.get(entry.origin) || 0);
  function wake(at) {
    if (at === wakeAt) return;
    clearTimeout(wakeTimer);
    wakeAt = at;
    if (at < Infinity) wakeTimer = setTimeout(() => {
      wakeAt = Infinity;
      drain();
    }, Math.max(1, Math.min(2 ** 31 - 1, at - now())));
  }
  function drain() {
    if (disposed) return;
    const time = now();
    // Usually only one slot just opened. Pick its best eligible reader in
    // place. Map insertion order breaks ties, including after a retry.
    while (running < concurrency) {
      let best, bestRank = Infinity, next = Infinity;
      for (const entry of entries.values()) {
        if (entry.running || full(entry.origin)) continue;
        const ready = readyAt(entry);
        if (ready > time) { next = Math.min(next, ready); continue; }
        // A slot can open well after the original request, e.g. after
        // changing direction during a pan. Test the surviving readers'
        // actual priority before ageing or starting a transport. A visible
        // join invokes drain immediately; the timer only rechecks eligibility.
        if (defer) {
          try {
            if (defer(entry.priority)) { next = Math.min(next, time + 120); continue; }
          } catch (error) { finish(entry, error); continue; }
        }
        // Age derived work so continuing foreground traffic cannot starve it.
        const rank = entry.priority - Math.floor((time - entry.created) / 5000);
        if (!best || rank < bestRank) { best = entry; bestRank = rank; }
      }
      if (!best) { wake(next); break; }
      best.running = true; running++;
      origins.set(best.origin, (origins.get(best.origin) || 0) + 1);
      stats.peak = Math.max(stats.peak, running);
      void send(best);
    }
    if (running === concurrency) wake(Infinity); // Completion will drain again.
    onChange();
  }
  async function send(entry) {
    const controller = new AbortController(); entry.controller = controller;
    let timer, removeAbort;
    const aborted = new Promise((_, reject) => {
      const abort = () => reject(controller.signal.reason || abortError());
      controller.signal.addEventListener('abort', abort, {once: true});
      removeAbort = () => controller.signal.removeEventListener('abort', abort);
    });
    timer = setTimeout(() => controller.abort(new DOMException('Map request timed out', 'TimeoutError')), timeout);
    stats.started++;
    try {
      const request = (async () => {
        const response = await fetcher(entry.url, {signal: controller.signal});
        if (!response.ok) {
          const error = new Error(`Map names returned ${response.status}`);
          error.status = response.status; error.url = entry.url;
          const raw = response.headers?.get?.('retry-after');
          if (raw) {
            const seconds = /^\d+(\.\d+)?$/.test(raw.trim()) ? Number(raw) * 1000 : retryAfterMs(raw, now());
            if (Number.isFinite(seconds)) error.retryAfter = Math.max(0, seconds);
          }
          // Cleanup must not replace the HTTP policy or wait until the
          // transport timeout discards its status and provider cooldown.
          try { response.body?.cancel?.().catch(() => {}); } catch {}
          throw error;
        }
        return entry.json ? response.json() : response.arrayBuffer();
      })();
      const value = await Promise.race([request, aborted]);
      if (!entry.readers.size || controller.signal.aborted || disposed) return;
      if (entry.validate && !entry.validate(value, entry.url)) {
        const error = new Error('Provider returned an invalid vector tile');
        error.name = 'ProviderDataError'; error.url = entry.url;
        throw error;
      }
      cache.set(entry.key, value);
      finish(entry, null, value);
    } catch (error) {
      if (!entry.readers.size || disposed) return;
      const retryable = error.status ? error.status === 408 || error.status === 429 || error.status >= 500
        : error.name !== 'AbortError' && error.name !== 'SyntaxError';
      // A server cooldown applies to other queued requests too, including
      // when this request has exhausted its retry allowance. Never truncate
      // Retry-After and send work before the server's stated deadline.
      if (error.status === 429 || error.status === 503 || (retryable && error.retryAfter > 0)) {
        const cooldown = Math.max(retries[entry.attempt] ?? 1000, error.retryAfter || 0);
        blocked.set(entry.origin, Math.max(blocked.get(entry.origin) || 0, now() + cooldown));
      }
      if (retryable && entry.attempt < retries.length) {
        const delay = Math.max(retries[entry.attempt++], error.retryAfter || 0);
        stats.retried++; entry.ready = now() + delay;
      } else finish(entry, error);
    } finally {
      clearTimeout(timer); removeAbort();
      running--;
      const remaining = origins.get(entry.origin) - 1;
      if (remaining) origins.set(entry.origin, remaining); else origins.delete(entry.origin);
      entry.running = false; entry.controller = null;
      drain();
    }
  }
  function get(url, signal, {json = false, priority = 0, validate} = {}) {
    if (disposed || signal?.aborted) return Promise.reject(signal?.reason || abortError());
    url = String(url);
    const key = keyFor(url, json);
    if (cache.has(key)) { stats.cacheHits++; return Promise.resolve(cache.get(key)); }
    let entry = entries.get(key);
    if (!entry) {
      entry = {key, url, json, validate, origin: new URL(url).origin, priority, created: now(), ready: 0,
        attempt: 0, running: false, readers: new Set(), controller: null};
      entries.set(key, entry);
    } else {
      stats.coalesced++; entry.priority = Math.min(priority, entry.priority);
      // A stricter reader must not join a request that would cache unchecked
      // bytes. Provider URLs use one validation contract for every reader.
      if (validate && !entry.validate) entry.validate = validate;
    }
    const result = new Promise((resolve, reject) => {
      const reader = {resolve, reject, signal, priority};
      reader.abort = () => {
        if (!entry.readers.delete(reader)) return;
        signal?.removeEventListener('abort', reader.abort);
        reject(signal?.reason || abortError());
        if (!entry.readers.size) {
          stats.cancelled++; detach(entry); entry.controller?.abort(abortError());
          // Removing a queued reader opens no slot. An aborted transport
          // releases its slot in send's finally, just like a completed one.
          if (!entries.size) wake(Infinity);
          onChange();
        }
        else if (reader.priority === entry.priority) {
          // Readers sharing bytes can have different purposes. An obsolete
          // visible reader must not keep the surviving derived request at
          // foreground priority, but the shared read itself remains valid.
          let livePriority = Infinity;
          for (const survivor of entry.readers) livePriority = Math.min(livePriority, survivor.priority);
          entry.priority = livePriority;
        }
      };
      entry.readers.add(reader);
      signal?.addEventListener('abort', reader.abort, {once: true});
      if (signal?.aborted) reader.abort();
    });
    // Panning can enqueue or join hundreds of reads while the same origin
    // is full. Only a free slot or an earlier deadline needs scheduling.
    if (entry.running || running >= concurrency || full(entry.origin)) onChange();
    else if (readyAt(entry) > now()) { wake(Math.min(wakeAt, readyAt(entry))); onChange(); }
    else drain();
    return result;
  }
  // Pin an already running transport while an equivalent visible reader
  // enters asynchronously. Announcing work must never start a fetch.
  function isActive(url) {
    const entry = entries.get(keyFor(url, false));
    return Boolean(entry?.running && entry.controller && !entry.controller.signal.aborted);
  }
  function retainActive(url) {
    if (!isActive(url)) return;
    const control = new AbortController();
    void get(url, control.signal).catch(() => {});
    return () => control.abort();
  }
  function dispose() {
    disposed = true; clearTimeout(wakeTimer);
    for (const entry of [...entries.values()]) { entry.controller?.abort(abortError()); finish(entry, abortError()); }
  }
  // A recovered local lookup can change an already visible tile. Only
  // consult bytes still held by the bounded cache. This never starts a read.
  const cachedBytes = url => disposed ? undefined : cache.get(keyFor(url, false));
  return {get, cachedBytes, isActive, retainActive, dispose, originPaused: address => !disposed && (blocked.get(new URL(address).origin) || 0) > now(), stats: () => ({...stats, active: running, queued: [...entries.values()].filter(e => !e.running).length})};
}
