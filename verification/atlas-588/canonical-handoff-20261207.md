# Canonical tile handoff under zoom and detail

Production comparator: main `25c5a9ff3c16e6e1153a50459ef11b980c7594cd`, MapLibre atlas.5 digest `d8680fdaa15e2ed5345d3f913612ff4122b64d2a0487ef7175f137741c10018c`. Candidate atlas.6 digest `8ec05e0482b754be105a5fecc95c95db56c0d9db77f1c72ad56ae351f3bc7d70`. Chromium 158.0.8127.0, SwiftShader and Canvas, DPR 1 (1024×720 and 450×800); normal UI Zoom in / More detail. All requests were served by loopback or synthetic providers; no live railway map tiles.

Hold the initial rail URL capped at canonical z16 and one unrelated z16 signal read. Zoom in or raise detail to make z17 signal requests while the exact rail URL remains useful. Verify browser starts/finishes/aborts through release and then paint of the sole rail feature, not generic map activity.

| Renderer | Width | Input | Old rail starts | New rail starts | Obsolete signal abort, old / new | Rail painted, old / new |
|---|---:|---|---:|---:|---|---|
| webgl | 1024 | zoom | 2 | 1 | yes / yes | yes / yes |
| webgl | 1024 | detail | 2 | 1 | yes / yes | yes / yes |
| canvas | 1024 | zoom | 1 | 1 | yes / yes | yes / yes |
| canvas | 1024 | detail | 1 | 1 | yes / yes | yes / yes |
| webgl | 450 | zoom | 2 | 1 | yes / yes | yes / yes |
| webgl | 450 | detail | 2 | 1 | yes / yes | yes / yes |
| canvas | 450 | zoom | 1 | 1 | yes / yes | yes / yes |
| canvas | 450 | detail | 1 | 1 | yes / yes | yes / yes |

**Cause.** Representative desktop trace: MapLibre adds native UID 100 at visual overscaled z17, then retires old UID 6 at z16 in the same update. Both have canonical z16/32768/32768. The successor has not reached the provider pool after its async transform/worker boundary, so the old physical read loses its final reader and aborts. The successor downloads the same bytes in a new request. The corrected preflight reserves only an already-running exact provider URL before retiring the old generation; retired worker work and unrelated signal data still abort. The replacement reads and decodes through the existing path; there is no timer grace, retry, cache stretching or forced reuse of stale worker data. Custom request transforms and unproven URL overrides do not acquire a pin.

**Replay.** With the usual `npm run build` output available, run `node scripts/check-atlas-mixed-overlap-browser.mjs`, with optional `CHROMIUM_EXECUTABLE`. On a separately built exact main checkout, copy in only this regression script and set `ATLAS_OVERLAP_OBSERVE_ONLY=1` to capture the old behavior; running normally on old WebGL fails. See the adjacent event trace. Browser tests block the service worker; separate service-worker unit coverage confirms that a Canvas update does not strand a verified previous WebGL renderer offline. No claim about hardware pacing, all possible zoom transitions, or live deployment.
