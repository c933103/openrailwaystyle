// Include the body in the deadline and release the timer on fast reads.
// Some WebViews have AbortController but no AbortSignal.timeout. Settle
// the caller even when a reader ignores cancellation.
export async function withAssetDeadline(timeout, read, message = 'Map asset timed out', parent) {
  parent?.throwIfAborted();
  const controller = new AbortController();
  let timer, cancel;
  const deadline = new Promise((_, reject) => {
    const stop = error => {
      reject(error);
      controller.abort(error);
    };
    timer = setTimeout(() => stop(new DOMException(message, 'TimeoutError')), timeout);
    if (parent) {
      cancel = () => stop(parent.reason);
      parent.addEventListener('abort', cancel, {once:true});
    }
  });
  try {
    // Observe the deadline even if read aborts its parent and throws synchronously.
    const work = parent ? new Promise(resolve => resolve(read(controller.signal))) : read(controller.signal);
    return await Promise.race([deadline, work]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
  }
}

// Enforce the limit on bytes actually read, including compressed or
// chunked responses with no useful Content-Length.
export async function readAssetBytes(stream, limit, exact) {
  if (!stream) throw new Error('Missing asset body');
  const reader = stream.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error('Asset exceeds byte limit');
      chunks.push(value);
    }
    if (exact !== undefined && size !== exact) throw new Error('Incomplete asset response');
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
}

// Cancel one tile's wait without aborting an index or ancestor shared by
// other tiles. Always observe the original promise, even on a late failure.
export function waitForSignal(work, signal) {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason || new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, {once:true});
    Promise.resolve(work).then(value => {
      signal.removeEventListener('abort', abort);
      resolve(value);
    }, error => {
      signal.removeEventListener('abort', abort);
      reject(error);
    });
  });
}

// A byte budget may be shared by independent asset caches. It holds only
// completed values; large individual values remain usable by their readers
// but cannot evict everything else or grow the retained payload budget.
export function createAssetBudget(maxBytes, maxEntries = Infinity) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || !(maxEntries===Infinity || Number.isSafeInteger(maxEntries)&&maxEntries>0)) throw new RangeError('Invalid asset cache byte budget');
  const entries = new Map(); let bytes = 0;
  function remove(entry) {
    if (!entries.has(entry)) return;
    bytes -= entries.get(entry); entries.delete(entry);
  }
  return {
    get retainedBytes() { return bytes; },
    get retainedEntries() { return entries.size; },
    remove,
    touch(entry) {
      if (!entries.has(entry)) return;
      const weight = entries.get(entry); entries.delete(entry); entries.set(entry,weight);
    },
    admit(entry, weight) {
      if (!Number.isSafeInteger(weight) || weight < 0 || weight > maxBytes) return false;
      remove(entry);
      while ((bytes + weight > maxBytes || entries.size >= maxEntries) && entries.size) {
        const victim = entries.keys().next().value; remove(victim); victim.evict();
      }
      entries.set(entry,weight); bytes += weight; return true;
    }
  };
}

// Keep active reads shareable until they settle, even if another view fills
// the cache. Only completed values count against the limit. Callers give
// shared loads their own deadline, independent of individual consumers.
export function createAssetCache(limit, {budget, weight = () => 0} = {}) {
  const pending = new Map(), completed = new Map();
  return (key, load) => {
    if (completed.has(key)) {
      const hit = completed.get(key);
      completed.delete(key); completed.set(key, hit);
      budget?.touch(hit); return hit.read;
    }
    if (pending.has(key)) return pending.get(key);
    const read = load();
    pending.set(key, read);
    read.then(value => {
      pending.delete(key);
      if (limit > 0) {
        const entry = {read, evict: () => {
          if (completed.get(key) === entry) completed.delete(key);
          budget?.remove(entry);
        }};
        if (budget && !budget.admit(entry, weight(value))) return;
        completed.set(key, entry);
        if (completed.size > limit) completed.get(completed.keys().next().value).evict();
      }
    }, () => pending.delete(key));
    return read;
  };
}


// A bound page knows its own shell bytes, including when no service worker
// controls the first navigation. This protects same-origin shell resources
// only, not user-selected data/provider URLs or publisher authenticity.
let shellManifest;
export function shellAssetIntegrity(input, doc=globalThis.document) {
  if(!doc)return undefined;
  const tag=doc.getElementById('atlas-shell-manifest');
  if(!tag)return undefined;
  if(!shellManifest||shellManifest.tag!==tag){
    const parsed=JSON.parse(tag.textContent);
    shellManifest={tag,parsed};
  }
  const base=new URL('./',doc.baseURI),url=new URL(input,doc.baseURI);
  if(url.origin!==base.origin||!url.pathname.startsWith(base.pathname))return undefined;
  const path=url.pathname.slice(base.pathname.length);
  const digest=shellManifest.parsed.files[path];
  if(digest===undefined)return undefined;
  if(!/^[a-f0-9]{64}$/.test(digest))throw new Error('Invalid map shell digest');
  const version=url.searchParams.get('v');
  if(version&&version!==shellManifest.parsed.version)throw new Error('Map shell version mismatch');
  return 'sha256-'+btoa(digest.match(/../g).map(x=>String.fromCharCode(parseInt(x,16))).join(''));
}
const verifiedModules=new Map();
// An HTML module script uses native SRI even on engines without import-map
// integrity support. A later import of its exact URL reuses the module map.
export async function preverifyShellModule(input, doc=globalThis.document) {
  const integrity=shellAssetIntegrity(input,doc);
  if(!integrity)return;
  const url=new URL(input,doc.baseURI).href;
  let ready=verifiedModules.get(url);
  if(!ready){
    ready=new Promise((resolve,reject)=>{
      const script=doc.createElement('script');
      script.type='module';script.integrity=integrity;
      script.onload=()=>{script.remove();resolve();};
      script.onerror=()=>{
        script.remove();
        const error=new Error('Map shell module did not match its generation. Reload to retry.');
        error.failedShellModule=url;
        reject(error);
      };
      script.src=url;doc.head.append(script);
    });
    verifiedModules.set(url,ready);
    ready.catch(()=>verifiedModules.delete(url));
  }
  return ready;
}
