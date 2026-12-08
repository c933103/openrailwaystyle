# Independent station anchor and mixed-script footprint

Evidence only. From the repository root with locked dependencies installed,
run `node verification/atlas-591/webgl-anchor-cause-20261208/anchor-frame-contract.mjs`.

The probe verifies the shipped bundle digest and upstream source-map bytes.
It invokes the bundled Mongolian restacker, MapLibre shaping, native
CollisionFeature and native variable-anchor displacement. Two words, five
mixed layouts, two line limits, two paddings, nine anchors and two offsets
produce 720 endpoint checks using synthetic glyph metrics.

The old pipeline drifts in 632 cases. Rebasing glyph origins alone leaves
520 drifting; preserving only the standalone anchor reference leaves 720
drifting. Both together preserve the reference in every fixture. An isolated
anchor collision box would miss some mixed-script ink in all 40 tested layouts.
Even the translated original bounds miss some approximated ink: retain their
union with the relocated extent, then apply the same shift to both.

Carry reference width/height through worker serialization into selected-anchor
placement and persisted/replayed offsets without replacing the combined
collision footprint. Real browser glyph painting, fallback and edge cases,
non-station and line labels, projection and actual track geometry remain
implementation acceptance tests. This does not change the renderer.
