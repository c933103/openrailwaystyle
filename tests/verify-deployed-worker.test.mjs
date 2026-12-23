import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {verifyDeployedWorker} from '../scripts/verify-deployed-worker.mjs';
const expectedBytes = Buffer.from('self.newWorker = 1;');
const js = (bytes = expectedBytes, status = 200) => new Response(bytes, {status, headers: {'content-type': 'text/javascript; charset=utf-8'}});
function options(fetcher) {
  return {baseUrl: 'https://atlas.example/maps', expectedBytes, maxAttempts: 1, wait: async () => {}, fetcher};
}
test('exact match, scope and fetch directives', async () => {
  const result = await verifyDeployedWorker(options((url, args) => {
    assert.equal(url.href, 'https://atlas.example/maps/sw.js');
    assert.equal(args.redirect, 'error');
    assert.equal(args.headers['Cache-Control'], 'no-cache');
    assert.equal(args.headers['Service-Worker'], 'script');
    return js();
  }));
  assert.equal(result.bytes, expectedBytes.length);
});
test('internally valid old public script does not verify until fresh bytes arrive', async () => {
  let n = 0;
  const old = Buffer.from('self.oldWorker = 1;');
  const result = await verifyDeployedWorker({...options(() => (++n === 1 ? js(old) : js())), maxAttempts: 2});
  assert.equal(result.attempts, 2);
  await assert.rejects(verifyDeployedWorker(options(() => js(old))), /hash mismatch/);
});
test('HTML fallback, partial, oversized and empty artifacts fail', async () => {
  await assert.rejects(verifyDeployedWorker(options(() => new Response(expectedBytes, {headers: {'content-type':'text/html'}}))), /non-qualifying/);
  await assert.rejects(verifyDeployedWorker(options(() => js(expectedBytes, 206))), /non-qualifying/);
  await assert.rejects(verifyDeployedWorker(options(() => js(Buffer.concat([expectedBytes, Buffer.from('garbage')])))), /exceeds expected/);
  await assert.rejects(verifyDeployedWorker({...options(() => js()), expectedBytes: Buffer.alloc(0)}), /Empty staged worker/);
});
test('actual HTTP redirect is rejected even if its target has correct bytes', async () => {
  const server = createServer((request,response) => {
    if (request.url === '/sw.js') return response.writeHead(302, {location: '/moved.js'}).end();
    response.writeHead(200, {'content-type':'text/javascript'}).end(expectedBytes);
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  try {
    await assert.rejects(verifyDeployedWorker({...options(fetch), baseUrl: 'http://127.0.0.1:'+server.address().port}), /does not match staged/);
  } finally {await new Promise(resolve => server.close(resolve));}
});

test('real HTTP service-worker request under a subpath waits for the staged bytes', async () => {
  let requests = 0;
  const seen = [];
  const server = createServer((request, response) => {
    seen.push([request.url, request.headers['service-worker'], request.headers['cache-control']]);
    response.writeHead(200, {'content-type': 'text/javascript'});
    response.end(++requests === 1 ? 'self.oldWorker = 1;' : expectedBytes);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const baseUrl = 'http://127.0.0.1:' + server.address().port + '/maps/';
    const result = await verifyDeployedWorker({...options(fetch), baseUrl, maxAttempts: 2});
    assert.equal(result.attempts, 2);
    assert.deepEqual(seen, Array.from({length: 2}, () => ['/maps/sw.js', 'script', 'no-cache']));
    assert.match(result.sha256, /^[0-9a-f]{64}$/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
