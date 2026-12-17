# #588 Canvas decoded-layer budget memory audit (2026-12-17, 10:40 UTC)

This evidence-only check extends the [09:40 replay](https://github.com/c933103/openrailwaystyle/tree/603b7a2070bcf19ce2ed5bdc65753ea1b96d760c/verification/atlas-588/20261217-0940) with heap measurements. It does not add a cache setting or change the product. Run the same synthetic corridor and saved protobuf fixture SHA-256 `4364792a04cb04415a103a4103414f47283a220182a78d7ffd3558787aa57c3f` from the previous replay, pinned to main `0689d079c27b7d13c1b61e8f09c55327e0f439f9`. The two pertinent served modules were fetched separately and checked against the uninstrumented cache code: flat-vector git blob `e847c71945a39b3949bc82886872045f49f1d86e`; flat-source-loader git blob `84d2cc5b9d9a3f1ac278c811d0629964587e2547`. The test app is not the production app.
Fixture: ODbL data © OpenStreetMap contributors. No public OpenRailwayMap requests.


Apply `add-heap.py` to a copy of the 09:40 harness, then rebuild with `node_modules/.bin/esbuild check.mjs --bundle --format=iife --outfile=check.js`. Use Chromium headless shell 156.0.8078.79, 390×660 CSS px, DPR 2 and CDP 4× CPU throttling. Run `REPLAY=1 THROTTLE=1 BIG=0 node run.cjs <chromium-headless-shell>`, then two runs with BIG=1 and a final BIG=0, each a separate browser process. Route all transfers from the local fixture, abort unexpected requests. `summarize-heap.py` checks settled output, motion samples, transfers, and visible feature counts across runs. `exact-cache-replay.mjs` is a separate compact regression reproducer for the uninstrumented current helper (save it alongside the baseline module as live-flat-vector.mjs, with the repository's regular dependencies installed).

A 4× budget is a diagnostic. Heap JS observations are sampled in frame callbacks and can miss peaks; CDP post-GC mounted/unmounted buckets are retention checks, not OS RSS/GPU memory. The instrumentation retains counters and recorded requests, identical in both settings. No conclusion about physical handset memory, simultaneous pan/zoom draws with changing coordinates, or WebGL.

## Result

Actual start 10:40:00 UTC. Across two independent runs per arm,
forced-GC mounted JavaScript used heap was 4.082 MB at 65,536 units
and 5.197–5.204 MB at 262,144 units (+1.115–1.122 MB, about +27.4%).
After unmount and GC the two settings were within 0.025 MB (3.28–3.31 MB total).
The maximum sampled JS heap during steady z13.1 motion fell from 63.27–63.31 MB
to 33.54–35.54 MB, but z12.95 was not repeatable in that direction:
57.13–67.30 MB at default vs 62.72–94.86 MB at the larger setting.
These are sample maxima (decimal MB), not true peaks or a promise about GC.

At z13.1 median draw callback improved from 64.30–68.40 to 40.40–42.55 ms;
at z12.95 from 113.95–114.35 to 69.85 ms in both larger-budget runs.
All 7 settled hashes and 6 sampled moving hashes were exact across all runs;
settled feature counts and fixture transfers also matched. Default repeated
rail decoding was 120 protected-admission misses at z13.1 and 80 oversize
misses at z12.95 per run; both disappear at the larger diagnostic budget.

The current helper also independently reproduces an admission penalty:
two 12-unit layers each fit alone under a 20-unit limit, but on A→B→B→B,
B is decoded twice; on A→B→A→B B is decoded on every visit. This does not
prove that removing protection improves actual pan/return. Separate
oversize representation from viewport admission; measure rapid, real
workset transitions, same-coordinate changed data, and long-session memory
before considering a policy change. Re-evaluate WebGL parity independently.
No production change.
