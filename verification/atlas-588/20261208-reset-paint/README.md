# Atlas #588: isolate the WebGL detail-reset paint difference

Tested the rebuilt tree for main `4ef8886709fbd19947695ecffdf640e8ba824c6f` (review head `715bc2e7` matches its Git tree). The 22 candidate file changes, the source service worker and assembled world style matched GitHub byte-for-byte. Software Chromium 158.0.8127.0 / SwiftShader; both app renderers; installed service worker; DPR 1; 1024×720 and 390×700. No live data providers were contacted. The TLS fixture either answered locally or refused connections.

From a settled stationary z16 view, click More detail high → highest → normal while the local provider holds z17/z18 replies. Track the start and closure of those requests, separately log visible base reads, and compare actual central map pixels between settled baseline and 0.35/0.7/1.6 seconds after reset. The three segments do not add delays to the production code. Outside the ROI the pressed control itself also changes; it is not part of the map comparison.

| Main fixture | Visual diffs | Pending optional requests canceled before release |
|---|---:|---:|
| WebGL, desktop | 2/3 | 24/24 |
| WebGL, phone-sized | 0/3 | 24/24 |
| Canvas, desktop | 0/3 | 24/24 |
| Canvas, phone-sized | 0/3 | 24/24 |

No new base rail fetch on any of the 12 returns. Rail ink and camera were unchanged. In both differing trials, exactly 1,468 pixels changed, all in one 105×22 region around the MotionStop station title; the region had already changed before responses were released and remained changed at 1.6 seconds. WebGL still returned the same symbol and station dot from queryRenderedFeatures. This is a localized text paint difference, not missing rail, a missing station, or proof of fetch duplication.

Two additional normal desktop trials with bucket diagnostics reproduced it in 1/2. Their final camera, projection of the fixture station (512,360), pixel ratio, backing dimensions and the station bucket's render/canonical/worker zooms and size stops were unchanged. Two diagnostic runs forcing only that label's text-size to 17.5 had zero differences. This small, separately mutated control does not prove expression evaluation is the cause: setting the property also rebuilds the symbol bucket, and normal runs can match. **Do not ship constant font size as a workaround.** Next isolate placement/shader inputs under the same bucket before changing symbol code. This does not establish physical-device frame timing or complete #588 acceptance.

Reproduction: copy the two `measure-*.mjs` files into `scripts/` in the pinned source, build the normal frontend assets, use the existing browser helpers and fixtures, and launch Node from that checkout. Set `CHROMIUM_EXECUTABLE`, `ATLAS_NATIVE_STYLES` to the built styles directory, and use one output directory under tmp. For the main harness set `ATLAS_PNG_DIR=OUT`, `ATLAS_NATIVE_OUTPUT=OUT/reset-audit.json`, `ATLAS_NATIVE_VIEWS=1024x720,390x700`, `ATLAS_NATIVE_REPEATS=3`. For the symbol harness set `ATLAS_NATIVE_RENDERERS=webgl`, `ATLAS_NATIVE_VIEWS=1024x720`, `ATLAS_NATIVE_REPEATS=2` and output to `symbol-normal/` and `symbol-control/` with sibling JSON named after each; set `ATLAS_FIXED_SYMBOL=1` only for the latter. Run `python analyze.py` in the output directory; `trials.json` contains the compact measured rows.
