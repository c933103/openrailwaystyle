# #588 — Direct Canvas rail drawing vs. compact decoding at the existing cache limit

**Dec 17, 2026, 11:40 UTC run. Evidence only.** Repository main was
`0689d079c27b7d13c1b61e8f09c55327e0f439f9`. The five native Canvas inputs
matched the GitHub-verified main blobs (flat-vector `e847c71945a39b3949bc82886872045f49f1d86e`,
source loader `84d2cc5b9d9a3f1ac278c811d0629964587e2547`,
labels `330f16948856bbf245571aacb815074833b3c4b4`,
query `fae11df4eb4726dbab0d1602592071c8a561203c`,
mount `d76679f47087be7591b600ccba345cd888466713`). The browser runs add
instrumentation and use a synthetic replayer; they are not production benchmarks.

## Result

| Independent Chromium ABBA runs | z13.1 median callback, range across runs | z12.95 median callback |
|---|---:|---:|
| Adapted reader switched off | 71.15–73.60 ms | 119.10–126.95 ms |
| Compact scalar arrays built directly | 68.20–68.55 ms | 110.70–129.45 ms |
| Stock before/after Int32 arm | 69.10–74.75 ms | 115.25–129.40 ms |
| Int32 path arrays built directly | 79.90–99.15 ms | 158.20–161.10 ms |
| Stock before/after direct-paint arm | 74.30–76.95 ms | 115.75–122.40 ms |
| Direct Canvas tracing, original decoder | 64.95–65.90 ms | 116.80–121.30 ms |

The earlier 4× cache comparison found 120 protected-admission misses at z13.1 and 80
oversized misses at z12.95 in each default-limit run. Those counts were unchanged
in all three experiments: the 65,536-unit accounting and admission were held fixed.
The experiments therefore do not address the admission defect. Scalar arrays
saved 0.040–0.054 MB in forced-GC JavaScript heap while mounted across arm ranges,
without consistent threshold speed. Int32 arrays had more backed storage
(0.941–0.950 MB vs 0.924 MB) and slower typical draw callbacks at both zooms.
This does **not** rule out a slab, better native ownership or a different
representation with independently calibrated accounting.

Direct paint bypasses an intermediate projected point-array graph only for
ordinary centerline strokes; the original offset, gap, polygon and point paths
remain intact. At z13.1 the median sampled frame interval was 116.70 ms in both
candidate runs vs 133.30–133.40 ms in the flanking controls. At the zoom threshold,
the median frame intervals overlapped and p95 did not improve. There was no
consistent heap-peak improvement. No broad smoothness claim is justified.
This candidate is simpler and leaves decoding/admission unchanged; retain for
broader testing rather than treating it as the cache fix.

Each successful Chromium run had 7 settled and 6 sampled moving bitmap hashes,
plus visible counts, unsupported layer census and fixture transfers compared
exactly within each ABBA block. Chromium headless 156.0.8078.79, 390×660 CSS px,
DPR 2, CDP 4× CPU, virtual display/compositor; not
a physical mobile device. Timing intervals sample steady reversals of the same
tiles, not first-visible frames. Both peak and heap buckets are process-level
instrumentation samples, not renderer RSS.

The tests compare 10,376 MVT lines / 69,900 vertices, 684 non-line features,
20,429 line-label candidates and 88 inspections with 376 returned hits per
packed arm; range/delta and fallback controls include an Int32 overflow,
consecutive LineTo commands and historical ClosePath. 162 direct-draw
operation-trace controls cover rotation, alpha, dash, gaps/offsets, polygons
and circles. The 24 eligible controls explicitly fail the no-projected-array
invariant on stock and pass on the direct prototype. See `geometry-control.txt`.
Comparison fixtures are synthetic local copies (OSM data © OpenStreetMap
contributors, ODbL); no public OpenRailwayMap requests were made.

## Replay

Restore the [09:40 harness and fixture](https://github.com/c933103/openrailwaystyle/tree/603b7a2070bcf19ce2ed5bdc65753ea1b96d760c/verification/atlas-588/20261217-0940)
and apply the [10:40 heap instrumentation](https://github.com/c933103/openrailwaystyle/tree/a42a754c38cba0d9a59c336670194a4185b88076/verification/atlas-588/20261217-1040).
Fixture gzip SHA-256 `4364792a04cb04415a103a4103414f47283a220182a78d7ffd3558787aa57c3f`.
Save the untouched main module as `live-flat-vector.mjs` for the direct test.
Preserve baseline tree copies before editing; each build uses
`node_modules/.bin/esbuild check.mjs --bundle --format=iife --outfile=<name>.js`.
Dependencies used here: `@mapbox/vector-tile@1.3.1`, `pbf@3.3.0`, Node 24.24.0.
The compact decoders depend on the geometry-reader offsets in that pinned library;
do not add the prototype to production without replacing or guarding that coupling.

- In the prior heap harness copy, build `stock-exact.js` without experimental edits.
- In another copy apply `pack-probe.py`, then build `scalar-array.js`.
  Apply `typed-probe.py` on top and build `typed.js`. The prototype scripts
  expect the older harness runner; use the archived final `run.cjs` to execute.
- In a fresh unmodified heap-harness copy (subdirectory `direct/` for the Node trace test),
  run `direct-probe.py` then build `direct.js`. The separately archived
  `direct-paint-candidate.diff` applies only to the uninstrumented main source.
- Run Chromium with `REPLAY=1 THROTTLE=1 BUNDLE=<build>.js PACKED=<0|1|typed> node run.cjs <chromium>`.
  Use 0 for stock and direct, and ABBA order in `run-timing.txt`.
  Use `node verify-both.mjs [typed]`, `node verify-edge.mjs` and
  `node verify-direct.mjs` for the independent controls.
- Extract run JSONs and execute `python summarize.py`. No timing number is a
  pass/fail deployment gate; exact visible outputs, input and feature checks are.

Next: independently test real newly exposed viewport admission, overlap, changed
payload at the same tile, rapid returns and WebGL accepted-frame parity before
changing cache policy. For direct paint, repeat sparse and dense scenes with
rotation, detail thresholds, native browser frame-delivery metrics and real-device
controls before considering shipping. No PR, merge or production change here.

Firefox was attempted but did not run the fixture to completion; see `firefox-attempt.md`.
