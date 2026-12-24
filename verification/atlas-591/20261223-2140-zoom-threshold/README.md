# Stable provider station label identity at z12

Current main 55a4567a9115425ba1ba7f4b144a919aa299b5d7. The exact existing
generator and generated style were checked before any change. The regional
and detail provider names refer to the *same* source and source-layer, same
tier, current feature and mode constraints, paint, text layout (text-optional
default false), and metadata. The regional selection expression is always
true at its minimum z8. Nevertheless the layer IDs change at z12, so a still
loaded z12 symbol bucket is no longer drawable while z11 tiles are loading.
Actual framebuffer and source evidence: at z11.977, 11 source station IDs
still present, z11 tiles loading, retained z12 tiles loaded and old
station-detail-small-names query hit but zero dark/blue/teal label pixels.

The generator now emits one stable station-detail layer per tier from z8,
keeps its existing detailed ID and rank (former names remain z12+ under
current ones), removes seven duplicate regional-name layers, keeps all
other sources/layers/geometry/settings/paint/relative order intact.
Build: 378 -> 371 layers; no new sources and no tile fetches added.
Unit regression failed both checks against the exact old style and passed
against the candidate; 105 targeted map/world/fallback/Canvas ownership
tests passed. A broader suite was attempted on a partial local copy with
many unrelated missing repository files; no full-suite or deployment claim.

Mounted Chromium 143/SwiftShader controlled local fixtures: actual native
old vs unified style, 7/29 vs 0/52 all-zero label colour samples; repeat
dense 7/57 vs 0/62; historical real-name fixture 10/49 vs 0/46. Prior
ownership+atomic prototype alone had 4/29 blank; with stable layer 0/52.
Generated candidate style alone (no in-fixture style modification or
ownership prototype) 0/19. No framebuffer errors/page errors and all
matched fixtures used 12 synthetic provider requests each. Endpoint
station set/placement may differ by collision/warm state; no speed
comparison from timing alone.

Canvas Chromium with WebGL disabled and actual WebGL2 unavailable:
nine zoom positions, all nine paired settled screenshots identical at
pixel level with one Cyrillic label and matching blue ink; both had three
transient zero-text samples while source tiles loaded. This change fixes
the reproduced WebGL hard layer boundary, not Canvas tile retention or
all station ownership/sizing/anchor issues. Native Firefox launch failed
at profile creation this run despite workspace temp retry; do not claim
Firefox parity. The preserved [evidence archive](https://github.com/c933103/openrailwaystyle/blob/d673977975cf7c97389f4ac33644419f48c7840f/verification/atlas-591/20261223-2140-zoom-threshold/evidence.zip) includes failed attempt
logs and actual frame samples. It is retained on designated evidence ref
`evidence/atlas-666-station-zoom-20261223`; SHA-256
`3da2a6e0864ac88a4c2e2efa2f788f817ac5d9768aa9173baecb21f3b02c46ac`,
2,658,182 bytes, 59 members, CRC checked. The bulky archive is not in the
application tree. The composition guard preserves the old baseline for all
retained layers, reverses only the two specified changes on the seven stable
label layers, and checks that the seven duplicate IDs remain absent (4/4 pass). All network requests fixture-local, never
public provider benchmarks.

Reproduce with production local dependencies, working Chromium executable,
an absolute EVIDENCE_DIR, MODE=stock SCENE=dense MOTION=1 TRANSFER=0 UNIFY=0
VARIANT=slow on original/generated styles. The optional UNIFY=1 is only
a style-isolation experiment on the predecessor, not the candidate's
implementation. Separate Canvas fixture uses --disable-webgl and asserts
actual context unavailable. No production deployment or issue closure.
