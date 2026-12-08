# #588 startup timing: borrower-callback isolation

A directional WebGL delta in [the first-rail-frame receipt](first-rail-frame-20261208.md) could have been introduced by the retention callback. This is a narrowly controlled follow-up, not a general speed comparison.

Copy the exact #611 candidate packaged style directory to a separate local test root. Change only `map._atlasRetainTileRead = labelProtocols.retainTileRead;` to `map._atlasRetainTileRead = undefined;` in that copy. Directory comparison showed only `styles/app.mjs` differed. On app blob `a907e62bc37f692535ba1372f99d2b3bcaab5fec`, off app blob `1170ca7bba70c8e9789034adccb38e6f1a0b2a4d`. The native renderer and all provider bytes are unchanged on both sides. This intentionally does not revert any surrounding native admission, worker scheduling or browser shell changes. The setting is not a proposed product change.

Apply the [temporary trace changes](retain-callback-ablation-20261208.patch) only in the experiment checkout. Use the same loopback synthetic provider, browser, map, hold and viewport as the prior receipt. Sequence: on/off/off/on/on/off/off/on, with one fresh desktop and one fresh phone-size WebGL run in each batch. Use the browser's request completion timestamp relative to the page's time origin, rather than assuming action-time equals response completion. Include original release-to-rail observations for reference. The first render-hook observation is not user display latency.

| View | Callback on, response-end to first rail (median; min–max ms) | Callback off, response-end to first rail (median; min–max ms) |
| --- | ---: | ---: |
| 1,024 × 720 | 68.5; 55.8–76.8 | 76.0; 48.3–84.7 |
| 450 × 800 | 76.2; 72.2–88.2 | 93.4; 63.1–108.7 |

All 16 tests showed no rail before release, one physical target start and finish, and the expected final painted line. There is no evidence in this experiment that disabling the callback recovers the earlier latency gap; the small sample does not establish a speed improvement with it enabled. The remaining useful comparison is to vary the broader native admission/worker changes independently while tracing parse and renderer scheduling. See [raw measurements](retain-callback-ablation-20261208.json). No live tiles, patch, deploy or issue closure.
