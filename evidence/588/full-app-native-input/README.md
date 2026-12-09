# Railway Atlas #588: full application, native HTTP, real input

Exact source: 411aa6980763c8e6c7e43b7482050b28d07af191, tree c597760583ef133e008ea4b1f45d3268937ba68c. Browser: Chromium 140.0.7339.0 with SwiftShader. No public tile provider was contacted and nothing was deployed.

## What was exercised

- Zoom In and More detail in full Atlas, WebGL and the separate Canvas renderer, both 1024×720 and 450×800, starting at camera z16 and unchanged centre. Hold the actual z16 rail and one z16 signal HTTP response, switch the view through the page control, wait for the expected z17 signal grid, and confirm the obsolete socket closes before any release. The still-needed z16 rail read stays open, completes exactly once with 149 fixture bytes and appears in the displayed frame. Canvas reads zoom 17.0 after Zoom In and zoom 16.0 with high tile detail after More detail.
- Real horizontal pointer drag: leave the seed view westward, hold a demanded z16 tile at x32766, reverse eastward past the cold view, then receive the genuinely unseen rail tile at x32770 before releasing the old hold. Native test covers a two-drag reversal and a reversal without pointer-up, both renderers at 1024×720. Fresh rail instance 488 is present in WebGL's rendered query and its isolated Canvas footprint has 80 blue pixels. The held response was not sent; server confirmed native disconnect.
- A side-by-side control runs the same two-drag through the usual Playwright route guard. It sees the same logical browser abort and new rail paint, but the obsolete proxy-owned request remains held. The trace can include its deliberately released response after the terminal test snapshot; this is not a prior wire close. See the top-level `wireClosed` and `sentObsoleteBeforeRelease` fields.

## Reproduce

Install the locked dependencies and build the pinned revision with the normal browser asset build. An environment that cannot install the unrelated optional admin package can still build the map bundle operations before that step and copy the locked MapLibre contour distribution from node_modules, with the optional admin feature unused. Copy both .mjs files to scripts/ at the pinned checkout root. For example:

    CHROMIUM_EXECUTABLE=/path/to/chromium ATLAS_MIXED_ONLY=canvas-detail ATLAS_VIEWPORT=450 ATLAS_RECEIPT=detail.json node scripts/check-full-native-input.mjs
    CHROMIUM_EXECUTABLE=/path/to/chromium ATLAS_PAN_RENDERER=webgl ATLAS_PAN_RAPID=1 ATLAS_RECEIPT=rapid.json node scripts/check-full-native-pan.mjs
    CHROMIUM_EXECUTABLE=/path/to/chromium ATLAS_PAN_RENDERER=webgl INTERCEPTED=1 ATLAS_RECEIPT=proxy.json node scripts/check-full-native-pan.mjs

For the full sweep, run input separately for renderer-action tuples webgl-zoom, canvas-zoom, webgl-detail, canvas-detail at each viewport. Run pan separately for WebGL and Canvas, ordinary/rapid native and ordinary proxy. Each process gets fresh browser contexts. The exact-origin test-only Fetch wrapper preserves signal/options, confines native provider traffic to a non-redirecting loopback fixture, rejects unexpected provider tile requests, blocks websockets, disables service workers, and leaves the repository's standard guard unchanged. Base/control fixtures make the same production entry and same gestures without holding the wire. The style's fixture-only major-station data and unrelated providers are synthetic. The receipts are in raw-receipts.tar.gz.

These tests prove these paths on synthetic geometry and a software GPU, not real-user load times. Time between renderer-specific paint events includes waiting for deliberately held bytes or idle and is not equivalent to frame pacing or a main-thread stall. No Canvas/WebGL quantitative speed ranking, cold/warm caching claim, complete pan/zoom acceptance or production fix is inferred.
