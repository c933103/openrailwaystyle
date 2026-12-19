// Node-only model of response URL handling; not a browser or production cutover test.
// Run: node --test module-url-resolution.test.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';

const route = (base) => ({
  version: new URL(base).searchParams.get('v'),
  staticImport: new URL('./lazy.mjs', base).pathname,
  worker: new URL('./vendor/terrain-3d-worker.js', base).pathname,
  data: new URL('./data/mainline-reference/manifest.json', base).pathname,
  config: new URL('./imagery-config.json', base).pathname,
});
// Fetch "main fetch" fills an empty response URL list from the request.
// HTML "fetch a single module script" uses the response URL as the base.
const effective = (response, request) => response.url || request;
for (const prefix of ['', '/atlas-project']) {
  test('release identity and relative paths at ' + (prefix || '/'), async (t) => {
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', 'text/javascript');
      res.end('export const release = "old-release";');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const logical = origin + prefix + '/app.mjs?v=old-release';
    const physical = origin + prefix + '/_objects/by-content';
    const raw = await fetch(physical);
    assert.equal(raw.url, physical);
    const rawPaths = route(effective(raw, logical));
    assert.equal(rawPaths.version, null);
    assert.equal(rawPaths.staticImport, prefix + '/_objects/lazy.mjs');
    assert.equal(rawPaths.worker, prefix + '/_objects/vendor/terrain-3d-worker.js');
    assert.equal(rawPaths.data, prefix + '/_objects/data/mainline-reference/manifest.json');
    assert.equal(rawPaths.config, prefix + '/_objects/imagery-config.json');

    const rebound = new Response(raw.body, {status: raw.status, headers: raw.headers});
    assert.equal(rebound.url, '');
    assert.deepEqual(route(effective(rebound, logical)), {
      version: 'old-release',
      staticImport: prefix + '/lazy.mjs',
      worker: prefix + '/vendor/terrain-3d-worker.js',
      data: prefix + '/data/mainline-reference/manifest.json',
      config: prefix + '/imagery-config.json',
    });
    assert.equal(await rebound.text(), 'export const release = "old-release";');
  });
}
