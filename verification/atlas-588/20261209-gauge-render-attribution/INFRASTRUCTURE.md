# Infrastructure-mode qualification of the Canvas paint-cache prototype

Scope: #588 diagnostic, not an implementation or deployment. Uses the old painter from `f4c32aafb92863ee1146a2b14b2dfeec7d3f48ae` and the unchanged prototype from the adjacent Gauge evidence archive. Eight sequential native Firefox 157 runs on loopback, synthetic dense vector tiles, infrastructure mode, Canvas, DPR 1, service workers blocked, rapid west pan/return into an unseen east tile. Each zoom alternates old/new/new/old. At z16.2 the viewport and motion are scaled together to keep approximately the same geographical footprint: the unscaled gesture did not enter the same east tile and was rejected, not counted. Provider calls remain local.

| Zoom | Same final layer/tile passes | Final line evaluations old → prototype | Return frame paint median, old vs prototype | Return rAF p95, old vs prototype |
| --- | ---: | ---: | --- | --- |
| 16 | 194 | 47,245 → 42,907 (-9.2%) | 61–72 vs 73–78 ms | 83.76–99.98 vs 100.00–116.46 ms |
| 16.2 | 194 | 47,245 → 42,907 (-9.2%) | 70.5–79 vs 75–78.5 ms | 100.12–117.08 vs 100.00–100.40 ms |

Same final camera and exact rail-area pixel SHA-256 within each zoom, exactly 338,558 synthetic fixture response bytes, and physically closed obsolete west socket in all eight observations. Per-run frame counts differ, so the whole-return timing distributions are evidence against assuming a universal improvement, not a controlled per-frame slowdown percentage. The final observed synchronous frame was 73/82 ms old vs 83/83 at z16 and 71/90 ms old vs 68/75 at z16.2. No proof of user-visible smoothness improvement, real device performance, or WebGL parity.

A separate Node 24.22.3 forced-GC probe keeps 32,768 decoded-feature stand-ins alive, sweeps 96 moving 16,384-feature frames after 20 warm draws, and compares identical checksummed output. The isolated 8,192-entry cache retained about 1.6 MB through the sweep, mostly released when the next empty frame retired the previous generation. It is a probe of the cache alone, not browser total memory. See full receipts, fixture script, and isolated probe in `atlas-infrastructure-retention.tar.gz` (SHA-256 `6637b68b3fa320796ec6f096cb470aecd89f13ad33469542d08b6cb39198e46b`).

Do not promote this broad cache to production based on expression counts. Next derive savings by compiled layer and lifetime and measure admission/lookup overhead in the same frame, or move on if that cannot demonstrate a net user-visible reduction. Do not hardcode an exception by map mode or location.