# Cancel obsolete detail requests on return to Normal

December 8, 2026, 06:40 UTC slot. App `4dc33063cbf0c2199f297f89594fb44f641663c2` (#613), Chromium 158/Linux, software WebGL, DPR 1. The harness uses only synthetic HTTPS rail responses and a loopback proxy that cannot forward upstream. The service worker controls the app. Small viewport is a desktop-browser emulation, not a physical phone.

Start at ground-camera z16 with usable rails. Click Normal → High, hold the first real optional-z17 requests at the fixture server, click Highest, and hold z18 requests the same way. In the second variant also drag the map away and back at Highest before clicking Normal. Do not release either level until after capturing the normal-detail rail output. Record each accepted socket, its abort or release, and whether the restored base asks the provider for fresh rail tiles.

| Variant | WebGL desktop / narrow | Canvas desktop / narrow |
| --- | ---: | ---: |
| Detail cycle (held / canceled before release) | 8/8 · 8/8 | 8/8 · 8/8 |
| Detail cycle plus drag out/back | 8/8 · 8/8 | 10/10 · 9/9 |

All 67 actually held requests were unique within each trial and canceled before the server sent a response. No new base-rail provider request followed the initial warm view. No claim is made about unadmitted queued work, provider cache eviction, or byte savings on the public site. Neither fixed delay nor a timer cutoff was added. The fixture measured both viewport sizes on both renderers and verified reset coordinates and visible rail-colored pixels before releasing the requests. For all four drag variants the map-region hashes also match their baselines; full-page differences stayed around the control and there was no pixel difference before vs after the delayed server release. The desktop WebGL no-drag trial's ROI hash differed despite matched center and rail-pixel count; do not call that trial full paint parity. Cache traffic, placement correctness for other feature families, frame pacing, warm forward-return with still-needed canonical overlap, physical GPU behavior, and public deployment remain separate. #588 stays open.

## Reproduce

Build the pinned checkout's browser assets normally. Copy the two scripts into its `scripts/` directory beside the fixture modules, and use the existing browser-glyph test fixture. Run each script with:

```sh
CHROMIUM_EXECUTABLE=/path/to/chromium \
 ATLAS_NATIVE_RENDERERS=webgl,canvas ATLAS_NATIVE_VIEWS=1024x720,390x700 \
 ATLAS_MOTION_NET=1 ATLAS_NATIVE_OUTPUT=/tmp/detail-cycle.json \
 node scripts/measure-atlas-held-detail-cycle-0640-all.mjs
# Then repeat with scripts/measure-atlas-held-detail-pan-0640.mjs and a separate output path.
```

The JSON contains the comparison fields, close/release times, and coverage facts after excluding startup rail from gesture traffic. The harness records phase before invoking a Playwright click, so a network arrival labelled “reset” alone is not evidence of demand created after the reset was handled. No production file modified.