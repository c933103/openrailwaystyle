# Atlas #591: single-input station label positioning
Pinned main: 791e42819759bd9a99d35e5b1b27a492ba202f03, tree 630dd6d7ca3a79fe25c269416397a54be4bbc3d7, Chromium Headless 156.0.8078.4 software WebGL, static packaged MapLibre 5.24.0 atlas.10 SHA-256 bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86. Derived from the evidence-only #621 fixture. Not a test on a public provider or the live deployment.

The plain arm puts all characters in one name property of one typed station feature and uses the application's unmodified text-field localization. The diagnostic arm colours corresponding script sections on a single label; colour identifies vertical glyphs but is absent from the plain arm. Both fixed top and left anchor choices cover standalone Mongolian, inline short/long companion first, companion last, extra rows above the traditional run, and a label-free negative control on the same geometry.

The comparator checks that marker and rail pixel masks match, all strongly identified traditional pixels also appear in the plain label, and overall ink support overlaps against a no-label background. It does not use the centroid of the all-green combined label or an independently positioned second station label.

## Replay
Install locked dependencies and build the exact checkout. Run CHROMIUM_EXECUTABLE=/path/to/chrome-headless-shell bash run.sh /path/to/disposable-checkout /path/to/output. The comparator needs Pillow and NumPy. Run it on each restored top and left subdirectory to verify saved summaries.

This is a baseline, not a production correction. The design contract is one source name, one feature and one collision/inspection owner; sub-run geometry inside the label may have different station-relative anchors. Place the traditional run from the served-track reference and use both script footprints for collision. A patch to only shaped run or only final anchor must not clear the two-cause regression. Actual automatic anchor selection under clipping/collision, wrap, transition, styles, station source handoff and cross-browser checks remain open. This is not duplicate station labels or marker snapping.

## Observed result
Offsets below are in screenshot pixels at DPR 1, relative to traditional-only control for the same fixed anchor. Marker masks matched exactly in every pair; the one differing rail-mask pixel was under rendered text. The marker remained on the fixture rail in every case. All 1,252 strongly detected traditional glyph pixels across the ten comparison pairs also appeared in the corresponding plain name. Plain and tinted overall ink support exceeded 95% overlap in each pair.

| Text form | Top anchor Δx, Δy | Left anchor Δx, Δy |
| --- | ---: | ---: |
| Short inline prefix | +28.6, +0.4 | +57.7, −0.7 |
| Long inline prefix | +57.8, +24.8 | +116.0, +11.3 |
| Long inline suffix | −49.3, −11.7 | +0.1, −12.0 |
| Two horizontal rows above | 0.0, +48.0 | +81.3, +24.3 |

The raw archive retains the lossless decoded RGB screenshots (PPM), original browser receipts, and SHA-256 of the decoded pixel bytes. Concatenate raw.part-* in lexical order, verify SHA256SUMS, extract, and rerun compare.py independently on top and left. The archived palette differences are not treated as displacement. Compare only the paired geometry metrics; this test does not assign per-pixel cause to each individual internal stage.
