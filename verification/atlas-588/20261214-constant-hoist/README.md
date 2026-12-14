# Canvas constant style experiment (#588)

This is evidence only, with no production source, PR, release or deployment
change. Main stayed at 6df8fb9a79712406df0596009170990e20539b74; the target
was draft #635 head 2ce86c4da568b7826a66336d07b0902bd07bea60. Its exact
label and frame source blobs were verified as
330f16948856bbf245571aacb815074833b3c4b4 and
f36974c72c26215b80f7ee7618551264799a99da. Rebuilt exact bundle SHA-256
efcd5928ebb4264588d71b501f72a039ccaaa5d774663d33414416b9641f5257.
Diagnostic arm SHA-256
f9fa9924c80f2c8ae6f69886b24dfc140fa06b0f7e9843ffa444b112192a43ff.

Hypothesis: resolving a layer's normalized static entries once would
remove repeated work without retaining per-feature values. This probe
hoists constants only for ordinary point text without icons/badges. It
materializes a fresh paint object and evaluates source, camera, composite
and feature-state operands each time. Geometry/filter, projection,
fonts, layout, collision, ownership, and hit handling are unchanged.
The ordinary station layers contain 349/493 constant operands (29
layers), and other eligible layers 250/272 (16 layers). These are
counts of entries, not percentages of runtime.
The fixture contract compares 1,290 synthetic contexts (840 non-null
resolves) and 1,827 calls across all 87 supported world symbol layers
(100 passed their filters and emitted labels), including zoom, legacy
tokens, current language, feature state, wrapping and cull/return.
It does not establish font swaps or eviction correctness. Both compilers
also produced the same schema fallbacks for incomplete synthetic geometry.
An initial differently pinned staged source did not match the expected
baseline artifact and pixel controls; all those samples were excluded.

## Replay

Use the exact draft source and the prepared local preview/assets and
locked dependencies from the preceding style-reuse evidence. Invoke
`bash prepare.sh NEW_OUTPUT PREPARED_PREVIEW EXACT_DRAFT_SOURCE`, then
from the resulting folder run `bash replay.sh CHROMIUM FIREFOX`, followed
by `ATLAS_ORDER='hoist-b exact-b' bash replay.sh CHROMIUM FIREFOX`. Run
`node summarize.mjs > result.json`. The only network fixture is local,
with both higher-detail responses held; browser version, density and
timings are in the raw traces. Chromium 156.0.8078.4 used 4× CDP CPU
throttling; Firefox 157 ran without throttling. Both use a 480×824
CSS-pixel viewport; neither is an on-device measurement.
The callback duration, rAF interval, and post-requested-GC heap snapshot
measure different things. No extrapolation across engines.

For evidence-only restore, verify the archive SHA printed below, unpack
the raw JSON beside contract.json and summarize.mjs, and regenerate
result.json. Browser-run correctness is equal pending return RGBA, count,
and target positions within each engine×density; it is not a claim
that intermediate pixels during continuous zoom or live provider maps
would match. No public ORM request or benchmark.

## Actual fixed-zoom result

All 16 cases returned matching full RGBA within engine/density, and both
target labels were painted on all 576 pending draw callbacks. The
ranges are two run-specific statistics per arm, not confidence intervals.

| Fixture | Callback median exact → hoist (ms) | Callback p95 exact → hoist (ms) |
|---|---:|---:|
| Chromium 4×, 192 | 17.6–21.3 → 15.6–16.8 | 21.8–35.2 → 23.5–24.8 |
| Chromium 4×, 768 | 59.1–63.3 → 61.2–69.8 | 91.8–96.7 → 84.7–141 |
| Firefox native, 192 | 6–7 → 6–6 | 8–9 → 9–13 |
| Firefox native, 768 | 19–19 → 18–21 | 38–42 → 26–45 |

Chromium pending used heap after requested GC: +20–71 KiB at 192 and
+1–40 KiB at 768 when comparing the observed ranges, not exact allocation
cost. This probe did not reproduce the previous whole-result cache's
~1 MiB retained dense delta, but it did not solve the dense stalls either.
Reject as a general performance fix. Next split the remaining nonconstant
label resolver vs projection/collision work with no change in actual
admission, and check why the earlier large candidate batch scales before
adding more caches.

Fixed-zoom trace SHA-256: `f84a2ff17b75eeeda6d38b2057a1594acd8be7a3e5075fb9a8bba297ca549565`.

Four additional toolbar runs (192 synthetic stations) used the saved
Canvas view rather than the empty URL fragment. The two arms matched
all sampled stages at 10.3 → 11.3 → 10.3 in both engines, including
RGBA, rendered names and positions. One target was absent at 11.3 in the
Chromium fixture on both arms. The Chromium baseline's return RGBA
differed from its own starting RGBA, reproduced by the new arm; this
does not resolve the distinct pre-existing zoom-return presentation issue.
Firefox round-trip RGBA returned exactly. Preserved in zoom-result.json
and zoom-traces.json. Re-run with the same replay environment and
192 density, substituting zoom-rgba-fixture.mjs for the fixed-zoom
fixture and using exact.js / hoist.js once per engine.
