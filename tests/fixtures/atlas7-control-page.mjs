// The globe-angle comparator runs the exact pre-clamp renderer under a
// loopback server. Do not admit an arbitrary alternative script digest.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {isLoopbackHttp} from '../../scripts/checks/browser-policy.mjs';
import {MAPLIBRE_BACKPORT} from '../../styles/map-controls.mjs';
import {bindEntryIntegrity} from '../../scripts/bind-shell-generation.mjs';

export function atlas7ControlPage(base, html, bytes) {
  assert.ok(isLoopbackHttp(base), 'Historical control requires loopback');
  const {target,sha256,atlas7Sha256}=MAPLIBRE_BACKPORT;
  assert.equal(createHash('sha256').update(bytes).digest('hex'),atlas7Sha256);
  const tag=/(<script type="application\/json" id="atlas-shell-manifest">)([^<]+)(<\/script>)/g;
  const tags=[...html.matchAll(tag)];
  if (!tags.length) {
    assert.doesNotMatch(html,/id="atlas-shell-manifest"|atlas-shell-integrity|data-preload-integrity=|--g[a-f0-9]{64}/);
    return html; // unbundled development page
  }
  assert.equal(tags.length,1);
  const manifest=JSON.parse(tags[0][2]);
  assert.equal(manifest.files[target],sha256);
  // Reproduce the original before building the control. Keep all other
  // entries pinned and regenerate both URL forms and the conditional hint.
  const template=html.replace(/\n<script type="importmap" id="atlas-shell-integrity">[^<]*<\/script>/,'')
    .replace(/ (?:integrity|data-style-integrity|data-preload-integrity)="sha256-[A-Za-z0-9+/=]+"/g,'');
  assert.equal(bindEntryIntegrity(template,manifest)===html,true,'Inconsistent control input');
  manifest.files[target]=atlas7Sha256;
  const fixture=template.replace(tag,(_,open,json,close)=>open+JSON.stringify(manifest)+close);
  return bindEntryIntegrity(fixture,manifest);
}
