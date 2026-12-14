# Canvas label resolver reuse (investigation for #588)

Pinned #635 draft `2ce86c4da568b7826a66336d07b0902bd07bea60`, not the deployed
main `6df8fb9a79712406df0596009170990e20539b74`. The old browser bundle rebuilt
byte-identically (SHA-256 `efcd5928ebb4264588d71b501f72a039ccaaa5d774663d33414416b9641f5257`).
The diagnostic memo bundle is
`2bc46b4cdcf869bc46f087505e338ff5349563bd4fb3ed8b936887563ce9a5f0`.

The earlier profile concentrated samples in repeated label style/filter
resolution. This probe reuses only a normal point label's resolved text
and style values, never its projected coordinates, bounds, collisions,
glyphs, placement or hit target. It applies only to the draw call's
immutable decoded feature objects, and only where the pinned MapLibre
style-spec normalization says all expressions are non-state-dependent
(or constant). Icons/signs/badges, line labels and geometry-needing
filters are not memoized by this probe. Cache scope is one compiled
style layer with a weak feature key, exact ground and style/filter
zoom, exact canonical tile XYZ, and at most one result per feature.
Style replacement creates a new compiler. A tile replacement gets a
new decoded object even if the OSM ID is identical. World wrapping,
visibility, feature admission, mixed-script shaping, font readiness,
collision and hit positions still run on each draw. The filter receives
no state on either arm. Feature state affecting paint bypasses reuse.
The browser runner reports heap after requesting Chromium GC, not exact
allocation cost or a guarantee of reclamation at a particular time.

Use `build-replay.sh OUTPUT EXACT_PREPARED_SOURCE CHROMIUM FIREFOX` from
this directory. Use the pinned source with its local asset fixture and
dependencies, as described in the previous placement-subphase evidence.
The fixture pins 480×824 CSS px, DPR1, Chromium 4× CDP vs native Firefox
and 192/768 synthetic stations. Each run holds two higher-detail
responses, uses the normal pointer-pan entry point and waits for both
stations to be painted before starting. All provider input is routed to
bounded local fixture responses. Compare only matched viewport/build/
engine/density. The p95 frame callback and the rAF interval are different
metrics; observed tails can vary across repetitions.

`contract.mjs` exercises exact zoom vs filter zoom, canonical tile,
source replacement, style language, legacy tokens, live state,
projection, wrapped longitude, culling, and hit identity. It
also enumerates eligible layers in the pinned world style. These are
diagnostic, not acceptance for all layout/style/state/failure paths.
Debug harness only. No regular branch, merge or live deployment.

## Fixed-zoom browser results

16 serial ABBA runs, each with 36 pending draw callbacks. Both target
station labels were present on all 576 pending callbacks. At the
matched pending return view the complete canvas RGBA, label positions,
accepted names and background-label count matched within each
engine/density. No test times or browser heaps are compared across
engines as if they were the same device.

| Engine and fixture | Pending callback median (two per-run values), exact → memo | Pending callback p95, exact → memo |
|---|---|---|
| Chromium 4×, 768 features | 56.9–65.4 → 47.0–47.6 ms | 91.4–140.3 → 59.9–123.9 ms |
| Chromium 4×, 192 features | 19.6–22.9 → 16.8–17.6 ms | 33.3–38.9 → 39.6–59.3 ms |
| Firefox native, 768 features | 22–22 → 15–21 ms | 32–32 → 32–36 ms |
| Firefox native, 192 features | 7–9 → 7–9 ms | 10–15 → 22–49 ms |

Dense Chromium pending rAF gap p95 went from 83.3–83.4 to 66.7 ms.
Post-GC Chromium used heap increased by 921–981 KiB (dense)
and 236–245 KiB (sparse), comparing the observed pending run ranges.
These are overlapping browser work and run variance, not a controlled
allocation attribution. Firefox sparse median did not improve; sparse
tails worsened in these runs. Do not ship this whole-result cache from
this experiment. Next split stable expression values from feature and
zoom operands, bound retained scratch data, and compare sparse tails,
fractional zoom, font/style reload and retained/decode eviction paths.

Four additional browser runs compare toolbar zoom 10.3→11.3→10.3.
Use the same environment/paths as the replay script but invoke
`zoom-rgba-fixture.mjs` with density 192 once per arm and engine.
Saved Canvas camera (not the URL hash, which is empty in this fixture),
full RGBA, target names, positions and label counts match between arms
at each sampled step. Exact Chromium itself does not return to precisely
the initial RGBA after that round trip, although target names, positions
and saved camera return; the candidate reproduces the same stage-by-stage
pixels, not a fix for this difference. Firefox pixels returned exactly.
Neither these settled checks nor fixed-zoom pending pan assert continuous
visual parity during a multi-frame zoom, native phone behavior, or
adjacent-tile #591 continuity.

Raw fixed-zoom samples are in `fixed-zoom-traces.tar.gz`
(SHA-256 `3ebeae02c8751c2289a769d43ff7c0cbddf61a7bedd85509ee0c8817384b55c8`).
