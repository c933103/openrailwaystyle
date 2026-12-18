# Atlas #588: CJK probe completion in a full Canvas boot, 2026-12-18 02:40 UTC

Baseline: main `9fa50bf207ca9f73cc38be3cc068dc00ed117f74`; `styles/app.mjs` blob `a0f57d48c2cab5c726c52c68b0240d949a96ca5d`. The earlier extraction replay is not used to infer full-app paint behavior.

The script serves the built app with its real Canvas renderer, points the existing rail and station TileJSON at two synthetic vector layers, and uses the existing project helper to isolate external traffic. Each arm starts a fresh browser/context at zoom 17.15 with a 390×660 CSS viewport and DPR 2. Only the Atlas Probe promise is held until after a station name is already painted and the view has settled. Only the probe's measurement is controlled to choose installed-name versus unnamed paths; map drawing and the Traditional Chinese font are real. Both arms have identical instrumentation; the candidate changes only the refresh predicate. `results.json` records trace, frame counts, label position/font/width, stroke count, PNG pixel readback hashes via the same browser, and the loopback tile/font requests.

| Engine / probe branch | Old → revised post-probe Canvas redraws | Output check |
|---|---:|---|
| Chromium 156 / Japanese, unnamed | 1 → 0 | Same map-canvas image and label placement |
| Firefox 155 / Japanese, unnamed | 1 → 0 | Same map-canvas image and label placement |
| Firefox 155 / Korean, unnamed | 1 → 0 | Same map-canvas image and label placement |
| Chromium / Japanese, named | 1 → 1 | Selected font stack applied in both |
| Chromium / Traditional Chinese, unnamed | 2 → 2 | Bundled font requested once and applied in both |
| Chromium / Traditional Chinese, unnamed, font 404 | 1 → 1 | Same visible fallback before and after |

Cause: completing a probe can call `refreshCjkFont` even with an unchanged stack. An unnamed Japanese/Korean result cannot load the bundled Chinese fallback, so in that branch the callback does not update what the view can render. The equivalent Chinese callback is not redundant because drawing after the unnamed result admits the packaged font request. The named callback is also needed. The candidate leaves both controls and WebGL's named-only rule intact. No production changes from this evidence branch.

Replay against the built exact tree with its project npm dependencies and browser test assets:
```sh
ATLAS_APP=/path/to/atlas CHROMIUM_EXECUTABLE=/path/to/chromium node run.mjs chromium ja unnamed
ATLAS_APP=/path/to/atlas FIREFOX_EXECUTABLE=/path/to/firefox node run.mjs firefox ko unnamed
# Additional arguments: firefox ja unnamed; chromium ja named; chromium zh-Hant unnamed; chromium zh-Hant font404
```

A fresh browser without a service worker is not a warm-browser or installed-Android check. The explicitly delayed completion proves a single avoidable settled-canvas paint when this ordering occurs; it does not establish common ordering on real devices, first-useful-frame gains, pan/zoom frame-rate gains, or WebGL/Canvas performance parity. No automatic public-provider traffic, rollout, or closure of #588.
