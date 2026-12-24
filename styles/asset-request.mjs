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

// Keep active reads shareable until they settle, even if another view fills
// the cache. Only completed values count against the limit. Callers give
// shared loads their own deadline, independent of individual consumers.
export function createAssetCache(limit) {
  const pending = new Map(), completed = new Map();
  return (key, load) => {
    if (completed.has(key)) {
      const hit = completed.get(key);
      completed.delete(key);
      completed.set(key, hit);
      return hit;
    }
    if (pending.has(key)) return pending.get(key);
    const read = load();
    pending.set(key, read);
    read.then(() => {
      pending.delete(key);
      if (limit > 0) {
        completed.set(key, read);
        if (completed.size > limit) completed.delete(completed.keys().next().value);
      }
    }, () => pending.delete(key));
    return read;
  };
}
