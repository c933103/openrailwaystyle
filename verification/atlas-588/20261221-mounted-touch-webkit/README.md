# Mounted Railway Atlas touch reversal in WebKit

2026-12-21 00:40 UTC check of #626 and #588. Both arms open the actual Atlas app from the #659 merge, `de16020a3d29daf8eb39d981a4e113c99382a577`, using the app's own map entry, styles, controls and handlers. HTTP runs on loopback, with empty synthetic tile providers. Exact inputs include the independently checked index, app, service worker, style data, CSS, controls, map model, cache module and both fixture helpers. The only behavioral arm substitution is the verified atlas.13 or atlas.14 vendor response. Linux WPE WebKit 27.2, software WebGL, Playwright 1.64.1. DOM events explicitly check `isTrusted=false`; this is not physical touch or native Chromium input.

## Outcome

| Viewport | Scripted gesture | atlas.13 return error | atlas.14 return error |
|---|---|---:|---:|
| 492 × 933 | Horizontal, 3 moves each way | 109.00 CSS px | <0.001 px |
| 492 × 933 | Diagonal, 12 each way | 27.51 px | <0.001 px |
| 492 × 933 | Diagonal, then touchcancel | 41.23 px | <0.001 px |
| 492 × 933 | New contact after cancel | 109.00 px | <0.001 px |
| 412 × 780 | Horizontal, 3 moves each way | 91.01 px | <0.001 px |
| 412 × 780 | Diagonal, 12 each way | 22.85 px | <0.001 px |
| 412 × 780 | Diagonal, then touchcancel | 34.48 px | <0.001 px |
| 412 × 780 | New contact after cancel | 91.01 px | <0.001 px |

All eight atlas.13 cases miss before the contact is released. All eight atlas.14 traces return while held and stay there. A two-move subthreshold prefix does not move the map in either arm. Both achieve outward movement of more than 250 CSS px without changing scale, bearing or pitch. Raw coordinates are in `result-webkit.json`.

## Replay

From the exact merged checkout with its ordinary `npm ci` and `npm run build` completed, run:

```sh
WEBKIT=/path/to/pw_run.sh PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs OLD_VENDOR=/absolute/path/to/maplibre-gl-5.24.0-atlas.13.js LIBGL_ALWAYS_SOFTWARE=1 node /absolute/path/to/replay.mjs > result-webkit.json
```

The two renderer SHA-256 pins are enforced before either arm starts. The helper's catch-all provider route also sees WebKit's internal `blob:` request. Treating that request as a synthetic provider response prevents the style becoming ready. The test lets Blob/data URLs follow their native route; `ATLAS_BLOB_ROUTE_NEGATIVE_CONTROL=1` disables that exception for the fixture control. This does not establish the cause of the different hosted failure in #619. It does not touch production code, publish assets, measure rail paint or transfer with real imagery, exercise pinch/terrain/inertia, or replace physical-device and deployment verification. Prior tile-demand evidence is tracked separately in #588.
