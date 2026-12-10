# Local Railway Atlas #588 startup admission counterfactuals

Evidence only. The runnable code below is a disposable experiment, not a proposed production change. App source was main `7d7b5fd50b0d53a0a9a7c6960329fda61084a077` (asset tag `20261210-globe-angle-1`); the base request pool matches Git blob `3be4a77a024b5280dcb8b2d5f752092951bf502e`. Chromium headless SwiftShader, 1024 × 720, DPR 1, z12.3, reduced motion, plain background. Navigations used fresh contexts; public providers were intercepted: **no live tile-provider calls**. Each paired case fetched the same four rail and four station URLs, status and fixture body lengths. Renderer motion and native Safari are not certified.

## Results

Three repeats per case. In the four-held case every railway fixture reply is held for 350 ms; times below are medians in milliseconds measured from the first intercepted rail request. Canvas paint witnesses call actual rail-feature geometry draw and station text draw in the instrumented Canvas bundle. WebGL measures the first queried feature at a render event, so Canvas and WebGL paint times are not interchangeable.

| Four-held test | First station request | First station witness | First rail witness |
|---|---:|---:|---:|
| Pool A/B, Canvas stock | 361 | 443 | not instrumented |
| Pool A/B, Canvas queue-only | 358 | 444 | not instrumented |
| Pool A/B, WebGL stock | 357 | 529 | 455 |
| Pool A/B, WebGL queue-only | 360 | 518 | 451 |
| Canvas factorial, stock | 355 | 441 | 424 |
| Canvas factorial, source-round-robin alone | 1 | 378 | 369 |
| Canvas factorial, round-robin + queue | 0 | 368 | 366 |

The separate pool test admits R/S/R/S with both roles already enqueued in the same turn, against R/R/R/R before, but that alone did not prevent full rail occupancy in either real renderer. No capacity is reserved: four rail-only requests fill four slots. In the Canvas factorial, interleaving *existing* queued first-visible source entries alone changes admission, so the caller's source batching is the lever in this path. Preserve priority between primary/auxiliary and first-visible/recheck groups; do not add hard-coded station/place treatment. Do not assume that first admitted station tile is the one with the visible label. The measured paint savings are much smaller than the request-start savings. WebGL still needs source demand to reach the scheduler before all four slots fill; don't use a delay or higher cap to claim it fixed. Both new and old tested pool variants retained a coalesced read when one reader cancelled, removed retired queued work, served a warm byte-cache hit, respected a synthetic Retry-After, and held the same four-request ceiling. The Canvas prototype still needs full pan/return, zoom/detail, cancellation/recovery, and cross-engine regression acceptance before any production PR.

## Reproduce

Check out the base revision in a disposable directory, install the lockfile dependencies and build normally. Run from its root, with this packet accessible as `P` and Chromium headless shell as `CHROMIUM_EXECUTABLE`. Keep the existing preview network guard. Preserve the exact stock vendor bundle before building alternatives. No public network is needed for the actual browser runs after dependencies/build are available.

```sh
cp "$P"/probe*.mjs.txt ./
for f in probe probe-flat probe-factorial; do mv "$f.mjs.txt" "$f.mjs"; done
cp "$P"/bundles.mjs.txt bundles.mjs
cp "$P"/pool-cases.mjs.txt pool-cases.mjs
cp styles/vendor/tile-labels.js tile-labels-baseline.js
cp styles/vendor/flat-browser.js flat-browser-baseline.js
cp styles/request-pool.mjs baseline.mjs
cp styles/byte-cache.mjs styles/retry-after.mjs ./
cp styles/flat-frame.mjs flat-frame-original.mjs
cp styles/flat-tile-requests.mjs flat-tile-requests-original.mjs
patch -p1 < "$P/pool.patch"
patch -o flat-roundrobin.mjs styles/flat-tile-requests.mjs < "$P/canvas-roundrobin.patch"
patch -o flat-paint-witness.mjs styles/flat-frame.mjs < "$P/canvas-witness.patch"
node bundles.mjs
node pool-cases.mjs
export PROBE_ROOT="$PWD" CHROMIUM_EXECUTABLE
for i in 1 2 3; do
  node probe.mjs > "actual$i.json"
  node probe-flat.mjs > "actual-flat$i.json"
  node probe-factorial.mjs > "factorial$i.json"
done
python3 "$P/verify-results.py" > all-results.json
```

`summary.json` contains min/median/max. Each `traces-N.json.gz` has three A/B or factorial arrays with eight request observations per arm and timing offsets relative to the first rail request. No clock origins retained. Cold timings vary; the acceptance criterion here is admission ordering, preserved payload and observed visibility, not exact milliseconds.
