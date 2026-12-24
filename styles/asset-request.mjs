// Include the body in the deadline and release the timer on fast reads.
// Some WebViews have AbortController but no AbortSignal.timeout. Settle
// the caller even when a reader ignores cancellation.
export async function withAssetDeadline(timeout, read, message = 'Map asset timed out') {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException(message, 'TimeoutError');
      reject(error);
      controller.abort(error);
    }, timeout);
  });
  try {
    return await Promise.race([read(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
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
