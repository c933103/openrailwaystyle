import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext, runInContext} from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../styles/sw.js', import.meta.url), 'utf8');
const oldHTML = '<script type="module" src="app.mjs?v=old"></script>';

function harness(scope, { status = 503, installed = true } = {}) {
  const listeners = new Map();
  const cache = new Map(installed ? [[scope, new Response(oldHTML, {
    headers: {'Content-Type': 'text/html'},
  })], [scope + 'app.mjs?v=old', new Response('/* saved old module */')]] : []);
  const keys = [...cache.keys()];
  const requests = [];
  const writes = [];
  runInContext(source, createContext({
    URL, Response, AbortController, setTimeout, clearTimeout,
    location: new URL(scope),
    self: {registration: {scope}, addEventListener: (name, fn) => listeners.set(name, fn)},
    caches: {open: async () => ({
      match: async k => cache.get(String(k))?.clone(),
      put: async (...args) => { writes.push(args[0]); cache.set(...args); },
    })},
    fetch: async request => {
      requests.push(request.url);
      if (status === null) throw new TypeError('injected transport error');
      return new Response('origin response', {status});
    },
  }));
  return {requests, writes, keys, cache,
    send(path, mode = 'navigate', method = 'GET') {
      let answer;
      listeners.get('fetch')({request: {url: new URL(path, scope).href, mode, method},
        respondWith(handle) { answer = handle; }});
      return answer;
    },
  };
}

for (const scope of ['https://atlas.invalid/', 'https://atlas.invalid/atlas/']) {
  for (const status of [500, 502, 503, 504]) {
    for (const path of ['./', 'index.html']) {
      test(`installed ${path} at ${scope}: HTTP ${status} serves last good shell and preserves pinned code`, async () => {
        const h = harness(scope, {status});
        const r = await h.send(path);
        assert.equal(r.status, 200);
        assert.equal(await r.text(), oldHTML);
        assert.deepEqual(h.requests, [new URL(path, scope).href]);
        assert.equal(await (await h.send('app.mjs?v=old', 'same-origin')).text(), '/* saved old module */');
        assert.equal(h.requests.length, 1);
        assert.deepEqual(h.writes, []);
        assert.deepEqual([...h.cache.keys()], h.keys);
      });
    }
  }
  test(`cold HTTP 503 is not fabricated as success at ${scope}`, async () => {
    const h = harness(scope, {installed: false});
    assert.equal((await h.send('./')).status, 503);
    assert.deepEqual(h.writes, []);
  });
  for (const status of [401, 403, 404, 410, 429]) {
    test(`preserve origin policy decisions: HTTP ${status} at ${scope}`, async () => {
      const h = harness(scope, {status});
      assert.equal((await h.send('./')).status, status);
      assert.deepEqual(h.writes, []);
    });
  }
  test(`transport fallback remains unchanged at ${scope}`, async () => {
    const h = harness(scope, {status: null});
    assert.equal(await (await h.send('./')).text(), oldHTML);
    assert.equal(h.requests.length, 1);
  });
  test(`unrelated data and non-navigation requests retain existing behavior at ${scope}`, async () => {
    const h = harness(scope);
    assert.equal(h.send('data/z/0.pbf', 'same-origin'), undefined);
    assert.equal(h.send('other.html'), undefined);
    assert.equal(h.send('./', 'navigate', 'POST'), undefined);
    assert.equal((await h.send('some-data.mjs', 'same-origin')).status, 503);
    assert.deepEqual(h.writes, []);
  });
}
