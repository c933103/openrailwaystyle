# WebGL detail stall follow-through: full style serialization on hot paths

The [paired exact and observer-ablation traces](../20261208-detail-trace/README.md) isolated a repeated resize, but removing it did not reliably reduce the frame gap. Two subsequent desktop CDP CPU profiles showed the largest recurring JS samples in the deep-clone helper of the pinned MapLibre bundle, repeatedly under style serialization called by `applyRailReferenceState`. Other style reads came from the availability census and station paint on zoom. The guarded synthetic browser used the exact app on main at `770f83db469860d5bb7848090daf2e8bca233d80`. On OpenRailwayMap provider notices, only neutral reference-layer IDs and live visibility policy are needed; a copy of unrelated styles, source definitions, filters and paints does not contribute to that decision.

A paired fixture with the same tracing wrapper and same camera action compared the original and candidate behavior. Each viewport had a fresh warm browser history for each run. A patched app accesses ordered IDs and only the live selected layer; it does not skip a legitimate renderer resize, disable a callback, or cache a stale layer list.

| Warm detail+1 after matching pan and zoom | Original full-style reads | Candidate full-style reads | Largest sampled rAF gap |
| --- | ---: | ---: | ---: |
| 1024×720 | 131 (127 reference, 3 census, 1 station) | 0 | 100.1 → 33.3 ms |
| 390×700 | 79 (75 reference, 3 census, 1 station) | 0 | 83.4 → 33.3 ms |

Both pairs preserved the same layer visibility, camera/backing dimensions, rail-area raster hash and cache-hit counts (64/32); zero provider tile transfers. One pair per viewport is evidence of less work in this fixture, not a benchmark for a phone/GPU. The diagnostic slice is one user movement; it does not cover all style reads elsewhere, full station/platform parity, hardware, or a deployed fix.

[Structured metrics](live-style-paired.json); runner `measure-atlas-detail-style-reads.mjs`. Run it in the exact checkout, with `CHROMIUM_EXECUTABLE`, `ATLAS_NATIVE_RENDERERS=webgl`, `ATLAS_NATIVE_VIEWS=1024x720,390x700`, `ATLAS_MOTION_THRESHOLD=1`, `ATLAS_MOTION_NET=1`, and distinct output paths. Set `ATLAS_NATIVE_STYLES` to the isolated candidate assets for the second run. Both use only the fixture server. Base/candidate app logic was compared before the coordinated string-only asset-version update; the versioned candidate is subject to separate build and fixture runs.
