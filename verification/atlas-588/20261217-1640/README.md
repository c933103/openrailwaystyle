# Atlas #588 — partial admission without changing the cache budget

Dec 17 16:40 UTC. Exact main 0689d079c27b7d13c1b61e8f09c55327e0f439f9. The probe retains the dependency's native Point decoding, MVT feature sequence, layer properties, frame protection and 65,536-unit cache. It only changes the unit of admission from whole layers to contiguous feature batches; keys belong to an accepted tile object, never to bare coordinates. It assembles a transient result for each read, so fewer materialized geometries are not evidence of faster frames or lower heap.

## Node 24 replay, fixture rail layers only

| Camera sequence | Whole-layer decodes (features) | 16 per batch | 64 per batch | 256 per batch |
| --- | ---: | ---: | ---: | ---: |
| 40 steady pans at z13.1 | 40,418 | 29,810 | 30,395 | 30,434 |
| 40 steady pans at z12.95 | 120,720 | 83,904 | 85,152 | 90,144 |
| First unseen eastward view, settle and return | 7,344 | 7,399 | 7,396 | 7,436 |
| 12 rapid direction reversals | 17,824 | 14,832 | 14,993 | 15,008 |
| Fractional zoom, detail and back | 4,854 | 4,876 | 4,890 | 4,892 |

All 1,312 ordered tile-layer outputs matched the whole-layer arm in IDs, order, geometry and properties. All arms verified accepted payload replacement and stale tile reads after retirement. Largest admitted total observed: 65,530 units. At z12.95, 16-feature batches avoid 30.5% of feature decodes, but all the wins there come from the **first** of the two tiles; the second still decodes all 1,466 features per frame. First-time eastward transition and fractional/detail controls both regress slightly on feature counts. Smaller batches are not an unconditional advantage: admissions within one decoded source can occupy space the remaining view also needs.

**Do not ship based on this replay.** It does not run the mounted renderer, adjacent streams, actual admission competition with station/other layers, browser heap, network, or WebGL. The local Chromium executable could not open its required process socket on this run; no browser timings were recorded. Next, compare whole and chunked admission with every source visible in the mounted fixture. Include first-useful/settled frame, pan, rapid reversal, detail, per-source cache use, and actual browser heap, checking exact pixel and inspection equality. If gains remain, investigate retention keyed by the current visible working set to avoid order-dependent admission, rather than simply shipping a smaller chunk size. No production change or issue closure.

## Reproduce

Use untouched styles/flat-vector.mjs (Git blob e847c71945a39b3949bc82886872045f49f1d86e) and styles/flat-camera.mjs (1bab7c4b58f58bffac43eca3f9523a894a9b1c21) from the pinned commit. Copy these to a clean replay directory, apply admission-probe.diff with the second path as target, and install the same pinned @mapbox/vector-tile and pbf dependencies as the project. Reuse views.json.gz (SHA-256 4364792a04cb04415a103a4103414f47283a220182a78d7ffd3558787aa57c3f) from the [pinned earlier fixture](https://github.com/c933103/openrailwaystyle/tree/603b7a2070bcf19ce2ed5bdc65753ea1b96d760c/verification/atlas-588/20261217-0940). Tracks and stations derived from © OpenStreetMap contributors, ODbL. Run node replay-node.mjs. results.json.gz contains per-tile counts for each camera frame.
