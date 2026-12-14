# Canvas text layout split and equal-output pilots

Part of #588 and draft #635. Based on exact draft `2ce86c4da568b7826a66336d07b0902bd07bea60`. No production patch. All labels are synthetic. The same mounted Canvas page at z10.3 in Chromium 156 used the locally held detail-tile replies for both sentinels, 768 background stations, viewport 480×824 and CPU throttling 4×. This isn't mobile hardware or WebGL evidence; no public ORM traffic.

Every arm matched the exact draft's distinct **ordered** text/coordinate sets for pre/pending/settled ({'pre': 10, 'pending': 10, 'post': 10}). Coordinates in the probe are rounded to 0.1 CSS px. All returned pending views matched the complete Canvas PNG-data-URL hash `71aec5ee716833dfb2d0862ac18fcefed7cf28098e741f6ed62fdd3c67431990`, both targets, and 13 background labels. Movement frames were compared by ordered text/coordinate sets, not pixel-by-pixel. Each arm had two fresh browser contexts with 36 moving pending callbacks each; the exact draft ran twice. No pixels were saved from live provider data.

## Narrow attribution (two instrumented contexts)

One median pending callback called native Canvas measurement **770 times for 770 distinct font/text inputs**, made about **2,905 collision queries or inserts**, and emitted **15 text fills and 15 halos**. The two context medians were **6.20/9.05 ms** inside the native measureText call, **4.05/5.25 ms** inside collision bucket checks/inserts, and **0.80/1.00 ms** for the whole draw-command emission loop. Sorting was below 0.10 ms median. The selection stage, which already includes measurement, collision and sorting, was **34.60/39.40 ms**. Do not add the nested times again. The many call-by-call probes add overhead; these are measured isolated portions, not the estimated user-visible gain from removing them. Draw-command cost does not measure asynchronous rasterization or physical presentation.

## Uninstrumented pilot timings

Times are milliseconds, median across the two per-context summaries. Both sentinels stayed visible on every pending sample in every arm.

| Arm | Callback median | Callback p95 |
| --- | ---: | ---: |
| Exact draft, earlier block | 77.30 | 143.05 |
| Horizontal width memo, first block | 74.02 | 169.20 |
| Numeric collision buckets | 75.93 | 122.20 |
| Horizontal width memo, second block | 79.75 | 166.75 |
| Exact draft, later block | 75.10 | 142.15 |

The horizontal memo bounds entries per context, keys by live text style and resolved width, bypasses while fonts load and discards measurements on observed font identity/status changes. No cached placement or Mongolian vertical layout. The second pilot changes only storage and traversal of the same collision grid, with the same rectangle overlap and insertion order. Neither diagnostic is proposed for shipping: the comparisons do not establish a repeatable reduction in user-facing frame delay. No range narrowing, font/label removal, time-based workaround, or change to #635.

## Correctness controls and next step

- 29 label, ownership, world-copy and Mongolian-focused unit checks with the numeric collision variant.
- Real Canvas font-change fixture results: {'chromium': ('156.0.8078.4', 7), 'firefox': ('157.0', 7)}. At each step check all pixels and hit rectangles; both candidate paths must agree with the predecessor. The warm control must avoid the measurement calls; pending font must bypass the memo; load and removal must actually change/restore rendered pixels and layout. Include CJK and vertical Mongolian during pan, zoom-sized text and reversal. Does not exhaust font changes or prove equivalent real-world map output.
- Font-resource updates come from several code paths, making a font-family cache alone insufficient for safe production. First test reducing candidate work before expensive shaping, with a provably complete candidate envelope, or reuse measurement with an explicit app font-generation boundary. Preserve real label priorities, partial viewport hits, variable anchors, language and script, wraps and provider fallbacks. Re-evaluate on denser mixed-script/native renderers before promotion.
- Reproduce via `rebuild.sh` in an isolated exact-draft checkout. The mock font for the direct browser test is system DejaVu Sans Mono (override `ATLAS_METRICS_FONT` if needed). `python compare.py` re-derives the saved summary from archived traces without running a browser. Chromium/Firefox versions in the receipts. The instrumented and pilot bundles are reproducible diagnostics, not artifacts to deploy.
