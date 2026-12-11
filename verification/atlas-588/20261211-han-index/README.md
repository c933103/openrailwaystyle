# #588 / #631: Cold Han-name indexing blocks early station paint

**Decision:** do not port tile validation or Promise handling to WebAssembly. The sustained main-thread work isolated in this fixture is building the global Han-name geography index; an equivalent JavaScript indexing change sharply reduces that specific cold cost. The change shifts some cost to later, geographically spread queries. Do not ship the prototype or infer a broad performance win.

## Cause

Exact live-source baseline: `4f2e4803469d08ae243ed7f8ce6a6d08403d1764`. The published app module was fetched and matches the prior pinned production bytes. Fixture Chromium headless shell 156, cold contexts, Tokyo Station z15.15, relation of provider URL to Chrome request ID and the app's clock independently joined. All map requests drew only from pinned ODbL Geofabrik/OSM files; see [fixture provenance and attribution](https://github.com/c933103/openrailwaystyle/blob/4a6fe6bcab8bce0876b2d5a04c4217e555c80c5e/verification/atlas-588/20261211-full-app-tokyo/README.md). No benchmark traffic reached the public provider.

Eight diagnostic cold trials (two per renderer with and without optional Track counts) joined 32 visible z15 English station responses. Maximum station response-finish → body-resume wait was **167.91 ms**; browser ResourceFinish is not a guarantee that the main JavaScript callback has run. Validation for those exact station responses took at most **1.2 ms**, body-resume → validation at most **0.1 ms**, and cache/readers at most **0.1 ms**. These elapsed stages do not attribute native body-copy or unspecified browser `(program)` time to decoding. One WebGL gap includes 57 samples in MapLibre, two other gaps also contain a large unknown browser segment. We did **not** assign every delay to Han processing.

The repeatedly sampled JS leaf and parent chain in long WebGL waits map to **tile-labels → locateFeatures → locate → hanRegion → index → segment/add**. The diagnostic minified bundle and independent external-source-map build have identical SHA-256 `3034bcfbc45fe002eec49ffa73daec15694c3d417bfb3ad4e8ddc4a51853da4a`. CPU samples identify the code but are not counted as duration; the separate timings below measure index construction. The first place-name classification constructs global coast/land border indexes, populating every padded longitude × latitude cell before any station can use the result. One station's initialization can therefore keep already-finished sibling responses waiting. This is not specific to a Japanese station, a single language, or WebGL; both renderers use the shared protocol.

## Root-cause experiment

Use the same original polygon source, decoded vertices, segment order, padding, longitude wrap, border flags and distance predicates. Index each relevant latitude row once instead of populating the whole 2D grid; lazily materialize only requested longitude cells with a 256-positive-cell per-zone FIFO cache. No new download, Wasm, delay, country whitelist or changed label selection rule.

| Renderer | Current index build, two runs | JS row index, two runs | First observed rail + station, current → prototype |
|---|---:|---:|---:|
| Canvas | 87.9, 77.4 ms | 26.2, 21.3 ms | 1999/2174 → 1985/1802 ms |
| WebGL | 73.6, 65.7 ms | 26.9, 31.5 ms | 1602/1639 → 1539/1450 ms |

Eight additional cold runs in control–candidate–candidate–control order with the heavy CPU sampler disabled; both arms include identical User Timing marks. Every run has identical 40 provider URLs/sizes and 272,358 fixture payload bytes. All retained station pixel witnesses matched the reference. Rail witness similarity remained 0.979 in WebGL and 0.983–0.984 in Canvas; this is a sampled viewport witness, not all-pixel equality or physical display timing. Index build is **34–67 ms lower** comparing within the observed renderer ranges (about 2.1–4.1× faster). The early-frame intervals trend sooner but vary substantially; neither accelerated startup on general devices nor physical Safari has been verified. No underlying catalog, network policy, cache, or renderer change was proposed for production.

The prototype matches **111,558 classifications at 55,779 positions** for Han-region and Chinese area results (global, regional, near exact geometry vertices and cell edges, wrapped coordinates, inland/coastal ambiguity). 42 existing names/provider-loading tests passed. Separately, two interleaved Node process runs per variant test warmed lookup demand. Medians of the final four iterations are **55–68 → 70–86 ms per 24,000 geographically scattered points**, and **2.41–2.60 → 3.12–3.62 ms for 800 clustered Tokyo points**; HK/Taiwan changes are smaller and overlap. These are compute workloads, not browser frame times. The warm cost does not justify a production change from this experiment alone. Compare a compact build-time index and a lower-overhead runtime cell index on mobile/Safari and after warm wide camera changes; require identical language/layout semantics and evaluate startup transferred/compressed bytes, peak memory and pan/zoom frame gaps. Only test Wasm on a measured remainder if better JavaScript algorithms still leave a material end-to-end cost.

## Replay / recapture

```sh
sha256sum -c replay-inputs.sha256
tar -xJf replay-inputs.tar.xz
python supply.py frozen/final frozen/controls > pool-supply.json
python analyze-pool.py frozen/final pool-supply.json > pool-joined.replay.json
cmp pool-joined.json pool-joined.replay.json
for turn in ctl1 lazy1 lazy2 ctl2; do
  python supply.py "frozen/paired/$turn" frozen/controls > "frozen/paired/$turn/supply.json"
done
python analyze-pairs.py frozen > cold-pairs.replay.json
cmp cold-pairs.json cold-pairs.replay.json
```

Frozen evidence includes projected Chromium events (cross-clock mark, request IDs, microtasks, compositor frames), one tab's fixture CPU profiles, raw input hashes, normalized observation data and separate blank/rail/station/full frame controls. It excludes browser state and unrelated browsing. For recapture, apply `previous-stage-marks.patch` to the pinned checkout and build the browser once; in separate copies use `instrument-pool.py styles/request-pool.mjs`. Rebuild the label bundle with repository esbuild settings (ESM, browser, es2022, minify, legal comments eof; `__ATLAS_BUILD_INFO__` value `{"version":"diagnostic","commit":"4f2e4803469d08ae243ed7f8ce6a6d08403d1764","sourceUrl":""}`). Keep the styles, deps, browser and fixture identical; use `atlas-tokyo-supply.local.mjs` and original fixture following [previous instructions](https://github.com/c933103/openrailwaystyle/blob/f98904c9282c91d0f43b20e6c178496fcfab1308/verification/atlas-588/20261211-source-to-frame/README.md). Set `ATLAS_COLD_ONLY=1 ATLAS_TRACE=1`, the fixture/browser/styles/output paths, and for the first run series `ATLAS_CPU=1 ATLAS_DRAIN_MS=1100 ATLAS_MODES=canvas:on:none,webgl:on:none,canvas:off:none,webgl:off:none,webgl:off:none,canvas:off:none,webgl:on:none,canvas:on:none`. To repeat the timed index comparison, use `han-index-prototype.py styles/han-region.mjs control timed` or `lazy timed` on fresh copies, rebuild label bundles, omit `ATLAS_CPU` and run Canvas/WebGL with `ATLAS_DRAIN_MS=900` in the recorded arm order. Compare source positions with a byte-identical external-source-map build (`map-hot-stack.cjs` plus Node's `source-map` package). For parity and warm lookup measurement, the Node scripts take the corresponding styles directory as input; `check-han-parity.mjs` takes both control and prototype paths.

No production code, merge, deploy or decision to replace either renderer.
