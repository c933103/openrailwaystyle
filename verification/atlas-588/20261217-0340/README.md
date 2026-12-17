# Canvas label cost versus captured frame intervals

Railway Atlas #588, Dec 17 03:40 UTC. Exact stock Canvas modules from main `0689d079c27b7d13c1b61e8f09c55327e0f439f9` (labels `330f1694`, frame `f1947533`). The scratch candidate rejects labels without text before resolving secondary styles and removes the per-label intermediate array, exactly as in the [01:40 ablation](https://github.com/c933103/openrailwaystyle/tree/33661f2222baca197981f6166c6bf02f4ae25079/verification/atlas-588/20261217-0140). This run compares actual headless Chromium screencast output, not just JavaScript draw calls.

Use one requestAnimationFrame per phase step and change one color patch on the same Canvas after painting the map. A patch identifies the frame in the Chromium 156 lossless screencast. Each phase warms up for 12 frames and observes 60. Compare matched frame IDs by full RGB digest and rail, circle and text draw counts. Separate fresh browser runs reverse stock/candidate order. A third fresh browser run repeats draw and callback measurements with screencast disabled. No upstream transfers; external requests are intercepted and any attempted request fails the analysis. Input and density are synthetic: 50, 200 and 500 all-named station records, 500 with 85% unnamed, and a deliberately heavy 5,000 all-named case. Visible draw counts vary by pan step; input count is not count of painted labels. Shape 390 uses DPR 2. This fixture is the isolated Canvas pipeline, not a full mounted map; it reuses the exact relevant renderer modules and synthetic styles, not the entire deployed style. Measured intervals are screenshots captured by headless Chromium, not monitor scanout, device FPS, panning input latency, or WebGL performance.

All timings in ms, median / p95. Screenshots with the same color-patch frame ID compare RGB within the same run order.

| Order | CSS width | Station records / % blank | Stock draw → candidate | Stock rAF → candidate | Stock capture → candidate | Matched captured pixels |
|:--|--:|:--|:--|:--|:--|--:|
| forward | 900 | 50 / 0% | 0.90/1.70 → 1.00/1.80 | 16.70/16.70 → 16.70/16.80 | 16.67/16.67 → 16.67/16.67 | 60 |
| forward | 900 | 200 / 0% | 3.10/5.00 → 2.55/4.40 | 16.70/16.80 → 16.70/16.70 | 16.67/16.67 → 16.67/16.67 | 60 |
| forward | 900 | 500 / 0% | 5.95/12.50 → 5.65/11.60 | 16.70/16.80 → 16.70/16.70 | 16.67/16.67 → 16.67/16.67 | 60 |
| forward | 900 | 500 / 85% | 3.20/4.60 → 2.75/5.10 | 16.70/16.80 → 16.70/16.80 | 16.67/16.67 → 16.67/16.67 | 60 |
| forward | 900 | 5000 / 0% | 44.80/80.60 → 36.35/53.20 | 50.00/100.00 → 50.00/66.70 | 50.00/100.00 → 50.00/66.66 | 60 |
| forward | 390 | 50 / 0% | 0.80/2.00 → 0.80/1.70 | 16.70/16.70 → 16.70/16.80 | 16.67/16.67 → 16.67/16.67 | 60 |
| forward | 390 | 200 / 0% | 2.20/4.00 → 2.05/4.80 | 16.70/16.70 → 16.70/16.80 | 16.67/16.67 → 16.67/16.67 | 60 |
| forward | 390 | 500 / 0% | 5.00/7.20 → 4.40/7.10 | 16.70/16.70 → 16.70/16.80 | 16.67/16.67 → 16.67/16.67 | 60 |
| forward | 390 | 500 / 85% | 3.15/4.20 → 2.40/4.00 | 16.70/16.80 → 16.70/16.70 | 16.67/16.67 → 16.67/16.67 | 60 |
| forward | 390 | 5000 / 0% | 40.45/73.30 → 31.50/51.10 | 50.00/83.40 → 50.00/66.70 | 50.00/83.33 → 50.00/66.66 | 60 |
| reverse | 900 | 50 / 0% | 1.00/2.50 → 0.80/1.70 | 16.70/16.80 → 16.70/16.70 | 16.67/16.67 → 16.67/16.67 | 60 |
| reverse | 900 | 200 / 0% | 2.50/3.70 → 2.45/4.60 | 16.70/16.70 → 16.70/16.80 | 16.67/16.67 → 16.67/16.67 | 60 |
| reverse | 900 | 500 / 0% | 5.30/9.10 → 4.65/6.70 | 16.70/16.80 → 16.70/16.80 | 16.67/16.67 → 16.67/16.67 | 59 |
| reverse | 900 | 500 / 85% | 3.40/4.80 → 2.50/4.10 | 16.70/16.70 → 16.70/16.70 | 16.67/16.67 → 16.67/16.67 | 60 |
| reverse | 900 | 5000 / 0% | 39.30/64.70 → 35.55/73.10 | 50.00/83.40 → 50.00/99.90 | 50.00/83.33 → 50.00/100.00 | 60 |
| reverse | 390 | 50 / 0% | 0.90/2.30 → 1.10/2.70 | 16.70/16.70 → 16.70/16.80 | 16.67/16.67 → 16.67/16.67 | 60 |
| reverse | 390 | 200 / 0% | 2.55/4.40 → 1.90/3.80 | 16.70/16.70 → 16.70/16.80 | 16.67/16.67 → 16.67/16.67 | 60 |
| reverse | 390 | 500 / 0% | 5.20/8.60 → 4.25/9.00 | 16.70/16.70 → 16.70/16.80 | 16.67/16.67 → 16.67/16.67 | 60 |
| reverse | 390 | 500 / 85% | 3.00/5.20 → 2.70/4.00 | 16.70/16.80 → 16.70/16.80 | 16.67/16.67 → 16.67/16.67 | 60 |
| reverse | 390 | 5000 / 0% | 38.10/62.20 → 34.95/71.70 | 50.00/83.40 → 50.00/83.30 | 50.00/83.33 → 50.00/83.33 | 60 |
| no-capture | 900 | 50 / 0% | 0.90/1.70 → 0.80/2.60 | 16.70/16.70 → 16.70/16.80 | n/a → n/a | 0 |
| no-capture | 900 | 200 / 0% | 2.30/4.10 → 2.00/3.20 | 16.70/16.80 → 16.70/16.70 | n/a → n/a | 0 |
| no-capture | 900 | 500 / 0% | 4.70/8.70 → 4.40/6.40 | 16.70/16.80 → 16.70/16.80 | n/a → n/a | 0 |
| no-capture | 900 | 500 / 85% | 2.80/4.10 → 2.00/2.60 | 16.70/16.80 → 16.70/16.70 | n/a → n/a | 0 |
| no-capture | 900 | 5000 / 0% | 42.30/74.90 → 30.60/46.00 | 50.00/100.00 → 33.40/50.10 | n/a → n/a | 0 |
| no-capture | 390 | 50 / 0% | 0.80/2.00 → 0.80/2.40 | 16.70/16.80 → 16.70/16.70 | n/a → n/a | 0 |
| no-capture | 390 | 200 / 0% | 2.40/3.40 → 2.10/4.30 | 16.70/16.80 → 16.70/16.80 | n/a → n/a | 0 |
| no-capture | 390 | 500 / 0% | 4.65/10.40 → 4.60/10.20 | 16.70/16.80 → 16.70/16.80 | n/a → n/a | 0 |
| no-capture | 390 | 500 / 85% | 3.00/4.30 → 2.20/2.80 | 16.70/16.70 → 16.70/16.80 | n/a → n/a | 0 |
| no-capture | 390 | 5000 / 0% | 38.60/71.20 → 29.20/40.10 | 50.00/83.40 → 50.00/50.10 | n/a → n/a | 0 |

Compared 1,199 matching frame IDs in screencast captures; all matched pixel-for-pixel. All phase pairs matched the painted layer counts on all 60 callback frames.
Replay using the linked 01:40 bundle and the matching repo checkout. Unpack this supplement into the rebuilt replay directory; run `bash replay.sh /path/to/chromium-headless-shell` with Playwright, esbuild, Python and Pillow. `decoded-captures.json` includes every measured draw/callback row and the sorted capture timestamps and pixel digests. `report.py` regenerates this table.

## Decision

The candidate lowered median synchronous draw time in all six 5,000-record shape/order pairs, including the no-capture run. The capture result did **not** consistently improve: desktop p95 was 100.00→66.66 ms in forward order and 83.33→100.00 ms in reverse order. Both orders and shapes were unchanged at 16.67 ms p95 for 50–500 records; occasional maximum intervals varied. The no-capture arm independently reduced desktop callback p95 from 100.0 to 50.1 ms in the stress case, but callback timing cannot establish delivered frames. The capture surface emitted one fewer marker in the reverse-order 900px/500-record candidate (59/60); the callback and draw counts still agree, so the cause was not determined and this test cannot classify it as a presentation drop. The crop sheet shows full-DPR PNG samples cropped for display, stock left and candidate right, dense desktop upper row and compact 200-record lower row.

Do not ship this as a frame-rate fix. Next, count records processed during real-style mounted pans using local, representative tiles and then test that observed density on a slower device/engine, with equal completed rail and station frames. Never probe public ORM for the measured workload.
