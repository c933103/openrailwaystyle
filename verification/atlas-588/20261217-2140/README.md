# Atlas #588: correct the cache admission score and measure it in Canvas

December 17, 21:40 UTC. Evidence only. Atlas main was still `0689d079c27b7d13c1b61e8f09c55327e0f439f9`; [the deployment workflow](https://github.com/c933103/openrailwaystyle/actions/runs/49710743947) succeeded. This mounts the existing [Canvas browser harness](https://github.com/c933103/openrailwaystyle/tree/fc8bbcbf9d0950c65eb3fb8e07a0e481bafef739/verification/atlas-588/20261217-1540) around the [20:40 experiment](https://github.com/c933103/openrailwaystyle/tree/5128740d765dac58a447c11651257b779896ffed/verification/atlas-588/20261217-2040). It is not a production patch or a WebGL test.

## Cause isolated in the experimental planner

The old comparator used `b.featureCount / a.units - a.featureCount / b.units`. For positive units, this ranks by **feature count multiplied by the chunk's own units**, not features per unit. Replace it with `b.featureCount / b.units - a.featureCount / a.units`. Keep the cheap-layer preference, residency and deterministic tie-break, 65,536-unit bound and bounded arrival protection. Nothing changes the rendered feature sets, request routing or provider cancellation.

The small pressure test gives a 75-unit cache a 37-unit/12-feature chunk and a 55-unit/9-feature chunk. Both fit independently, not together. The old expression eventually made the smaller, denser chunk decode every frame; the corrected planner stored that chunk and returned identical feature objects. The old comparison fails the explicit assertion, and both corrected variants pass 4 mixed-source/traversal cases, 20 checked frames.

On the 44 previously saved tile payloads, the corrected expression and precomputed-key form produced byte-identical Node replay reports in both traversal directions. The comparison verifies 33,072 ordered outputs against stock across the old, corrected-direct and corrected-precomputed replays. Keeping the same unit bound, the corrected rail-first threshold run decoded 83,328 rail + 600 station features, versus 94,656 + 600 for the crossed-denominator planner or 120,720 + 200 for stock. Station-first was 83,472 + 200. All four motion-scene decode counts for each order (unseen east/return, staggered detail, 12 reversals and fractional/detail) were unchanged from the old bounded planner. The extra rail-first station work versus stock is still present.

## Matched mounted browser replay

One instrumented bundle, eight fresh Chromium Headless Shell 156.0.8078.79 launches at 390 × 660, DPR 2, no CPU throttling. Arms in order: stock / old bounded / corrected direct / corrected precomputed / corrected precomputed / corrected direct / old bounded / stock. Each arm used the same local fixture, a per-shell 65,536-unit cache, seven settled camera states and two 40-sample steady motion legs; no provider was contacted. All 56 settled hashes, 48 moving hashes, 5,544 inspection locations, rail/marker draw counts and the per-step request URL/byte lists match at equivalent states. Stock also matches the earlier unrelated 15:40 mounted replay in settled/moving pixels, inspection and transfer. Threshold decode counts are explicitly timed steady-motion rail decodes, not whole navigations.

| Arm | z13.1 rail decodes | z12.95 rail decodes | z12.95 paint callback p95, range across both runs | z12.95 rAF interval p95 | Incremental mounted V8 heap + backing bytes after GC |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stock | 39,760 | 120,720 | 26.5–33.0 ms | 50.0 ms | 3.505–3.506 MB |
| Bounded, crossed denominators | 35,360 | 93,840 | 33.6–41.7 ms | 50.0–50.1 ms | 3.888–3.891 MB |
| Corrected density, direct | 29,440 | 81,680 | 32.3–32.8 ms | 50.0–50.1 ms | 3.831–3.855 MB |
| Corrected density, precomputed | 29,440 | 81,680 | 28.8–32.7 ms | 50.0 ms | 3.858–3.871 MB |

**Decision:** the corrected planner reduced threshold rail re-decodes 32.3% versus stock and 13.0% versus the prior prototype, but did not demonstrate smoother frame delivery. One corrected run still had a longer maximum interval (66.7 ms vs 50.1 ms on both stock runs), and measured retained JS storage increased 0.32–0.37 MB. The direct planner scan p95 at the threshold was 0.6 ms in both runs; reducing its own sorting cost is unlikely to explain the full frame budget alone. Do not ship from these counts. Next compare frame attribution on exact matched visible work, then confirm improved frame delivery and bounded storage in the second renderer/browser and provider cancellation. No change to app code, main, PR or deployment.

## Replay

The accompanying archive includes the tested harness source, the browser bundle with generated dependency path names normalized, the regression, reports and raw mounted outputs. Download `views.json.gz.part-00` through `views.json.gz.part-03` beside this README. From the replay directory, run `cat views.json.gz.part-* > views.json.gz` and `gzip -t views.json.gz`, then confirm the SHA-256 below before running `verify.sh`. The older fixture link in the archive's embedded README did not contain the file; follow this checked-in README instead. The fixtures are the same bytes used for the original runs, and require no requests to a live tile provider. Original attribution: railway/station fixture derived from © OpenStreetMap contributors, ODbL. Payload SHA-256 `4364792a04cb04415a103a4103414f47283a220182a78d7ffd3558787aa57c3f`. Tested Node 24.24.0, Playwright 1.64.1, esbuild 0.28.2, vector-tile 1.3.1, pbf 3.3.0. Headless shell SHA-256 `b1e32173f639e0eee91aae2fef4c370c623e3a26a7c9ba68a20349657ff41933`.

Install package dependencies for the test runner. Supply a matching executable and run `CHROMIUM_BIN=/path/to/chromium-headless-shell bash verify.sh`. See `browser-results.json` and `node-decoding.json` for measured values. Profile sampling is a separate diagnostic; do not compare its wall timings with the unprofiled runs.

## Follow-through: skip accounting for a chunk the plan already rejected

A separate same-pixel profile isolated additional work at the admission seam. At z12.95 the corrected direct arm spent 331 of 1,859 sampled ticks inside cache read/unit accounting outside the explicit decode stack, compared with 18 inside the planner. The stock oversized-layer path could stop accounting early; the corrected planner still walked the features, paths and properties of every repeatedly rejected chunk before returning an uncached result. These are stack samples, not scheduled CPU milliseconds or evidence that other renderer costs vanished.

Second control: on an already known chunk not chosen by the current plan, return its newly decoded features before recomputing units. Only unknown chunks may use cold slack; admitted chunks still have their cost validated. The candidate does not avoid decoding. At z12.95 it skipped **5,120** redundant accounting passes per run (1,840 at z13.1), while all four launches still decoded exactly 81,680 / 29,440 rail features respectively. The sampled cache-read/unit-accounting bucket then dropped to 2 of 1,288 at z12.95. The eight- and four-launch series were separate; the profiler samples are diagnostic and are not timings for either series.

Four additional mounted launches (corrected direct / skip / skip / corrected direct) matched all 28 settled bitmap hashes, 24 moving samples, 2,772 inspection locations and transfer lists across arms. The threshold paint callback p95 was 34.2–42.5 ms before and 25.3–28.7 ms after; rAF p95 was 50.0–50.1 ms before and 33.4–66.6 ms after, so not a consistent smoothness gain. Corrected reports before/after skipped accounting also match byte-for-byte in the deterministic Node replays in both orders, and the staggered-arrival pressure witness remains unchanged. Keep it as evidence. The acceptance gate is smoothness and bounded memory with unchanged visible output under cross-browser and provider tests, not merely this lower accounting count.

To rerun the accounting pair, run `REPLAY=1 CHUNK=1 RATIO=1 SKIP=0 node run.cjs "$CHROMIUM_BIN"` and `REPLAY=1 CHUNK=1 RATIO=1 SKIP=1 node run.cjs "$CHROMIUM_BIN"` in opposite repeated orders and use `compare.py` on those outputs. Check `cache.unitScans` and `cache.skippedUnitScans` in the motion samples separately from decode counts. The archive retains the source and full reports for both series.

### Reassemble the archive

Download `replay.tar.gz.part-00` through `replay.tar.gz.part-06` from this directory. Run `cat replay.tar.gz.part-* > replay.tar.gz` and verify SHA-256 `6bdceb99dd9e7e0fd122da9176793d96a475fd0a8be6882da65276d8d3d78b1c` before extraction.
