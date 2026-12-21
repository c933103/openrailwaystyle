# Railway Atlas: trusted Firefox touch reversal

**2026-12-21 01:40 UTC slot · #626, #588.** Compare Firefox-issued touch events on the actual Atlas WebGL entry from deployed commit `de16020a3d29daf8eb39d981a4e113c99382a577`. Both arms use the same loopback app/CSS/style and empty synthetic map providers; the only arm-specific response replaces the renderer with exact atlas.13 or atlas.14 bytes. Git source entries checked against that commit are in `source-tree.txt`; renderer SHA-256 is enforced in the replay and recorded in the JSON. No automated traffic reached public map providers.

Firefox 144.0.2, Linux software WebGL, Firefox revision 1497 / Playwright 1.57.0. Firefox's WebDriver/Marionette pointer actions drive the map canvas directly; all observed touch events report `isTrusted=true`. No DOM-dispatched TouchEvents or camera setters drive the gesture. Four fresh contexts, two viewports, z16.2; no terrain, inertia (reduced motion), or multiple contacts. Each test checks the small prefix doesn't move the camera; the outward leg moves it by >250 CSS px; camera scale, bearing and pitch do not change; and the original anchor is recovered before release and after settle. The last gesture reacquires after a normal release, not a cancellation.

| Viewport | Gesture | atlas.13 settled return error | atlas.14 settled return error |
|---|---|---:|---:|
| 492×933 | Horizontal, 3 moves each way | 109.00 CSS px | <0.001 CSS px |
| 492×933 | Diagonal, 12 moves each way | 27.51 | <0.001 |
| 492×933 | Diagonal, 8 moves each way | 41.23 | <0.001 |
| 492×933 | Horizontal, fresh contact | 109.00 | <0.001 |
| 412×780 | Horizontal, 3 moves each way | 91.01 | <0.001 |
| 412×780 | Diagonal, 12 moves each way | 22.85 | <0.001 |
| 412×780 | Diagonal, 8 moves each way | 34.48 | <0.001 |
| 412×780 | Horizontal, fresh contact | 91.01 | <0.001 |

A separate repeat returned the same eight old failures and eight fixed passes. The earlier synthetic WebKit gestures checked cancellation; this Firefox experiment replaces neither a physical-device test nor installed-site touch and offline acceptance. It does not measure tile admission, map feature paint, frame pacing, or startup performance.

## Replay

From the pinned Atlas checkout, build the ordinary browser assets. Run with the Firefox binary that matches Playwright 1.57 and a working software-WebGL display (e.g. Xvfb), and ensure that the default loopback Marionette port 2828 is free. The replay opens a temporary session and only uses the loopback map fixture.

```sh
REAL_FIREFOX=/path/to/firefox \
PLAYWRIGHT_MODULE=/path/to/playwright-1.57.0/index.mjs \
OLD_VENDOR=/path/to/maplibre-gl-5.24.0-atlas.13.js \
LIBGL_ALWAYS_SOFTWARE=1 node /path/to/replay.mjs > native-firefox.json
```
