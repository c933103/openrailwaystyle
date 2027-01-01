# MapLibre bounded runtime repairs

Atlas publishes `vendor/maplibre-gl-5.24.0-atlas.16.js` based on the official MapLibre GL
JS 5.24.0 distribution with renderer-managed track-count demand, the single-touch pan correction, [sequence-aware Han glyphs](../scripts/atlas-637-ivs/README.md), symbol retirement invalidation, ordered Atlas vector reads, the GeoJSON parse repair below, the Mongolian
label shaping repair described below, and the attribution fix from upstream commit
[`1da69f3cd913a39fa948708e01478663bf48bc27`](https://github.com/maplibre/maplibre-gl-js/commit/1da69f3cd913a39fa948708e01478663bf48bc27).
This is a locally patched 5.24.0 runtime, **not** the official 6.4.1 release.
The public upstream advisory is
[GHSA-jrc7-96c5-q579](https://github.com/maplibre/maplibre-gl-js/security/advisories/GHSA-jrc7-96c5-q579).
Version-only dependency scanners will continue to identify 5.24.0 in the lock.
This backport addresses that specific upstream fix; it is not a claim that the
whole dependency or application has been audited.

## Why retain version 5

The [v6 migration](https://github.com/maplibre/maplibre-gl-js/releases/tag/v6.0.0)
changes UMD loading to ESM, requires WebGL2, removes `map.transform` used by
Atlas's polar/globe navigation, and changes the missing-style-image callback.
Those changes warrant a separate compatibility migration. This bounded fix
retains the v5 renderer API and WebGL support. The repairs are bounded to the reviewed distribution anchors and leave unrelated sources unchanged.
The npm version and lock integrity stay unchanged; no transitive override or
unrelated test-tooling migration is included.

## Reproduce and verify

Run the usual `npm ci --ignore-scripts`, then `npm run build` and `npm test`.
The build verifies the installed package version and exact upstream JS bytes.
It also verifies the original TypeScript sanitizer and distribution source map,
and requires the map's embedded sanitizer source to match that TypeScript.
The exact source edit is `Array.from(elem.attributes)` in the attribute-removal
loop, matching the upstream commit. Its compiled counterpart is changed once;
the stale source-map URL is removed. The original TypeScript and matching source-map content for the GeoJSON and vector demand repairs are also verified.

The separate [hidden-layer clipping guard](rendering.md#hidden-layer-tile-clipping)
is installed by the application on its own painter instance. It does not change
these bounded distribution repairs.

The shared `backportMapLibre524` helper checks both hashes and the unique
replacement count. Only the exact upstream, atlas.3–atlas.7, atlas.9–atlas.15 distributions are accepted. Unknown, altered, truncated, already-current or unexpected output fails closed. The result is deterministic and is not an opaque checked-in
binary. Generated vendor files remain uncommitted. A successful build removes
the obsolete original JavaScript artifact from reused output directories.

| Input/output | SHA-256 |
| --- | --- |
| Upstream 5.24.0 JavaScript | `45a9b07a9189ce56054c620a947ccf41e291e58c95e9b61533b740aaa65ee5cb` |
| Previous atlas.3 JavaScript | `a1689c6e2f7119abaff9706daeaf6c3a2e9b184cf670120db5344f27b3c6caed` |
| Previous atlas.4 JavaScript | `d0ed321052a01314a9b3dd5384e0acecb1399fc755f4d3e3f07681f6ba213150` |
| Previous atlas.5 JavaScript | `d8680fdaa15e2ed5345d3f913612ff4122b64d2a0487ef7175f137741c10018c` |
| Previous atlas.6 JavaScript | `8ec05e0482b754be105a5fecc95c95db56c0d9db77f1c72ad56ae351f3bc7d70` |
| Previous atlas.7 JavaScript | `270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038` |
| Previous atlas.11 JavaScript | `0c50f49ef1c8edf21103b7c44faeb693579beb7c4f897d09384b9674482ed31d` |
| Previous atlas.12 JavaScript | `2c31b14c4accedfdc629ca6b0dd3cf0139cf8c6167cd6fec79beef27369a781c` |
| Previous atlas.13 JavaScript | `eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8` |
| Previous atlas.14 JavaScript | `3b84f89a64435154945a11d90ec4b227fd86f4aeec6be5fa49749e41b32ec186` |
| Previous atlas.15 JavaScript | `ba27f88efdb4a3595a0c9c3025dd98b46db1735703e088bf2bdcf6d3e1827ee3` |
| Current atlas.16 JavaScript | `25ea90cbfef1cbfc8a1e124ba3d8625eba3bb65d83b6efe5f669218c3fa29c37` |
| Original `src/source/geojson_worker_source.ts` | `ede54a37fe4e9a5ba5a80941127ed5942d0d9d77ad921af3138c46d488b3cb14` |
| Original `src/util/dom.ts` | `185a0ae3e1f09e40d3cfa2b40fa863be7b814526cea45479e89e38545c932364` |
| Original distribution source map | `a09ebdfe7d8a259b7c67a470caa2d4e57d31262bc99020ec41983d3325fa9901` |

If an existing WebGL install goes offline just after worker activation,
the staged Canvas-first shell may not have fetched atlas.16 yet. The
application looks for verified renderer inputs in its own committed
scope and generation before older numeric shell caches. It upgrades
retained atlas.14 or .15 bytes locally and requires the exact atlas.16
digest before running them. A new Canvas-only installation does not
need to download either WebGL asset.

The existing MapLibre licence file and distribution licence notices are retained.
The attribution fix is by Salman Aljardan (@0xKirisame), via MapLibre GL JS
upstream PR #8189. Map-data and application credits remain visible.

## Stable globe measurement (atlas.16)

An unmoving globe can schedule another identical latitude calibration
whenever its GPU readback has been complete for six frames. In 5.24.0
the readback itself waits at least four frames. At a steady cadence the
new in-flight query can coincide with every placement commit. Between
commits placement is stale, so neither condition has to be continuously
true for the map to keep drawing and never reach idle.

The local change remembers only the last completed input pair (Mercator
Y and expected angle), on that renderer measurement object. Its value is
the existing measured error, not a substitute. An identical input needs
no new submission. The pair travels with the issued query, so a moving
camera does not attach an old result to a newer latitude. A pending read
still runs, a timed-out fence still waits and a failed fence does not
record success. Context loss clears reuse; a new measurement object
starts empty. No global cache, pole threshold, idle-event injection,
change in fade duration, skipped terrain, or extended deadline.

`tests/globe-query-settlement.test.mjs` runs the pinned distribution's
actual loop and readback methods with a controlled graphics backend.
The separate full renderer test requires native idle and checks cap
pixels on both sides of the globe. Do not use a loaded flag as idle.

## Interrupted GeoJSON parses

A second reload while glyphs are still pending consumes no remaining parsing
state. The final worker result can then contain symbol buckets and a feature
index but omit their raw tile bytes. The main thread retains an earlier tile's
bytes, so a rendered-symbol query may fail with an empty source-layer dictionary.

The atlas.2 GeoJSON worker keeps pending raw bytes in a WeakMap keyed by the
actual worker-tile object. It copies and returns those bytes with the first
successful parse, then removes the entry. Failed/interrupted parses do not erase
the pending bytes. Later ordinary reparses retain the upstream no-extra-copy
behavior; removed worker tiles are not kept alive by the map. Vector-tile parsing,
data acquisition, public APIs and renderer query/error assertions are unchanged.

This is an Atlas-local repair, not a claim of an upstream release. The regression
runs the pinned upstream worker, glyph layout and feature-index decoder with held
fixture glyph delivery. The original fails after two or more interruptions; the
repaired worker returns the same bytes as an uninterrupted parse and decodes the
expected feature. A separate check executes the actual patched distribution's
method through failure, successful delivery, cleanup and tile isolation.

## Interrupted updates and offline recovery

The patched filename is distinct from the original first-party filename. The
new service worker precaches it with the complete application shell, and the
application module version changes coherently. Failed installation leaves the
previous complete shell available, following the existing recovery policy.

If a previous worker admits the new page but replacement installation fails,
the new app may find the original 5.24.0 in the same application's old cache,
either at its first-party or CDN key, or a supported exact earlier Atlas distribution under its original key. In particular atlas.5 and atlas.6 are verified and upgraded to the exact current bundle before execution. It verifies the saved bytes, performs
the same backport and verifies the result **before** creating an executable
blob. This does not request a CDN or mutate the original cache entry. Already
patched cached bytes are accepted only after matching the patched hash. Missing
Web Crypto, bad MIME, modified bytes or a failed patch cannot execute the saved
script. CSS and PMTiles retain their existing verified fallback.

Cache recovery inserts the original Mongolian shaping and tile demand
function definitions into earlier renderer bytes. The startup packager
captures their source from `styles/map-controls.mjs` before minification.
Both the packaged and native entries must produce the same intermediate
and final digests. The label bundle reads the shared form codes from
`styles/mongolian-forms.mjs` and leaves the recovery code in the app.

The helper lives in an already-precached app module so this recovery does not
add a dependency that an older worker did not save. During successful activation,
the new worker does not migrate original MapLibre JavaScript. Future requests
to the historical first-party or CDN JS URLs receive the verified patched v5
bytes already installed with the new shell, without fetching either legacy URL.
Both historical loaders use plain script tags without SRI, so their unchanged
APIs accept those bytes. An older loader's direct Cache Storage fallback still
expects the original hash; it may fail closed if the verified replacement cannot
be served rather than run the old distribution. CSS/PMTiles compatibility and
old application modules remain. An already-running old library is not
retroactively rewritten; reload after a successful upgrade to execute the
patched application.

## Traditional Mongolian label shaping (atlas.4)

Mixed-script labels already shape per script run inside the renderer: an
Arabic run is contextually joined by the RTL plugin's shaping, substituted
to presentation forms before glyph lookup. Traditional Mongolian gets the
same treatment. Two functions from `styles/mongolian-shaping.mjs` are
embedded verbatim in the distribution, between `atlas-mongolian` markers:

- `atlasMongolianShapeText` runs inside the text transform, at the same
  point as the Arabic shaping call, so its output feeds both glyph
  collection and shaping. Within a Mongolian word, each letter is replaced
  one-for-one by a private-use code point (plane 15, U+F0000…) naming its
  joining form — isolate, initial, medial or final — and its free
  variation selector variant where one is present. Joining follows the
  Unicode Mongolian model: letters are dual-joining; U+180A NIRUGU and
  U+200D ZWJ join across; U+180E MVS and U+202F NNBSP join forward only
  (the preceding letter keeps a joining form, the following letter starts
  a new word); spaces, digits, punctuation and other scripts break a run.
- `atlasMongolianVerticalize` runs at the end of shaping for point/symbol
  placement. Each Mongolian run is restacked on its first glyph's x,
  advancing downward by each glyph's advance, and the shaping's right
  and bottom grow to cover the columns — the column the renderer's own
  glyph supply draws, because the glyph fallback
  (`styles/glyph-fallback.mjs`) generates each private-use form by
  drawing the letter in joining context (zero-width joiners on its
  joined sides) with the packaged Atlas Mongolian font and rotating the
  bitmap a quarter turn clockwise, the orientation CSS
  `writing-mode: vertical-lr` produces. A run whose column would exceed
  the label's size budget (the same `maxWidth` bound horizontal line
  breaking applies to a line's advance sum, read as the column's height
  budget) breaks into further columns, preferring the run's spaces —
  word boundaries — and breaking mid-word at the bound when a single
  word exceeds it; columns progress in +x by the shaping's line height
  or the column's ink width, whichever is wider. atlas.4 also corrects
  the glyph supply's form advances: a form's advance is its letter's
  share of the full joining context, trailing joiner included — atlas.3
  measured the letter without its trailing joiner, pricing initial
  forms at the isolate advance and medial forms at the final advance,
  which broke the column's joining spine at the letter joints.

Vertical writing mode (`text-writing-mode`) and line-path placement keep
the upstream horizontal layout for a Mongolian run; other scripts are
untouched in all modes. The shaping functions are self-contained, and a
test extracts the embedded copies from the patched distribution and runs
them standalone.

## Regression scope

Node tests compare both the patched TypeScript sanitizer and the actual patched
distribution against inert local HTML fixtures, assert unsafe attributes are
removed, preserve safe credit links, and include an unpatched sensitivity
control. They never execute an active attack or contact a provider.

`check-first-party-assets-browser.mjs` verifies built assets at root/project
URLs, CDN blocking, original and patched cache recovery, integrity failure and
unavailable crypto, plus actual attribution controls before/after a style reload.
Existing fixture browser checks cover globe/polar custom layers, workers and
rendering. Executed results and any environment limitations are recorded in the
PR; listing these checks here does not assert that a particular run passed.

## Ordered Atlas vector reads

Each Atlas rail/text tile load is ordered before the asynchronous request transform. Only a currently needed generation may start its provider read, update the main-thread tile, or change the worker’s decoded tile cache. Tile removal retires that tile’s reads, not other tiles sharing the same URL in the request pool. This uses no viewport timer and does not modify Canvas. The mounted Chrome fixture in `scripts/check-maplibre-vector-demand-browser.mjs` exercises two out-of-order transforms, a rejected stale transform, and two already-admitted replies followed by a layout-only reload. It checks both the reported features and actual WebGL pixels because the rendered-query data alone can conceal a stale worker repaint.

### atlas.7: repaint after retiring symbol-only tiles

After a zoom transition, placement can still choose a tile retained only for
symbol fading. The last frame paints that tile, then releases it after painting.
The former completion check could announce idle even though the surviving
tile had been suppressed as a duplicate. The stale station pixels then remained
until an unrelated repaint. See the [pinned fixture and trace](https://github.com/c933103/openrailwaystyle/tree/8e692c0285f0405e485b3442ae7597c3af018334/verification/atlas-588/20261208-reset-paint).

Report whether release actually detached any symbol tiles. Such a release
schedules one replacement frame and starts a placement generation without
reusing the retired generation's recency window. It does not force full
synchronous placement, add a timer, change station sizing, or fetch tiles.
When no symbol tile was retired, the existing idle and scheduling behavior
is unchanged. The test exercises the unmodified atlas.6 scheduler as a
sensitivity control. The pinned TypeScript and distribution still come from
MapLibre GL JS 5.24.0; this is an Atlas backport, not a new upstream release.

The immutable asset is `vendor/maplibre-gl-5.24.0-atlas.7.js` with SHA-256
`270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038`.
An intact atlas.6 cached renderer upgrades to these exact bytes for a new
page. Previously installed atlas.5 and atlas.6 tabs keep only verified cached
copies; a fresh Canvas shell still doesn't require the renderer.

### atlas.9: keep rounded unit-vector dot products in acos domain

The sole new edit is to the exact signed-angle utility used by the globe
inverse camera. Roundoff could yield `1.0000000000000002` for a mathematically
unit-length direction and discard an otherwise valid latitude. Constrain this
normalized dot product to the mathematical domain, leaving branch selection,
undefined vectors, horizon, terrain, touch handlers and heuristics unchanged.
See #588 and #627 for the reproduced failure and the distinct open drift.
The new immutable distribution SHA-256 is `222c0c8b82d954c2d22c26d1eb43e9b763c06ea923caf4329f07aed8c42b390c`; the previous .7 bytes
retain their existing hash for verified offline compatibility.

### atlas.10: defer explicitly hidden WebGL worker layers

MapLibre's worker previously constructed layers and compiled their filters
before it checked visibility. Keep the raw layer configurations and layout
group keys current, but skip constructing a fully hidden group. On reveal,
build from the current configuration and keep the original first-layer
visibility decision, including for any mixed group. This does not change the
style, provider requests, or Canvas rendering. The build verifies the pinned
upstream worker source and requires the two distribution edits to match once.

The immutable asset SHA-256 is
`bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86`.
An intact cached atlas.9 renderer can be upgraded to those exact bytes for a
new offline page. A worker upgrade preserves the verified old executable for
existing tabs and retains the already-cached, verified MapLibre CSS at its
plain URL. A fresh Canvas-first install still needs neither WebGL asset.
The shell handling is not an offline guarantee for uncached map tiles.


### atlas.11: preserve supplementary Unicode in the worker's virtual tile

Atlas backports one arithmetic correction to the pinned MapLibre worker's
bundled PBF writer. Adding the supplementary plane offset after joining the
UTF-16 surrogate payloads preserves the carry that bitwise OR loses. This is
not a glyph-shaping change. The generated `atlas.11` SHA-256 is
`0c50f49ef1c8edf21103b7c44faeb693579beb7c4f897d09384b9674482ed31d`.

## Mutable GeoJSON tile ownership

After a source update, an older renderer completion may not install data or signal tile readiness. Its worker rejection also may not restore a displaced or removed worker tile, and its cleanup clears only its own pending parse state. Otherwise a later layout reload can reparse old data even after the newer tile was drawn. The fix leaves active errors, independent sources and the ordinary glyph fallback unchanged. See issue #640.

A worker reply carrying raw feature data can lose ownership after it has left
the worker. The next valid reply would then draw the same bucket but have no
matching data for rendered-feature queries. The GeoJSON worker assigns each
worker tile a serial scoped to its actual worker (not a recycled renderer tile
UID). The source acknowledges a token only after the current reply installs its
data. A missing or mismatched acknowledgement returns the current bytes; a
settled reload of the same tile sends no additional raw data. If an empty
replacement wins, old raw bytes and the source acknowledgement are cleared.
A recreated source cannot borrow another source's per-tile acknowledgement.
Normal vector tiles and the Canvas renderer do not use this path.

## Single-touch pan activation

The one-finger dead zone applies before the first accepted drag. Once it
accepts a purely one-finger drag, the handler consumes the previously withheld
movement on the first frame, then forwards all subsequent nonzero deltas.
The whole gesture remains on the stock mixed-touch path if a second contact
is added before activation; a later added contact ends the single-touch policy.
The gesture state resets on normal release and cancellation.
