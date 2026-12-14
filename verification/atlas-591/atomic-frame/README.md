# #591: station label handoff at a renderer commit

Evidence-only reference. Main `791e42819759bd9a99d35e5b1b27a492ba202f03` and exact
Atlas-pinned MapLibre atlas.10; no product or deployment change. Previous
[exact-app paint-gap reproducer](https://github.com/c933103/openrailwaystyle/issues/591#issuecomment-7691342460)
and [one-source collision/fade control](https://github.com/c933103/openrailwaystyle/issues/591#issuecomment-7692646616)
establish that source readiness, query membership, and a stable text key do
not establish paint continuity. The observed failure boundary is replacement
ownership being released separately from placement and draw readiness.

The reference separates source generation from current-frame draw eligibility.
It admits one typed identity per visible world copy, selects one combined anchor
and label, and retains the last accepted same-source record while a successor is
not drawable. A collision tests the candidate's whole footprint; a rejected
candidate does not reserve a partial box. Receipt is bound to the exact accepted
plan, draw and state revision. Explicit source-empty removes that source only;
explicit station withdrawal also invalidates outstanding replies. Network
failure, pending, no authoritative name, and terminal withdrawal are not
interchangeable. Aliases are explicit and verified by the caller, never text
heuristics. A fresh language/style context needs fresh prepared input; don't
reuse prior pixels in another camera/projection or wrong language context.

Six model tests cover reply order, terminal empty versus failure, candidate and
incumbent collisions, whole-label footprints, valid aliases versus distinct
same-name peers/OSM types/wraps, same-source replacement, stale drawable
witnesses, wrong language and forged/premature receipts.

The browser witness uses local synthetic endpoints whose responses the harness
releases independently (success, 503, stale and source-empty). Exact MapLibre
staging surfaces and a small Canvas 2D witness paint into fixture buffers which
are copied as one frame. The current fixture tests the visible result, not
only selected feature data. In both backends the deliberately premature
selection draws neither name, yet the independent peer stays painted. The
candidate retains the old name while its successor is pending or collides;
both the independent peer and the priority collision label are painted in the
collision frame. The staged moved/renamed successor paints with no old ink.
A second provider revision does not replace the first provider until matching
ink is staged. Empty provider returns to fallback, and explicit retirement
removes only the one canonical station.

This is not a proposal to render two live maps, read pixels each frame, or
copy a retained screenshot. The staging surfaces are witnesses, not a shipping
optimization; the Canvas witness is not the production Atlas Canvas layout.
The fixed synthetic paint regions are not a general clipping or collision
solution. A production WebGL adapter must keep the selected station's draw
resources usable through the placement/opacity and final draw boundary (not a
feature-state mask after an independently committed placement); the Canvas
adapter needs to co-select before its measured text collision/painter pass.
Both still need mixed real map features and actual loaded/failed/
complete-ineligible tile evidence. Pan/zoom, language and Mongolian visual
anchoring, correct platform/rail association, production simultaneous styling,
and live deployment remain open. This fixture doesn't establish performance.

From the repository root with the pinned test dependencies:
```sh
p=verification/atlas-591/atomic-frame
node --test "$p/ownership.test.mjs"
CHROMIUM_EXECUTABLE=/path/to/chrome-headless-shell node "$p/run.mjs" > /tmp/atlas-atomic-frame.json
```
The controlled WebGL test retains stock fade and full draw before a staged
record can be admitted. Test wait bounds are harness errors, not handoff
timers. The script asserts output semantics rather than exact pixel counts.
