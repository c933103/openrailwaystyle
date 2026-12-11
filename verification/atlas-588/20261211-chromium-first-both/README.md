# Railway Atlas #588 / WebAssembly decision #631: visible frames and track-count worker

Exact code under test: `4f2e4803469d08ae243ed7f8ce6a6d08403d1764` (still remote main at the measurement). Chromium headless shell 156.0.8078.4, 960×640 DPR1, Mercator, terrain/extra overlays off, pinned ODbL Tokyo pilot tracks/stations, 15 ms fixture provider response hold. No public provider requests. Basemap/other provider contents outside these captured tiles are fixture substitutes, not the whole live network. Chromium headless/software results are not native Safari, mobile or hardware GPU evidence.

## What the browser actually drew

Chromium trace filmstrip frames (not `style.load`, feature-query results, or draw submissions) were classified using independent per-renderer pixel signatures: blank, real tracks only, real stations only and both. 11,477 rail/159 station witness pixels in Canvas; 10,687/127 in WebGL. The `masks.log` negative controls accepted only the intended layer; `summary.json` keeps first positive and last prior negative captured frames separately. This is presence of both expected map features at the Tokyo camera, not a proof about all station labels or their stable placement.

For the complete cold→zoom→pan interaction captures, the first frame evidence brackets (ms since navigation, on Chromium's expected display clock) were:

| Renderer | rail | rail + station |
| --- | ---: | ---: |
| Canvas | 555–605 | 739–755 |
| WebGL | 2178–2344 | 2378–2428 |

These single-pass figures do **not** rank renderers. Screenshot encoding was delayed enough to reorder arrivals; use trace frame ordering / expected-display timestamps rather than screenshot encoding events. The recording only brackets a change between sampled compositor images. The expected display field is not presentation feedback or a device latency bound. Paired cold captures include some much wider intervals. The timeline also has actual continuous dispatch and compositor DrawFrame events through sustained pan, reverse, and wheel. A DrawFrame interval is not input-to-photon, and the programmatic fractional/threshold paths have no trusted continuous input. No p95 estimate is warranted from one trace per interaction/renderer.

## One candidate eliminated from first paint, not from all work

The two per-renderer on/off pairs use the existing public Track counts setting to isolate optional work, not a parity-preserving change. On: 40 ORM responses / 272,358 fixture payload bytes; off: 16 / 54,123 in both renderers, with the same underlying rail and station feature witnesses accepted. The optional overlay is deliberately different when disabled; don't ship or recommend hiding it as a performance fix.

In every instrumented capture with a valid first-both frame (the complete trace group, repeated cold group and eight paired trials), no track-count handler preceded that first-both frame. In the eight paired runs alone the first observed Track counts worker handler is absent before the both-feature bracket in every run; the observed default-on worker calls often took **166–265 ms** and began after the feature witness appeared. This distinguishes count computation from MapLibre's own worker. Browser message event IDs link enqueue/handle rather than adding concurrent time; JSON includes task/thread duration and response IDs. Some cold captures stop before the worker runs. There is no demonstrated first-paint benefit from porting Track counts to Wasm. Proving CPU/memory/queue effects on later interaction or the count overlay itself is separate.

This ablation does not isolate request scheduling, app initialization, core MVT parse, layout, drawing, worker startup evaluation, or GPU. Earlier stage uncertainty remains. Off-vs-on paint differences are noisy, with two samples per renderer/arm and broad gaps: no statistically defensible Wasm or setting choice. Next: isolate first visible tile(s) by URL+layer and link response→main/localization→MapLibre worker tile decode/parse→paint, and rank avoidable work in dense and sparse scenes before another candidate. Retain Canvas/no-WebGL and correctness gates.

## Reproduce

Copy the diagnostic `atlas-tokyo-timeline.local.mjs` into `scripts/` of the pinned checkout so it can import the project's fixture/Playwright helpers. Use `ATLAS_DATA` to point at the same two SHA-verified PMTiles and manifest (Tokyo pilot from #589, `eac652ad…`; see [full setup and exact URLs](https://github.com/c933103/openrailwaystyle/blob/4a6fe6bcab8bce0876b2d5a04c4217e555c80c5e/verification/atlas-588/20261211-full-app-tokyo/README.md)). Use `CHROMIUM_EXECUTABLE` and `ATLAS_TRACE=1`. Run with `ATLAS_OUTPUT` under one work directory: `trace` for `ATLAS_MODES=webgl,canvas`; `abbb` for `ATLAS_COLD_ONLY=1` and default ABBA order; `only-tracks`, `only-stations`, `only-blank` for cold-only `ATLAS_MODES=canvas,webgl` and respectively `ATLAS_ONLY=tracks`, `ATLAS_ONLY=stations`, `ATLAS_BLANK=1`; `ablation` for cold-only `ATLAS_MODES=webgl:on,webgl:off,canvas:on,canvas:off,canvas:off,canvas:on,webgl:off,webgl:on`. Arm variables not named should be unset. Run `python analyze.py /path/to/work` with Pillow and NumPy. Published files contain checksummed derived measurements and reproducer, not multi-megabyte raw Chromium sessions. Original trace checksums are in the manifest.
