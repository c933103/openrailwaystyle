# Native-cache pan and zoom – Railway Atlas #588, 2026-12-08

**Build under test:** main `770f83db469860d5bb7848090daf2e8bca233d80` (tree `e69bd1682fe745b0b57e5d786c55b34c9449d1e7`, app version `20261208-optional-imagery-startup-1`). This measures code, not whether the corresponding public deployment has landed.

## Repeated pan, return and fractional zoom

Two fresh cache histories per renderer and viewport (1024×720 and 390×700, DPR 1, Chromium 158): 16 navigations and 48 measured interaction legs. The second navigation opens a new page in the same browser context, after the first page completed the exact sequence. No Playwright request interception, no service worker and no forced cache bypass. A loopback-only HTTPS fixture serves the app and synthetic provider responses under real HTTP caching rules; it cannot forward traffic upstream. Settings: plain map, infrastructure, normal detail, station names on, relief off, initial zoom 16. Both mouse starts must hit the map canvas. The center must move on the outward drag and return within 0.0002° of the original longitude before a return is counted.

| Action | Provider tile requests, cold | Provider tile requests, repeat |
| --- | ---: | ---: |
| Pan into as-yet-unvisited columns | 15 in all 8 runs | 0 in all 8 runs |
| Return to the original center | 0 in all 8 runs | 0 in all 8 runs |
| Fractional zoom below the next tile threshold | 0 in all 8 runs | 0 in all 8 runs |

All 16 navigations detected the synthetic rail and station. All 48 final gesture samples retained visible blue rail pixels; uninterrupted station visibility during motion is not asserted. Cold navigation hit 83–117 fixture endpoints across the whole startup (not just tiles), warm navigation hit three. The tested move, return and wheel photographs matched within the same renderer and viewport across cold/warm histories; no cross-renderer pixel equality is claimed. The initial preflight used an invalid desktop return starting on a UI overlay; it is excluded. The final repeat code requires canvas hit-testing and validates the actual camera movement.

## Tile threshold, detail and cache attribution

A separate pass (8 navigations, 40 legs) adds an actual Zoom in button step after the small wheel event and then the More detail button. In both renderers at both sizes, the cold crossing from camera zoom ≈16.1 to ≈17.1 fetched **16 z17 tile URLs** (2,592 synthetic response-body bytes). More detail at the same camera scale selected **64 desktop / 32 phone-sized z18 tile URLs** (8,592 / 4,592 bytes). These arrivals were four composites: stations, POIs/crossings, platforms, and signals. There was **no new base railway-line provider transfer** in either step. On the second pass CDP recorded a browser cache hit for every request in each of those groups (and all 15 outward-pan tile requests); the fixture server saw zero provider tile requests. In contrast, the return and fractional-only steps emitted no provider tile request at all in either cache state. This distinguishes browser cache reuse between pages from no browser request during an interaction in the current page; it does not establish persistence of decoded data across navigations.

Rail paint remained visible after each transition. The detail toggle changed the WebGL blue-ink count in the bounded sample; Canvas kept its count at the already-zoomed view. This is not visual parity proof for platform geometry, signal labels or rail stroke weight. A useful next check is to isolate core track width and station/label paint with matched camera and the detail control; compare identical feature pixels rather than the combined blue-ink count.

The per-leg archive is [motion-evidence.json.gz](motion-evidence.json.gz), SHA-256 `21ebd6a243aa8b4a7cc80b891a0019244e7a58fb8d632896bcd3c8ed2b352330`. It includes logical tile paths, browser/cache markers, camera state, ROI hashes, timings and synthetic response-body bytes, but no browser profile, credentials, actual browsing data or upstream traffic.

## Reproduction

From a checkout of the exact tested commit with its pinned Node dependencies and the standard browser bundles built, copy the two fixture scripts under `scripts/`, keeping their filenames. Use Chromium installed for Playwright, Node, OpenSSL and Python/Pillow. Each run creates its own loopback proxy, TLS certificate and generated tile fixture. Do not replace the synthetic provider with the public one.

```sh
ATLAS_NATIVE_VIEWS=1024x720,390x700 ATLAS_MOTION_COLD=1 ATLAS_NATIVE_REPEATS=2 \
  ATLAS_NATIVE_OUTPUT=/tmp/motion-results.json node scripts/measure-atlas-warm-motion-repeat.mjs
ATLAS_NATIVE_VIEWS=1024x720,390x700 ATLAS_MOTION_COLD=1 ATLAS_MOTION_NET=1 ATLAS_MOTION_THRESHOLD=1 \
  ATLAS_NATIVE_OUTPUT=/tmp/motion-threshold-results.json node scripts/measure-atlas-warm-motion.mjs
```

Asset SHA-256: app `0bcd0ef0d0a1cffa576485a883409fc487b353b91e0373916990a6f9ebdd3947`; world style `5b471a86659f980be18ba4ea15e8f2984194905e19b9daf22ae8f6f013cdbff1`; Canvas bundle `32aa7c21e8ca090a86c993ffed1c14f7b8fd05988cee9172df0c69e7b53fc21c`; pinned MapLibre bundle `8ec05e0482b754be105a5fecc95c95db56c0d9db77f1c72ad56ae351f3bc7d70`.

The sample includes request body bytes, paint and rAF samples, and long-task entries separately. Server response bytes are not a complete transfer waterfall. Chromium is running on the cloud host with software WebGL; part of the first and second command overlapped. **Do not make latency, throughput, or GPU claims from these timing samples.** In particular one renderer's continuous render-hook count is not the other renderer's number of required main-thread paint passes. Physical-device input and GPU timing, warm PWA motion, dense-track label/layout, and terrain/fallback behavior remain open.
