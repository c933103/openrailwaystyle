import {retryAfterMs} from './retry-after.mjs';
import {providerRetryDelay} from './provider-retry.mjs';

// PMTiles 4.2.1's FetchSource range/ETag contract, with response-header pauses
// retained across archive replacement. Based on its BSD-3-Clause implementation;
// the distribution includes vendor/pmtiles-4.2.1-LICENSE.txt.
// Pass the same PMTiles namespace that reads this source: its EtagMismatch
// constructor is part of the archive's bounded repair protocol.
export function createBasemapSourceFactory({FetchSource, EtagMismatch}, {
  fetcher = (...args) => fetch(...args), now = () => performance.now(), wallNow = Date.now,
  delay = providerRetryDelay,
} = {}) {
  const pauses = new Map();
  async function request(url, options) {
    const origin = new URL(url).origin;
    while ((pauses.get(origin) || 0) > now()) {
      options.signal.throwIfAborted();
      await delay(Math.min(2147483647, pauses.get(origin) - now()), options.signal);
    }
    options.signal.throwIfAborted();
    const response = await fetcher(url, options);
    const duration = retryAfterMs(response.headers.get('retry-after'), wallNow());
    if (duration > 0) pauses.set(origin, Math.max(pauses.get(origin) || 0, now() + duration));
    return response;
  }
  const discard = response => { try { Promise.resolve(response.body?.cancel()).catch(() => {}); } catch {} };
  const rangeError = message => Object.assign(new Error(message), {name:'ProviderDataError'});
  const decimal = value => typeof value === 'string' && /^\d+$/.test(value) &&
    Number.isSafeInteger(Number(value)) ? Number(value) : NaN;
  // A successful HTTP response is not necessarily the requested byte span.
  // CORS can hide Content-Range, so preserve exact-length 206 reads without
  // it and bounded offset-zero header probes of small archives. A 200 with
  // nonzero offset can never represent a requested range.
  function responseSpan(response, offset, length) {
    const rawLength = response.headers.get('content-length');
    const declared = rawLength == null ? undefined : decimal(rawLength);
    if (declared !== undefined && (!Number.isFinite(declared) || declared <= 0 || declared > length))
      throw rangeError('Invalid PMTiles response Content-Length');
    if (response.status === 200) {
      if (offset !== 0 || declared === undefined)
        throw rangeError('PMTiles server did not return requested range');
      return declared;
    }
    if (response.status !== 206) throw rangeError('Invalid PMTiles successful response status');
    const contentRange = response.headers.get('content-range');
    if (contentRange == null) {
      if (offset !== 0 && declared !== undefined && declared !== length)
        throw rangeError('Incomplete PMTiles response byte range');
      return offset === 0 ? declared : length;
    }
    const match = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRange);
    const first = decimal(match?.[1]), last = decimal(match?.[2]);
    const total = match?.[3] === '*' ? undefined : decimal(match?.[3]);
    if (!match || first !== offset || !Number.isFinite(last) || last < first ||
        last >= offset + length || (total !== undefined && (!Number.isFinite(total) || last >= total)))
      throw rangeError('PMTiles response Content-Range does not match requested bytes');
    const actual = last - first + 1;
    if ((actual !== length && !(offset === 0 && total !== undefined && last + 1 === total)) ||
        (declared !== undefined && declared !== actual))
      throw rangeError('Incomplete PMTiles response byte range');
    return actual;
  }
  // A validating arrayBuffer() call still downloads and buffers an arbitrary
  // chunked response before finding its length is invalid. Stop admitting
  // bytes at the requested span (or the narrower validated response span).
  // Do not preallocate based on an archive-supplied length. Keep the abort
  // signal bound to the active reader, including while a read is waiting.
  async function readRangeBody(response, length, expected, signal) {
    const limit = expected ?? length;
    if (!response.body) throw rangeError('Missing PMTiles response body');
    const reader = response.body.getReader(), chunks = [];
    let received = 0;
    const cancel = reason => { try { Promise.resolve(reader.cancel(reason)).catch(() => {}); } catch {} };
    const abort = () => cancel(signal.reason);
    signal.addEventListener('abort', abort, {once:true});
    try {
      signal.throwIfAborted();
      while (true) {
        const {done,value} = await reader.read();
        signal.throwIfAborted();
        if (done) break;
        if (value.byteLength > limit - received)
          throw rangeError('PMTiles response body exceeds requested byte range');
        if (value.byteLength) {chunks.push(value); received += value.byteLength;}
      }
      if (!received || (expected !== undefined && received !== expected))
        throw rangeError('PMTiles response body length differs from requested byte range');
      if (chunks.length === 1) {
        const view = chunks[0];
        return view.byteOffset === 0 && view.byteLength === view.buffer.byteLength ? view.buffer : view.slice().buffer;
      }
      const data = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) {data.set(chunk, offset); offset += chunk.byteLength;}
      return data.buffer;
    } catch (error) {
      cancel(error); throw error;
    } finally {
      signal.removeEventListener('abort', abort); reader.releaseLock();
    }
  }
  return url => new class extends FetchSource {
    async getBytes(offset, length, passedSignal, etag) {
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length <= 0 ||
          !Number.isSafeInteger(offset + length)) throw rangeError('Invalid PMTiles request range');
      const controller = passedSignal ? null : new AbortController();
      const signal = passedSignal || controller.signal;
      const headers = new Headers(this.customHeaders);
      headers.set('range', `bytes=${offset}-${offset + length - 1}`);
      const cache = this.mustReload ? 'reload' : this.chromeWindowsNoCache ? 'no-store' : undefined;
      let response = await request(this.url, {signal, cache, headers}), requestedLength = length;
      if (offset === 0 && response.status === 416) {
        const contentRange = response.headers.get('content-range');
        discard(response);
        const size = decimal(/^bytes \*\/(\d+)$/i.exec(contentRange || '')?.[1]);
        if (!(size > 0 && size < length)) throw rangeError('Invalid PMTiles small-archive 416 response');
        requestedLength = size;
        const corrected = new Headers(headers);
        corrected.set('range', `bytes=0-${size-1}`);
        response = await request(this.url, {signal, cache:'reload', headers:corrected});
      }
      let newEtag = response.headers.get('etag');
      if (newEtag?.startsWith('W/')) newEtag = null;
      if (response.status === 416 || (etag && newEtag && newEtag !== etag)) {
        this.mustReload = true; discard(response);
        throw new EtagMismatch(`Server returned non-matching ETag ${etag} after one retry. Check browser extensions and servers for issues that may affect correct ETag headers.`);
      }
      if (response.status >= 300) {
        discard(response);
        const error = new Error(`Bad response code: ${response.status}`);
        error.status = response.status;
        throw error;
      }
      let expected;
      try { expected = responseSpan(response, offset, requestedLength); }
      catch (error) { discard(response); controller?.abort(); throw error; }
      const data = await readRangeBody(response, requestedLength, expected, signal);
      signal.throwIfAborted();
      return {data, etag:newEtag || undefined, cacheControl:response.headers.get('cache-control') || undefined, expires:response.headers.get('expires') || undefined};
    }
  }(url);
}

// The initial Map/Hybrid scene will need this archive. Start its existing
// header read while unrelated startup inputs are pending. The protocol gets
// the SAME archive once, so its shared cache owns the same promise and the
// normal error/backoff path still replaces a failed archive on retry.
export function warmInitialBasemapArchive(createArchive, {sourceURL, background}) {
  let initial;
  if ((background==='map'||background==='hybrid') && /^pmtiles:\/\/https?:\/\//.test(sourceURL||'')) {
    const key=sourceURL.slice('pmtiles://'.length), archive=createArchive(key);
    initial={key,archive};
    // Observes an early rejection without changing the shared cache result.
    if(typeof archive.getHeader==='function')archive.getHeader().catch(()=>{});
  }
  return key=>{
    if(initial?.key!==key)return createArchive(key);
    const {archive}=initial;
    initial=null;
    return archive;
  };
}
