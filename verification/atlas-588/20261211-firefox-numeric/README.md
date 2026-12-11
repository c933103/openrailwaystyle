# Firefox Canvas: Han cell-key follow-through for Railway Atlas #588 and #631

Decision: retain numeric cell keys as a candidate for the **measured** index work; do not ship that change or port this path to Wasm on this evidence. Firefox agrees that index construction is cheaper, not that the map becomes usable earlier.

## Matched comparisons

App commit `4f2e4803469d08ae243ed7f8ce6a6d08403d1764`, exact tree `5bfcd77153add8bf1b6ce55f378f5f339a972d69`; unchanged app entry module SHA-256 `9974ed1b19f4f486c75f064dc98b6dd8fd4db9bd669e9aab6c5429deae2fb096`. The only styles differences were the diagnostic Han runtime module and derived tile-label bundle. The latter SHA-256s are `51b49725c572803cc9b2942060d7c98818341ca1ba415ce86f13306f7d681be8` (baseline) and `0583fe00d85f14b21bb29434dbf50bb2918e4ac3e90a20b37c9ae94e4d1bc68a` (numeric). Playwright 1.64.1 Firefox 157.0 (patch revision 1555), explicit no-WebGL setting, Linux headless, 960×640 at DPR1. This is not Firefox GPU, native Safari, or a physical mobile trial.

Use the same pinned [Tokyo PMTiles and OSM/Geofabrik attribution](https://github.com/c933103/openrailwaystyle/blob/4a6fe6bcab8bce0876b2d5a04c4217e555c80c5e/verification/atlas-588/20261211-full-app-tokyo/README.md) and [instrumented build recipe](https://github.com/c933103/openrailwaystyle/blob/78b7a48ac17f3d9908dc218c27f58e09e714fd0d/verification/atlas-588/20261211-index-candidates/README.md). Eight sequential fresh Firefox processes and contexts interleaved in ABBA–BAAB order. OS cache was not flushed. Provider network was mocked by the project harness. Same request URL + body-size multiset at every phase: 40 / 272,358 bytes at startup, 12 / 239,309 at source-z crossing, 30 / 56,266 in unseen view, 0 for fractional, return, and tested drag phases. The frozen archives are hash-checked before server startup; no public-provider benchmarking was performed.

| Per-process observable | String keys (n=4) | Numeric keys (n=4) |
| --- | ---: | ---: |
| Cold geographic index construction, ms | 108, 58, 52, 56 (median 57) | 31, 31, 26, 31 (median 31) |
| First rail+station **draw submission**, ms from navigation time origin | 1872, 1232, 1183, 1034 (median 1207.5) | 1524, 1367, 1234, 1167 (median 1300.5) |
| Sustained pan per-run p95 animation callback interval, ms | 33.9, 33.3, 33.3, 33.5 | 33.4, 33.4, 33.4, 33.3 |

Three of four adjacent blocks had later first rail+station submission with numeric keys; the large first block goes the other way. This is **no reproducible startup win**, not a statistically established regression. Diagnostic callbacks and draw submissions are not compositor presentation or human-perceived frame timing. Fast reversal callback p95 was about 33 ms in all four numeric runs and in only one baseline run; sequences have few callbacks and small changes in scheduling change the percentile. Do not claim warm-interaction equivalence from this sample.

All eight inspection clicks identified OSM node 11329319854. Settled rail, station and measured text counts match across all 12 checkpoints. Actual canvas RGBA is byte-identical across all eight runs at 11 of 12 checkpoints. Cold screenshot had two variants: the first baseline differed by 1,498 pixels (bbox 159,39–545,639); all other runs shared a digest. The difference is not a demonstrated numeric-key regression, and initial pixel equivalence is not asserted. Exact pan, return, fractional and threshold pixel hashes and raw-sample digests are retained under runs/.

The earlier temporary-profile failure did not recur. Benchmarks used fresh writable profile/cache directories. A later minimal A/B startup check held other dirs fixed and succeeded twice with global temp and twice with workspace temp. Thus the earlier failure remains transient/unattributed, not a Firefox limitation or proof that the temp-dir variable fixed it.

## Numeric domain test

Check the actual candidate key, not a second implementation: decode all 42,863 source segments, compute padded latitude/longitude ranges and union with the full wrapped production query domain. All 522,006 addresses from columns −723…722 and rows −20…340 are distinct safe JS integers. Row span 360 < 2²⁰. This complements the previous 111,558 value checks and rules out key aliasing on the current geometry and query domain.

## Replay

```sh
python summarize.py runs > replay.json
cmp replay.json summary.json
# Rebuild the numeric diagnostic variant with the prior linked recipe, then:
node check-cell-domain.mjs PATH_TO_NUMERIC/styles > cell-replay.json
cmp cell-replay.json cell-domain.json
```

For browser recapture, use the linked earlier harness and corresponding ODbL inputs; set ATLAS_ENGINE=firefox, FIREFOX_EXECUTABLE to the pinned executable, ATLAS_MODES=canvas, ATLAS_SCREEN=1 and ATLAS_DRAIN_MS=800. Alternate baseline/numeric builds in the run order recorded, keeping isolated writable temporary and profile paths. Run `python project-runs.py CAPTURE_DIR runs` (Pillow) to extract just the comparison metrics and pixel digests. This evidence branch contains no browser profile, cookies, unrelated requests, or production change.

Next: distinguish startup variance independent of Han work (cold cache vs existing processes, larger interleaved budget with identical stage/order controls), and prioritize the still-visible paint/frame bottleneck before comparing Wasm against the best JS path. Keep the independent sparse, physical Safari/mobile, WebGL and no-WebGL acceptance open.
