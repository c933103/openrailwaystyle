# #591: proved served-track station point, renderer acceptance fixture

**Evidence only. No production behavior changed.** App source was taken from
main `791e42819759bd9a99d35e5b1b27a492ba202f03` (tree
`630dd6d7ca3a79fe25c269416397a54be4bbc3d7`); the public app entry
SHA-256 also matched (`f8ca554b3b74c7d2ff0b28bc46bdd2f74ba06937d8341b948c4e58ba91e6a37e`).
Chromium 156.0.8078.4, headless Linux, DPR 1; same browser in genuine Canvas and
MapLibre view. All rail and station bytes locally generated and intercepted
before reaching any provider. Optional unrelated dataset-index 404s are expected.

The renderer used the point's location even when that point lay on an unrelated
parallel track. Changing circle paint, text width, text order or collision
arrangement cannot repair the source position. The experimental offline fixture
producer changes the render point only after a synthetic proof identifies a
typed station, stop revision, matching serving-way revision and exact track
vertex. This producer models the input of a future connection to #608; it does
not implement acquisition, publication or production sidecar verification.
A stale way or ambiguous proof remains at the source point; additional proof
guards cover differing station types/revisions, missing versions/ways, duplicate
ways and a missing exact vertex. Names, properties and ID are unchanged; the
receipt retains original coordinates separately. Inspector coordinate display
was not tested or changed.

At z17.3 in the parallel fixture and z18.2 in the tight urban fixture, Canvas circle commands and MapLibre's rendered-feature positions agree with
the re-decoded rail vertex after moving the point. Separate pixel crops show
actual ink at the changed regions (left stock/right candidate). Stock deviation
24.01 / 44.80 CSS px, candidate <0.01 px; stale/ambiguous controls do not move in
either renderer. Both renderers retained identical pixels in the measured 9×9 control regions
in this saved run.

The detail marker and name layers consume the same point layer. This establishes
a common **input coordinate**, not that the painted Cyrillic and Mongolian
glyphs align relative to it. The actual worldwide station builder also drops
the station's revision from its v7 MVT; neither carrying a bare node ID nor
matching nearest geometry suffices to join the existing #608 revisioned
sidecar. Provider detail/rail contracts must be checked for shared provenance
before any join; if unproved, preserve original points. The actual Tolgoit /
Tavan Shar geometry, overview-detail handoff, names, mixed-density growth,
Canvas startup/browser parity, and Globe/pitch/terrain remain to be tested.
No connections to #587 or Wasm are needed for this fixture.

Copy this directory into the stated base checkout under the same path, use the
repo's normal locked build, and run from its root:
```sh
node verification/atlas-591/20261213-served-track/source-contract.mjs
export CHROMIUM_EXECUTABLE=/path/to/chrome-headless-shell
d=verification/atlas-591/20261213-served-track
for scene in parallel urban; do
  zoom=17.3; [ "$scene" != urban ] || zoom=18.2
  for mode in canvas webgl; do
    for arm in stock candidate; do
      ANCHOR_SCENE="$scene" ANCHOR_ZOOM="$zoom" ANCHOR_MODE="$mode" ANCHOR_ARM="$arm" \
        ANCHOR_OUT="/tmp/served-track/$scene-$mode-$arm" node "$d/fixture.mjs"
    done
  done
done
python3 "$d/pixels.py" /tmp/served-track /tmp/served-track-pixel-report
```
