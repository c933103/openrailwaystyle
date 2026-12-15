# Atlas #588 | eliminate provably unnecessary Canvas label measurements

Exact unmodified #635 draft head 2ce86c4da568b7826a66336d07b0902bd07bea60;
control bundle SHA-256 efcd5928ebb4264588d71b501f72a039ccaaa5d774663d33414416b9641f5257.
Scratch-only alternatives; nothing merged, deployed, or applied to #635 or #587.

1. A Latin wrapping variant reuses already-observed segment widths within
   one synchronous layout. The direct native Firefox test (8,160 cases,
   varying fonts/widths/direction and writing systems) goes from 41,702 to
   37,978 calls with exact layout equality. The deterministic simulation
   matches 4,360 cases. Synthetic map pending counts are 729 to 729
   (ordinary background) and 2,906 to 2,035 (long-name/mixed background).
   Callback tails did not improve in this unrelated two-context timing
   probe. Do not pursue this alone as a general speed correction.
2. A small point-anchor rejection alternative checks only ordinary,
   non-overlap point labels with no icon or badge and no Mongolian layout.
   The existing axis-aligned rectangle always contains the point anchor
   after text offset and radial shift. If every allowable anchor is strictly
   inside a prior blocking rectangle, the text cannot win placement
   irrespective of its width/height. The edge margin protects against
   rounding; boundary contacts, anchors outside the indexed viewport,
   alternate unblocked anchors, line/rotated labels, Mongolian layouts,
   overlap flags and icons still use the original code.
3. The first variant incorrectly skipped the font-family callback for
   rejected names. Exact app source uses that call to start script/rare-
   Han font warmup, so pixel parity alone missed a real side effect.
   The preferred experiment preserves the call and its order. The isolated
   regression compares painted text/positions, hit boxes, callbacks and
   per-group counts across 170 placement cases; the exact old source fails
   the one unnecessary-measurement invariant (2 versus 1), and the early
   draft fails the font callback check. No camera, font choice, styling,
   request policy, data, layout bounds or accepted label was changed in this
   probe. The final patch is anchor-font.patch, not the initial anchor.patch.

Firefox 157 (Playwright build 1555), exact local app and fixture-backed
sources, no live providers, desktop-sized and 480x824 CSS viewport on
the same runtime (not Android). All six prior and six crossed/final arms
used fixed drag/reversal and two intentionally withheld detail tiles.
Across the browser arms (18 contexts, 678 pending draws), the old names
remain until the correct response; matching pending RGBA and full sets
of ordered text-draw signatures before/during/after loading. The mixed
input includes Mongolian and Cyrillic but fixture capture observed Han/
kana and Latin ink only; the guard excludes Mongolian and the direct
tests include it, but the live traditional-name geometry is unverified.
The final font-preserving variant reduces mixed desktop 2,906 to 1,614
measurements per pending draw and narrow 2,906 to 1,688. Observed callback
p95 samples 42→33 ms and 42→40 ms respectively, not a sustained speed
guarantee; Firefox timing includes instrumentation and serial-run effects.
Standalone Chromium wrapper pointed at an absent browser binary in this
environment. No Chromium, WebGL, or production acceptance claimed.

## Reproduce
Restore the exact draft source from GitHub; preserve the existing pinned
Playwright/esbuild dependencies and Firefox binary from the previous
evidence. Build the exact control and each copied source tree after applying
the relevant patch from the directory where flat-labels.mjs resides:
esbuild <source>/flat-browser.mjs --bundle --format=esm --platform=browser
--target=es2022 --minify --legal-comments=eof. Put phase-width.mjs in the
pinned draft scripts directory, set ATLAS_PROFILE_BUNDLE to each build,
ATLAS_ENGINE=firefox, ATLAS_EXECUTABLE to pinned binary, ATLAS_PROFILE_REPS,
ATLAS_MIX=0 or 1, ATLAS_NATIVE=1, ATLAS_LEAN=0 and ATLAS_PROFILE_FORM=desktop
or mobile. Two contexts for each of the initial three arms per mix, one per
wide/narrow crossed/final arm. The script intercepts/guards providers.
Use compare-width.py on the JSON outputs; summary.json is its normalized
comparison. verify-width.mjs and native-label-width.mjs accept the exact
and width-variant flat-labels.mjs paths. verify-anchor-font.mjs accepts
the exact and final anchor-variant renderer paths.
