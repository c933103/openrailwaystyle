# #588 — central Tokyo Canvas density and motion replay, 2026-12-17 06:40 UTC

**Scope:** Is the Mongolia trace (<253 label-record visits per frame) a sufficient stress test for the Canvas label optimization? Does the existing optimization improve settled motion on denser geography while preserving output?

* Exact baseline source: `0689d079c27b7d13c1b61e8f09c55327e0f439f9`. Candidate is the previously studied scratch-only `both.diff` (short-circuit absent secondary label expression; avoid one candidate-array allocation). No production source, issue state, provider policy or Work branch changed.
* Geography is [the immutable Tokyo pilot](https://github.com/c933103/openrailwaystyle/tree/eac652ad7aa852ef391da6dee3fd73186d541ba4/pilot-data/tokyo), Geofabrik Kantō OSM 2026-12-01, © OpenStreetMap contributors, ODbL. Parent PBF SHA-256 `9de3759cd783c3651f52db2dcce5eaaa71f862aeb3545c8f062206dd1565eba3`. Download station and rail assets from the pinned directory, rename to `stations.pmtiles` and `tracks.pmtiles`; `tile.cjs` checks both archive digests.
* Chromium Headless Shell 156.0.8078.79 on the same host. Tokyo Station and Shinjuku areas, desktop 900×640 DPR1 and a 390×660 DPR2 phone-shaped viewport; only the phone shape was CDP-throttled 4× for timing. 28 selected Canvas layers. Seven poses per area and size: cold 13.1, pan, return, z13.55, integer threshold z12.95, detail z15.1 and return.
* Mounted real Canvas rendering code, with Playwright returning exact archived z/x/y vector tile bodies on a loopback HTTP route. No public ORM calls or other browser network. This does not measure PMTiles browser range requests, deployment, full application, WebGL, real phone hardware, or compositor FPS.
* Correctness: 28/28 station/rail/name cases agreed on pixel SHA-256, pass/draw counters, and fixture tile request/body logs across both implementations. The returned pose reproduced the original pixels. Panning and zooming were included; the same-grid fractional zoom made no fixture reads in all four stock views. At east/desktop/12.95: **3,224 label-record visits** (not unique stations), **111 candidates**, **74 name draws**, **400 marker draws**, **5,982 rail geometry draws**. Mongolia's previous observed maximum was 252 visits.
* Motion: fresh forward and reverse arm orders, two fixed phase grids, 46 deterministic tiny pan steps per phase, six discarded warm-up steps, 40 measured synchronous frame callbacks per arm, and three intermediate pixel comparisons per phase. Motion freezes fixture content; no new reads allowed during measured pans. `cpuMs` is synchronous callback wall duration (not process CPU time); `intervalMs` is rAF cadence before composition. Only three rAF intervals following pixel SHA reads excluded per phase. `summary.json` contains medians and nearest-rank p95.

## Replay

Extract `replay.tar.gz` and prepare baseline checkout, two checked PMTiles archives, Chromium, Bash, Python, Git, Node, and matching npm deps: `playwright@1.64.1 esbuild@0.28.2 pmtiles@4.2.1 @mapbox/vector-tile@1.3.1 pbf@3.3.0 @maplibre/maplibre-gl-style-spec@23.1.0`. Use the same system fonts for cross-host pixel comparison; within-arm pixel parity is the acceptance test. In the extracted folder set up `node_modules`, then run:

```sh
bash replay.sh /path/to/baseline-checkout /path/to/archives /path/to/chromium
```

## Timing result

Both orders passed all parity checks (1,280 synchronous callback samples and 48 paired intermediate pixel hashes). The candidate is not a general performance fix:

| Integer threshold | Baseline → candidate synchronous median, forward | Reverse |
|---|---:|---:|
| Tokyo Station, desktop | 45.55 → 42.20 ms | 44.30 → 44.15 ms |
| Shinjuku, desktop | 24.50 → 21.60 ms | 25.70 → 22.30 ms |
| Tokyo Station, throttled phone shape | 113.95 → 112.55 ms | 124.15 → 98.55 ms |
| Shinjuku, throttled phone shape | 104.15 → 124.55 ms | 114.45 → 123.95 ms |

In the last case the p95 rAF interval worsened in forward order (183.4 → 266.6 ms) but was effectively unchanged in reverse (233.4 → 233.3 ms); this is not a demonstrated presentation-rate regression. Next isolate label processing vs geometry preparation/draw cost at the same two integer-threshold workloads before choosing an optimization or WebAssembly. Then test native phone and WebGL end-to-end, including compositor frame presentation, alongside pixel and interaction parity. #588 stays open.
