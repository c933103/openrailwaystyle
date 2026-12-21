# #588: isolate glyph-provider failure from rail-tile failure

Baseline: main `6de91b71beba7cce5240ed04e25cb4f5f73d5bc7`, app token `20261220-single-touch-pan`, MapLibre Atlas.14. Firefox Canvas (WebGL disabled) and Firefox WebGL, zoom 16, same synthetic previously visited stop, TLS/network routes mapped to loopback. No public tile or glyph provider contacted.

After warming each persistent browser profile, close it and delete **only** populated Firefox HTTP `cache2` (129 Canvas / 132 WebGL entries). Keep service-worker Cache Storage unchanged (157 / 159 entries respectively), and leave rail tiles and the app shell available. During the glyph fault, the only requested WebGL glyph range (Noto Sans Bold, 0–255) returned 503 four times across the restart and pixel-control phases, with no successful glyph reply during either phase. Canvas issued no external glyph requests. Shell and rail remained available in both renderers; no browser online event fired.

The synthetic Latin station name `VisitedStop` remained legible in the WebGL fault crop, not just present in a feature query. In identical 290×220 crops, each WebGL repeat was pixel-identical before symbol visibility changed. Hiding the station symbol layers changed 1,680 pixels under fault and 1,461 after a healthy reload; the visible fault and healthy label treatments differ. Canvas fault and healthy crops were pixel-identical. The fixture proves this glyph-only fault does **not** reproduce the prior complete loss for this label with rail data present. It does not identify the fallback font or establish results for Han, IVS, other ranges, browsers, or real upstream behavior.

No production code changed. #588 remains open: the prior whole-outage replay still lost previously visited rail and station data after HTTP-cache removal. Durable offline rail/station recovery, device/profile migration, and storage limits remain separate acceptance gates.

## Reproduce

Use the baseline's test dependencies and graphical Firefox/Playwright environment. Copy the adjacent `check-firefox-glyph-only.mjs` into the baseline's `scripts/` and run from its root with `ATLAS_CLEAR_HTTP_CACHE=1 node scripts/check-firefox-glyph-only.mjs`. An optional `FIREFOX_EXECUTABLE` overrides Playwright's bundled browser. The script writes cropped controls in the current directory and trace JSON to stdout. Decode the archive with `base64 -d receipts.tar.xz.b64 | tar -xJf -`; it contains only synthetic traces, crops and comparison measurements.
