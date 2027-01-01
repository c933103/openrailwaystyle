// Test only. When supplying synthetic map data, bind exactly the bytes the
// fixture will serve, before the parser starts the early style request.
// Not an installable shell: no worker, generation or script changes.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {isLoopbackHttp} from './browser-policy.mjs';

export function styleFixture(base, html, style) {
  assert.ok(isLoopbackHttp(base), 'Synthetic styles require a loopback origin');
  const body = JSON.stringify(style);
  const manifestTag = /(<script type="application\/json" id="atlas-shell-manifest">)([^<]+)(<\/script>)/g;
  const tags = [...html.matchAll(manifestTag)];
  if (!tags.length) {
    assert.doesNotMatch(html, /atlas-shell-manifest["']>|data-style-integrity=|--g[a-f0-9]{64}/, 'Missing fixture manifest');
    return {html, body};
  }
  assert.equal(tags.length, 1);
  const manifest = JSON.parse(tags[0][2]);
  const original = manifest.files['world.style.json'];
  assert.match(original ?? '', /^[a-f0-9]{64}$/);
  const digest = createHash('sha256').update(body).digest();
  const pin = bytes => 'data-style-integrity="sha256-' + bytes.toString('base64') + '"';
  const oldPin = pin(Buffer.from(original, 'hex'));
  assert.equal(html.split(oldPin).length, 2, 'Missing or mismatched early style integrity');
  manifest.files['world.style.json'] = digest.toString('hex');
  const page = html.replace(manifestTag, (_,start,json,end) => start + JSON.stringify(manifest) + end)
    .replace(oldPin, pin(digest));
  return {html: page, body};
}

// Bind both routes at the same scope. Never replace a deployed page or
// infer expected bytes from a browser response.
export async function installStyleFixture(target, base, style) {
  assert.ok(isLoopbackHttp(base), 'Synthetic styles require a loopback origin');
  const home = new URL(base);
  const file = new URL('world.style.json', home);
  const original = await readFile(new URL('../../styles/index.html', import.meta.url), 'utf8');
  const {html, body} = styleFixture(base, original, style);
  if (html !== original) {
    await target.route(u => u.origin === home.origin && u.pathname === home.pathname,
      route => route.fulfill({contentType:'text/html; charset=utf-8',body:html}));
  }
  await target.route(u => u.origin === file.origin && u.pathname === file.pathname,
    route => route.fulfill({contentType:'application/json',body}));
}
