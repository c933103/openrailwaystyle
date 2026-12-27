# #588 / #631 — prepare feature-independent Canvas paint once per tile/frame

Base exact main f9a9de437fdd5f88cdbb8b872ddb6232ca5fd731, all 1,196 tracked Git blobs independently checked after correcting six stale workflow/document files. Candidate Q is the exact three-file patch, checked with git apply --check against that base. Renderer uses the existing MapLibre style-spec classifications, not feature/tag-specific logic. Fixed constant/camera paint is lazily evaluated on the first accepted feature, bound to current frame and canonical tile. Source/composite expressions, feature-state, filters, camera/style zoom, ordering, dash and station paint mutation semantics remain per feature. Original query resolver stays unchanged; no WebGL code changes or cross-frame cache. P spread-based representation is a rejected alternative; Q preserves original property insertion order and returns new paint objects.

Actual proof: 11,750 current layer property cases, 2,776 accepted, exact old resolver parity; three new tests pass on candidates and fail on old source (missing prepare). 15 focused tests each and 390 related Q tests with the repository's VM-modules flag passed. An attempted full suite was stopped: environment lacked admin backend dotenv/git diagnostic checkout, stale workflow caused two failures before exact source sync; the unflagged related test invocation had VM-module failures. Corrected exact related run passed. Do not represent the full CI suite as passed.

Native Chromium 158 / Firefox 144 same pinned first-party b0bbe9ea2e5243c366465d72 fixture, 412x732 DPR2, actual HTTP tile identities. Five completed trials, each five compressed rail responses totaling 1,501,681 bytes; 240 matched timed frames, zero rejects. All 15 stable A/candidate/A pixel hashes and semantic feature/layer draw counts match. 756 synthetic native paint/pixel/count comparisons (189 each engine/variant) zero failures. Q actual inspection hook probes returned no positive hits at these overview coordinates; positive query semantics covered by existing tests, not asserted from the empty native probe. Initial P Firefox run overlapped another benchmark/full test, and its final counter-enabled source was rebuilt after initial run; do not treat as isolated speed evidence. P serial contrast mixed. Q serial contrast uses stable property order; lightweight local microbenchmark briefly overlapped Q Firefox startup. Timing is local software-backed, not physical-device or hardware GPU proof.

Instrumented counted frames: home/rotated 288,792 invariant evaluations to 80, 36,099 accepted and dynamic evaluations unchanged; away 208,272 to 32, 26,034 accepted and dynamic unchanged. The isolated Node evaluator microbenchmark verifies every one of 91,910 feature/layer combinations, 36,099 accepted, matched paint and checksum; median 84.78ms native vs 70.49 P and 74.50 Q (12 paired/interleaved samples per arm); these are evaluator-only times, not browser frame savings.

Q six native view medians all directionally better, modest and not every pair faster. Candidate qualifies for independent PR review, not production acceptance or deployment. Recheck full CI, current main/rebase and actual affected user-facing paths before promotion. Physical mobile and actual old/new pan/zoom remain needed. Do not claim #588 resolved.

| Browser / run | View | A−candidate median paired ms | Faster / 8 |
|---|---|---:|---:|
| firefox-canvas-style-Q (Q) | home0 | 19.50 | 5 |
| firefox-canvas-style-Q (Q) | away | 4.50 | 5 |
| firefox-canvas-style-Q (Q) | rotated | 13.00 | 6 |
| firefox-canvas-style-serial (P) | home0 | -11.50 | 3 |
| firefox-canvas-style-serial (P) | away | -14.00 | 3 |
| firefox-canvas-style-serial (P) | rotated | 21.00 | 5 |
| firefox-canvas-style (P) | home0 | 122.00 | 6 |
| firefox-canvas-style (P) | away | 39.50 | 5 |
| firefox-canvas-style (P) | rotated | 85.00 | 6 |
| native-canvas-style-Q (Q) | home0 | 2.85 | 5 |
| native-canvas-style-Q (Q) | away | 14.85 | 5 |
| native-canvas-style-Q (Q) | rotated | 6.30 | 6 |
| native-canvas-style-serial (P) | home0 | 8.05 | 4 |
| native-canvas-style-serial (P) | away | -18.90 | 2 |
| native-canvas-style-serial (P) | rotated | 15.95 | 6 |
