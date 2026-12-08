# #588: first observed rail frame after a held startup response

## Scope and controlled inputs

Fixture-only, Chromium 158.0.8127.0 on Linux with SwiftShader; DPR 1 and reduced motion. Real packaged Atlas application at z16 and a single synthetic main-line rail segment; plain background, relief, names, stations, track counts and other overlays disabled except the fixture's active signal source. Same URL/settings, 1,024 × 720 and 450 × 800, WebGL and Canvas. No public provider tile requests. Holds affect only the canonical target; confirm the no-rail state before release, and separately count requests, record the first renderer observation and inspect the presented canvas image for rail-colored pixels. Page routing is used intentionally: these are fresh synthetic navigation trials, **not** HTTP-cache or installed PWA measurements.

- Baseline: local live-version app `20261207-live-tile-demand-1`, atlas.5 asset SHA-256 `d8680fdaa15e2ed5345d3f913612ff4122b64d2a0487ef7175f137741c10018c`.
- Candidate: #611 `3a2a9bd71c15428a25de76a6db600f7b0f5c1d8a`, app `20261207-canonical-tile-handoff-1`, atlas.6 SHA-256 `8ec05e0482b754be105a5fecc95c95db56c0d9db77f1c72ad56ae351f3bc7d70`. Different from the published app at the time of this check.
- Observation for WebGL: first render callback after release where the queried track feature has the known fixture identity; for Canvas: first matching rail stroke after release. The screenshot is a separate post-observation paint check, not a timestamped proof of the exact first displayed frame. The release clock includes the harness' response delivery scheduling; these are comparative samples and not production performance or acceptance budgets.

## Initial matrix (3 fresh trials per cell and build)

| View | Renderer | Baseline min/median/max (ms) | Candidate min/median/max (ms) | Baseline and candidate rail pixels after paint |
|---|---|---:|---:|---:|
| 1,024 × 720 | WebGL | 75.3 / 83.1 / 102.5 | 80.4 / 98.8 / 102.9 | 624 |
| 1,024 × 720 | Canvas | 17.8 / 28.4 / 28.8 | 18.2 / 28.0 / 31.2 | 622 |
| 450 × 800 | WebGL | 58.6 / 70.6 / 86.5 | 69.1 / 85.0 / 110.8 | 532 |
| 450 × 800 | Canvas | 23.7 / 24.1 / 29.5 | 23.3 / 23.4 / 26.8 | 530 |

Every trial recorded just one start and finish for the held rail tile. The desktop made 18 fixture provider requests and the phone-size viewport made six in every trial; this count includes the fixed synthetic source, not all page traffic. Before release the WebGL app was marked ready in every trial while the rail was absent. That DOM flag is an initialization marker, not the user-visible first-rail milestone. Both renderers painted the held rail after release; the per-renderer, per-viewport post-release rail pixel counts were unchanged. First callback timings are sampled, so do not rank renderers based on the differently instrumented hooks. Initial candidate WebGL medians were higher by 15.7 ms desktop and 14.4 ms phone-scale; this is reported, not treated as a verified regression or a speedup.

## Repeat

From the repository root, build the desired fixture-only package with `npm run build`. Use Node with project browser dependencies and Python Pillow, then run `CHROMIUM_EXECUTABLE=/path/to/chromium STARTUP_REPEATS=3 node scripts/check-atlas-first-rail-frame-browser.mjs`. Set `ATLAS_STARTUP_STYLES` to a local alternative packaged style root and `ATLAS_STARTUP_OUTPUT` for a separate JSON result. Never provide a public provider or site URL: the measurement uses the loopback preview and inert provider responses.

Still open: compare cold/warm/PWA; include station detail, settled frame, resumed rapid input and real-device/runtime evidence. This report is not a deploy, a rollback or closure of #588.

## Run-order follow-up (same fixture; baseline → candidate → candidate → baseline)

Each of the four batches ran one fresh trial per view and renderer. Median times in ms (two per build and view):

| View | Renderer | Baseline | Candidate |
|---|---|---:|---:|
| 1,024 × 720 | WebGL | 99.4 | 105.7 |
| 1,024 × 720 | Canvas | 28.0 | 26.1 |
| 450 × 800 | WebGL | 72.4 | 83.9 |
| 450 × 800 | Canvas | 23.2 | 28.8 |

All 16 run-order trials again had one target start and finish, no rail before release and the same per-renderer/viewport rail-pixel counts. The WebGL candidate is directionally slower in both groups, by 6–12 ms with ordering changed versus 14–16 ms initially; the intervals overlap and the fixture cannot attribute this to transfer, CPU decode, scheduling or GPU presentation. This is an actionable measurement lead, not grounds to suppress the observed delta or assert a release regression. Next compare an otherwise identical #611 build with only the native provider handoff changes toggled, record actual response completion/worker decode/render boundaries, then run enough alternating trials to estimate spread. Do not use the initial matrix alone as an overhead verdict.

Raw receipts: [initial baseline](first-rail-frame-20261208-baseline.json), [initial candidate](first-rail-frame-20261208-candidate.json), [run-order follow-up](first-rail-frame-20261208-order-balanced.json). The initial candidate used the loopback server's default local root; the override option was added for the baseline and follow-up runs without changing their app settings.
