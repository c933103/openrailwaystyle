import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {boundedBody, DEPLOYED_REFERENCE_LIMITS} from './verify-deployed-reference.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function verifyDeployedWorker({
  baseUrl, expectedBytes, fetcher = fetch, wait = sleep,
  maxAttempts = DEPLOYED_REFERENCE_LIMITS.attempts,
  requestTimeoutMs = DEPLOYED_REFERENCE_LIMITS.requestTimeoutMs,
  retryDelayMs = DEPLOYED_REFERENCE_LIMITS.retryDelayMs,
} = {}) {
  for (const [value, max] of [[maxAttempts, 12], [requestTimeoutMs, 20000], [retryDelayMs, 5000]]) {
    if (!Number.isInteger(value) || value < 1 || value > max) throw new Error('Invalid deployment request bound');
  }
  const expected = Buffer.from(expectedBytes);
  if (!expected.length) throw new Error('Empty staged worker');
  const base = new URL(baseUrl);
  if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error('Invalid deployment URL');
  }
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  const url = new URL('sw.js', base);
  let error;
  const expectedSha = hash(expected);
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const signal = AbortSignal.timeout(requestTimeoutMs);
    try {
      const response = await fetcher(url, {redirect: 'error', headers: {'Cache-Control': 'no-cache', 'Service-Worker': 'script'}, signal});
      signal.throwIfAborted();
      const type = (response.headers.get('content-type') ?? '').split(';', 1)[0].trim();
      if (response.status !== 200 || !/^(?:text|application)\/(?:x-)?(?:java|ecma)script$/i.test(type)) {
        try { response.body?.cancel().catch(() => {}); } catch {}
        throw new Error(`Worker served HTTP ${response.status} with non-qualifying response`);
      }
      const got = await boundedBody(response, expected.length, signal);
      if (!got.equals(expected)) throw new Error(`Worker hash mismatch: ${hash(got)} != ${expectedSha}`);
      return {bytes: expected.length, sha256: expectedSha, attempts: attempt};
    } catch (e) {
      error = e;
      if (attempt < maxAttempts) await wait(retryDelayMs);
    }
  }
  throw new Error(`Public worker does not match staged artifact: ${error.message}`, {cause: error});
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [baseUrl, expectedWorker] = process.argv.slice(2);
  if (!baseUrl || !expectedWorker) throw new Error('Usage: verify-deployed-worker.mjs site-url staged-site/sw.js');
  console.log(JSON.stringify(await verifyDeployedWorker({baseUrl, expectedBytes: await readFile(expectedWorker)})));
}
