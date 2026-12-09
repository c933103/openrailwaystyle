# Canvas decoded-layer pressure and native rail reversal

Exact application source: `411aa6980763c8e6c7e43b7482050b28d07af191` (tree `c597760583ef133e008ea4b1f45d3268937ba68c`). No product file changed. This is fixture-only evidence for #588, not a public provider benchmark or a deployment. Shell: Node v22+ with the exact repository dependencies and built assets; headless Chromium 140.0.7339.0 (software rendering), 1024×720, DPR 1, z16, plain background, flat map, transport/names/stations/relief off. The controlled provider is a loopback path; unexpected public tile requests fail. Browser-level HTTP cache is not being tested: replay routes and response no-store are intentional here.

## Why the Canvas renderer can redo a tile without re-downloading it

The exact `compileFlatFrame` uses a frame-local map so two style layers sharing one canonical vector layer decode it at most once *per frame*. The persistent cache in `flat-vector.mjs` is a separate, loader-wide LRU with 65,536 admission units, not bytes. In the two-tile fixture each layer has 1,300 features, ten coordinates per path and five fields per feature. Either layer fits on its own; the pair is just over the shared budget. Each visible layer admits and evicts the preceding one. Consequently, the next frame repeats both decodes in the unchanged traversal order even though the original bytes never change and both tiles stay resident. The probe counts real MVT `loadGeometry` calls; its stub context checks stroke counts and reports no hardware timings or browser pixels.

| MVT fixture | Decodes on frame 1 | Decodes on each of frames 2–5 | Strokes per frame |
|---|---:|---:|---:|
| Two small layers | 400 | 0 | 800 |
| One heavy layer | 1,300 | 0 | 2,600 |
| Two heavy layers, default budget | 2,600 | 2,600 | 5,200 |
| Same pair, 131,072 diagnostic units | 2,600 | 0 | 5,200 |

The last row isolates the capacity/replacement mechanism. Increasing the limit is not the proposed production fix. An admission/retention change must preserve the bounded budget, active-source eviction and correct pixels, and demonstrate actual improvement in a stress fixture without losing cache usefulness on ordinary pans.

## Replaying

Use this evidence branch (or copy this folder to the same relative path in a checkout of the exact source), with the repository's normal local build already generated. From the repository root:

```sh
node verification/atlas-588/20261209-canvas-decode-pressure/check-canvas-decoded-pressure.mjs
ATLAS_PAN_RENDERER=canvas ATLAS_FIXTURE_DENSITY=dense ATLAS_PAN_RAPID=1 \
  CHROMIUM_EXECUTABLE=/path/to/chromium \
  node verification/atlas-588/20261209-canvas-decode-pressure/check-dense-native-pan.mjs
CANVAS_TEST_BUDGET=65536 ATLAS_PAN_RENDERER=canvas ATLAS_FIXTURE_DENSITY=dense ATLAS_PAN_RAPID=1 \
  CHROMIUM_EXECUTABLE=/path/to/chromium \
  node verification/atlas-588/20261209-canvas-decode-pressure/check-canvas-browser-decode.mjs
```

The native pan baseline varies renderer and fixture density, not production build. The cold sample requires the center rail feature before movement, and the rapid reversal must close the held obsolete socket before release and admit the previously unseen east rail. Dense background geometry avoids the sentinel's latitude in both fixtures. WebGL evidence uses rendered-feature membership; Canvas tests a pixel region around the predicted screen location. rAF deltas characterize main-thread callback cadence, not presentation intervals; render-event gaps alone are not stalls. Browser elapsed times and the server trace have separate time origins and must not be subtracted directly without calibration. The browser's real GPU, installed/PWA repeat on physical devices and live data are outside these probes.

## Full-app outcomes

The exact uninstrumented native-start/reversal matrix ran three rounds (order reversed in B), covering both renderers and both sizes of the rail fixture: 12 held cases, each paired with an unheld trajectory control. All 12 closed the obsolete socket before release and recovered the unseen sentinel. The successful east return rail response carried 149 bytes with the sparse fixture and 10,359 bytes with the denser fixture. The denser case is a synthetic input scaling test, not an estimate of a metropolitan tile or a claim of performance parity.

In the additional heavy Canvas comparison, a test-only esbuild hook counts real feature geometry dispatch (only the `railway_line_high` layer) between consecutive Canvas clears. It swaps only the isolated local `flat-browser.js` route, and compares the existing budget with a diagnostic double budget. Frame counters are attributed to the phase of the next clear, so a boundary can include final work from the preceding phase. The measured feature-decode cycle is not an inference from transfer bytes or callback spacing. The positive sentinel controls and obsolete-request checks remained unchanged. See the tables and raw receipts for the sample counts; the diagnostic experiment does not establish heap impact, field frequency, or safe desktop/mobile limits.

Next acceptance: test an admission policy that avoids view-wide sequential churn without increasing the retained-unit ceiling. Check replacement of genuinely cold entries, zoom/source retirement, panning into genuinely new coverage, alternating dense and sparse scenes, and matching drawn/inspectable results. Keep aggregate draw and browser latency profiling separate; the existing release is unchanged.
