# #588 / #631: native Canvas offscreen-ink admission contrast (2026-12-27 20:40 UTC)

Base main f9a9de437fdd5f88cdbb8b872ddb6232ca5fd731, untruncated remote tree: 1,065 tracked scripts/styles/tests/package/.npmrc blobs verified. Diagnostic changes are limited to flat-frame, flat-mount and flat-vector; the final H instrumented copies and corresponding exact main files are archived, earlier F/G binaries were not retained independently. Build is local and instrumented, not deployed. Chromium 158 / Firefox 144, 412×732 DPR2, same b0bbe9ea2e5243c366465d72 generation (manifest/index/acceptance and compressed tile identities checked); external providers blocked, no public ORM benchmark. H serial repeats ran Chromium then Firefox without overlapping benchmark processes.

A baseline submits each feature's stroke; F projects first then checks padded projected feature bounding box against the tile/viewport rectangle; G uses inverse camera footprint and common outside half-plane in tile coordinates before projection; H moves context/compositing checks out of the per-feature loop. These are diagnostic only: accepted feature counts, layer membership, legend checks and hit-test geometry must remain independent of native stroke submission. Padded rejection bounds include gap, offset, miter/cap, and antialias allowance. Includes rotated fractional zoom and synthetic near-edge/closed/gap/offset/dash/multipart controls at DPR1/2/3 and three bearings. All current synthetic cases preserve exact image pixels and counts; this does not establish complete cross-device correctness. No WebGL code changed.

Home 36,099 strokes -> 24,687; away 26,034 -> 13,319; rotated 36,099 -> 26,173. The avoided submissions are real, but per-feature checks cost CPU. Positive paired delta below means candidate faster. Timings include instrumented frame rendering, not a hardware GPU benchmark.

| Engine/run | View | Median paired A−candidate ms | Candidate faster / 8 |
|---|---|---:|---:|
| firefox-canvas-cull (F) | home0 | 37.00 | 5 |
| firefox-canvas-cull (F) | away | 9.50 | 6 |
| firefox-canvas-cullG (G) | home0 | -19.50 | 2 |
| firefox-canvas-cullG (G) | away | -7.00 | 3 |
| firefox-canvas-cullH-serial (H) | home0 | 11.00 | 6 |
| firefox-canvas-cullH-serial (H) | away | 1.50 | 4 |
| firefox-canvas-cullH-serial (H) | rotated | 14.50 | 6 |
| firefox-canvas-cullH (H) | home0 | 16.50 | 4 |
| firefox-canvas-cullH (H) | away | 27.00 | 7 |
| firefox-canvas-cullH (H) | rotated | 0.50 | 4 |
| native-canvas-cull (F) | home0 | -32.65 | 2 |
| native-canvas-cull (F) | away | -13.65 | 2 |
| native-canvas-cullG (G) | home0 | -31.60 | 1 |
| native-canvas-cullG (G) | away | -11.25 | 2 |
| native-canvas-cullH-serial (H) | home0 | 10.20 | 4 |
| native-canvas-cullH-serial (H) | away | -11.25 | 4 |
| native-canvas-cullH-serial (H) | rotated | 13.15 | 4 |
| native-canvas-cullH (H) | home0 | -15.30 | 3 |
| native-canvas-cullH (H) | away | 9.45 | 5 |
| native-canvas-cullH (H) | rotated | 12.15 | 4 |

320 matched sampled frames, 0 rejected; 20/20 stable before/candidate/after pixel hashes equal. Eight actual browser trials each transferred five identical first-party tile responses totaling 1,501,681 bytes. Synthetic controls: 144 cases per engine, three candidate arms each; zero pixel/count failures across 864 comparisons. All 17 focused native source tests pass. No qualified cross-engine performance gain; **do not promote**. Next isolate repeated style expression work: current 220 line layers have 1,662 constant, 123 camera, 133 source and 62 composite paint/layout expressions; the two infrastructure-reference line layers each have eight frame-invariant (constant/camera) properties out of nine. Try exact per-frame preparation only, retaining per-feature filter/state/canonical data, regressions and query/legend semantics.
