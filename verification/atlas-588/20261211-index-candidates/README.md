# Railway Atlas #588 / #631: compare three remedies for cold Han indexing

**Decision:** Prefer the numeric in-memory cell key for the next implementation candidate. Do not ship either inline precomputed layout or start a Wasm port for this workload. The small JavaScript change removes a measured constructor cost while retaining the original spatial algorithm; a consistent first-paint benefit and physical Safari/mobile checks are still open.

Pinned production main 4f2e4803469d08ae243ed7f8ce6a6d08403d1764, readback live app SHA-256 9974ed1b19f4f486c75f064dc98b6dd8fd4db9bd669e9aab6c5429deae2fb096. See [preceding CPU attribution](https://github.com/c933103/openrailwaystyle/blob/e64f9fc0875e9be31a3f6f8fb66ab694f6d12765/verification/atlas-588/20261211-han-index/README.md). Chromium headless shell 156, Tokyo z15.15 Mercator, 960×640, DPR1; replayed pinned ODbL Geofabrik/OSM bytes locally, [attribution and fixture setup](https://github.com/c933103/openrailwaystyle/blob/4a6fe6bcab8bce0876b2d5a04c4217e555c80c5e/verification/atlas-588/20261211-full-app-tokyo/README.md). No benchmark against a public tile provider.

## Experimental variants and observations

**Baseline** makes coordinate-pair strings repeatedly while filling coastal-distance cells and when looking up an existing cell. **Numeric** makes an integer pair key (longitude-quarter-grid column × 2²⁰ + row) without changing the generated cells, candidates, coordinate/border calculations, or query precedence. Both coordinates are integral after flooring; the row variation across the indexed and query domain is substantially less than the stride, and keys fit exact JS integers. This is not a Tokyo special case. **Prebuilt** replaces original construction with a build-time compressed-sparse-row table, packed as base64 words; **compact** delta/varint-codes offsets, cells, per-cell segment IDs and geometry. Neither prebuilt variant downloads anything separately: its bytes count in the cold JS path.

| Approach | Label JS raw / gzip-9 bytes | Tokyo cold Han index, Canvas | Tokyo cold Han index, WebGL | Warm scattered 24,000 lookup medians, Node |
|---|---:|---:|---:|---:|
| baseline | 407,508 / 153,371 | 61.4–77.7 ms | 55.1–76.2 ms | 44.7–46.2 ms |
| numeric key | 407,520 / 153,380 | 36.8–43.9 ms | 36.3–37.2 ms | 26.8–42.9 ms |
| prebuilt words | 4,195,596 / 993,259 | 25.0–26.0 ms | 33.4–44.8 ms | 58.5–60.2 ms |
| prebuilt deltas | 1,257,587 / 449,392 | 25.2–28.8 ms | 26.5–27.8 ms | 60.7–65.3 ms |

The cold protocol runs twice per renderer/arm (16 total). First six arm blocks are control, numeric, prebuilt, prebuilt, numeric, control; compact runs in separate, later matched-content blocks, not an interleaved causal first-paint estimate. Every cold block served 40 identical requests (URL + payload-size multiset), 272,358 fixture bytes. Station witness similarity was 1.000 and rail 0.983 Canvas / 0.979 WebGL. Numeric removes a separately measured ~18–41 ms of constructor time by renderer for +9 gzip bytes. It did **not** consistently move Chromium's first combined frame earlier. Compact packing cuts prebuilt transfer but adds 296,021 gzip bytes over the old bundle (~237 ms at 10 Mbit/s, ignoring other costs). These are file-size simulations, not measured production network delays. Both prebuilt variants also slowed the regional and warm randomized lookup workload; this does not establish that every prebuilt or sharded index will be worse.

All variants match **111,558 classification checks** over 55,779 polar/edge/coastal/wrap/near-geometry/global and regional points and **42 existing names/provider checks** per variant. Node warm workloads used independent processes with equal results; medians exclude iteration zero. Numeric's tight Tokyo workload overlaps baseline (~2.3–2.5 ms/800), and HK/TW ranges overlap; this does not establish an across-device speedup.

In eight Chromium motion runs (numeric and control × modes × two), inspection identified the same Tokyo station. Settled fractional/threshold/unseen/exact-return rail/station counts match in each mode, with 0/12/30/0 provider requests after cold. Canvas phase counts/payloads matched. WebGL's intermediate drag views were not identical: an 8-tile read cluster shifted between drag-return and fast reversal, and interim queried counts varied. Individual rAF gaps also vary substantially, e.g. Canvas 216.7 ms threshold in one numeric run and 66.7 ms in the other. These are diagnostic timings, not proof of no interaction regressions or evidence from physical Safari. Do not promote a build on these results alone.

## Replay and recapture

```sh
sha256sum -c inputs.sha256
tar -xJf inputs.tar.xz
for d in frozen/paired/*; do python supply.py "$d" frozen/controls > "$d/supply.json"; done
python check-cold.py frozen > cold-replay.json
cmp cold-summary.json cold-replay.json
python summarize-motion.py frozen/motion > motion-replay.json
cmp motion-summary.json motion-replay.json
```

The archive retains projected cold trace events (frame pixels, request IDs, navigation), motion witnesses with raw sample digests, and relevant application marks; no browser profile or unrelated requests. For recapture make throwaway copies of the pinned tree with repository JS dependencies. Apply instrumentation.patch, run instrument-pool.py on styles/request-pool.mjs, and build the browser instruments as described in the preceding evidence. For each variant run configure-variants.py CHECKOUT VARIANT then mark-index.py CHECKOUT/styles/han-region.mjs. For prebuilt run build-exact-han-index.mjs with original styles/han-region-data.mjs and output to CHECKOUT/styles/han-region-prebuilt.mjs. For compact copy prebuilt, use compact-runtime.patch on styles/han-region.mjs and regenerate packed data via build-compact-index.mjs. Use repository esbuild settings (ESM, browser, es2022, minify, legal comments eof; __ATLAS_BUILD_INFO__={"version":"diagnostic","commit":"4f2e4803469d08ae243ed7f8ce6a6d08403d1764","sourceUrl":""}). atlas-tokyo-supply.local.mjs runs the instrumented copies on fixture data; set ATLAS_TRACE=1 ATLAS_MODES=canvas,webgl ATLAS_DRAIN_MS=900 ATLAS_COLD_ONLY=1 for the table; omit cold-only and use drain 300 for motion. check-han-parity.mjs takes original and candidate styles paths; measure-warm-han.mjs takes one path. No release, hold, schedule or production changes.

The Firefox Canvas comparison did not start: the browser could not open its transient test profile in two local attempts. Earlier baseline Firefox evidence is not candidate coverage. Native Safari and Firefox candidate acceptance stay open.
