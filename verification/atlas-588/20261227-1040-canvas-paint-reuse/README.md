# #588 — native Canvas per-frame decoding and paint preparation, 2026-12-27 10:40 UTC

## Baselines and scope

The source blobs for flat-vector.mjs (e847c71945a39b3949bc82886872045f49f1d86e), flat-frame.mjs (9e78c5bf88be2aae20c3d3ce66a87a35c02b0257), and flat-style.mjs (c271c7bc499e56c906f11a166da794eee7647995) were read back against current main c2dbb09acfe7baf35687a886a4fc9e48948cf68a. The individual frame harness uses those modules and actual Infrastructure style layers and four first-party MVT tiles from generation b0bbe9ea2e5243c366465d72, all compressed bytes verified against the generation index. The separate full-app harness uses the existing integrated candidate shell (#675/676/677), identical between arms, with only the local Canvas bundle changed. Diagnostic timing in each bundle wraps the actual compileFlatFrame invocation; no per-feature timestamps or screenshot readback inside frame timing. Network access restricted to loopback; unavailable optional basemap/data sources are reported as unavailable and are not counted as painted. No production deployment, no physical device claims.

## Measured causal split

* Default cache 65,536 units cannot admit two large real source layers (599,999 and 1,493,854 units; 12,167 + 31,345 features). The two other tiles contain 1,066 / 1,138 features and 42,196 / 42,444 units. The oversized ones return newly decoded arrays on every frame; only one small layer fits alongside the others. The same 35,897 rail draw operations remain. An intentionally oversized diagnostic cache (4,000,000 units) eliminates repeated decode on the warm frames; not a proposed production setting.
* Chromium 158.0.8127.0, four trials per arm, seven warm frames each: median frame submission 205.50 -> 121.45 ms; median source-layer decode 54.20 -> 0.00 ms. GC-retained JS heap delta 1.76 -> 19.97 MiB at the measured point. Median cold frame 285.60 -> 339.85 ms; measuring array identity with WeakRef avoids accidentally retaining large arrays in the control. The strong-reference diagnostic was discarded for heap comparison. High budget trades memory and cold-start cost for warmth; do not ship as a default.
* Substage split includes source read, sort, style resolve and canvas command submission. Raw per-tile timing in profile-weak.json, including duplicated decode timing for both style rows (do not sum this twice). Paint and decoding both matter; eliminating either alone is not adequate.

## Candidate

Within a single compiled Canvas style frame, prepare only feature/state-independent constant and camera paint using MapLibre's existing expression kind classifier, lazily on the first accepted feature. Keep every filter, source/composite expression, canonical tile, feature state, sorting, clipping, feature identity and separate filter zoom. Return a fresh paint so station size adjustment or dash mutation cannot leak between features. New camera per frame recomputes; no persistent paint or expanded decoded-cache budget. Direct inspector/other resolver unchanged. No WebGL change.

Exact old painter calls a zoom-only width expression 200 times for two 100-feature tile copies; candidate calls once, and calls once again when the camera changes, with identical 200 stroke widths. 124/124 focused flat tests pass, including feature/state/dash controls and all current line/fill/circle styles compared against the old direct resolver. The actual old frame regression fails 200 != 1. The two new style tests also fail with no prepare API on old code.

At fixed original 65,536 units and four serial trials per arm, 28 warm frames per arm: median 192.65 -> 179.35 ms; source read 45.45 -> 48.40 ms (not improved); calculated per-frame nondecode median 149.15 -> 128.70 ms. Same geometry draw count, heap delta ~1.76 vs 1.75 MiB. In a separate 8/arm predecoded, presorted real-feature kernel, style resolution 58.70 -> 44.05 ms (25% lower), submission 47.10 -> 45.55 ms; identical accepted count, checksum of paint scalar/color-length values and strokes. No output pixel reads inside the timed loops. Early same-build hashes vary from renderer raster state (as previously established); six later complete arms produce the same warmed pixel hash.

## Integrated native Canvas app

ABBA using phone viewport 412 x 732, DPR 2, trusted native pinch + rapid pan reversal, linked away/return, fractional zoom and exact return. Same 13 successful first-party paths, 12 trusted input events per run, same camera/readout at return. At 34,796 main and 1,303 unknown strokes, zoom 2.2, 19 selected frames per arm:
* Stock A1 206.7 ms (12 frames), A2 214.7 ms (7).
* Prepared B1 189.1 ms (11), B2 182.45 ms (8).
* Pooled medians 207.7 -> 186.6 ms (10.16% lower). Frames are not independent experiments; both trial medians are directionally lower.
* All 4 x 3 final stable backbuffer PNG captures are byte-identical SHA-256 7fab1e9f0e1095dde110f52573d545c0f21631417cd00cff6ec7073fad9fd777. Earlier first raster snapshots can differ, excluded equally. Full app compiled test bundle SHA-256 A 5a1f3978cbcd423a9c4a4ae98166e4751b8050df0b1a9f69ea5ee9ec632871ac, B 098a89bf51ddbe4d54af5961d02562a951d3c00eba96577de6d7b7cf957d470b.
* This is synchronous paint submission, not latency to physical presentation. Sources other than the bounded rail fixture have not been qualified. No current main modification: exact patch kept here for integration against current #674 and other concurrent frame candidates, native Firefox/full app, station/labels/terrain and physical device before rollout.

Next: preserve original cache budget while avoiding repeat decode of oversized layers (compact metadata/geometry retention, bounded admission and actual byte/heap measurement). Candidate does not cure remaining ~187 ms full paint. Do not ship cache inflation or claim #588 resolved.
