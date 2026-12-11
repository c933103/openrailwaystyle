# Railway Atlas #588 / #631: distinguish station response wait from decoding

Baseline: exact deployed-source main `4f2e4803469d08ae243ed7f8ce6a6d08403d1764`, pinned Chromium headless shell 156.0.8078.4, 960×640 DPR 1, Mercator at Tokyo Station z15.15, terrain and irrelevant feeds disabled, Track counts left on. Pinned identical ODbL Geofabrik/OSM fixture used in the [Tokyo baseline](https://github.com/c933103/openrailwaystyle/blob/4a6fe6bcab8bce0876b2d5a04c4217e555c80c5e/verification/atlas-588/20261211-full-app-tokyo/README.md); all provider requests intercepted with loopback-fixture bytes. See attribution there. Not a live-provider load test.

## Response latency intervention on unmodified app

12 interleaved cold fresh-context trials: two per arm per renderer. Every trial completed 40 intercepted provider responses with the **same URL/size multiset and 272,358 fixture bytes**. Control held every response 15 ms; test arms added 500 ms *only* to the provider composite rail or station family, holding remaining work/settings unchanged. This is a sensitivity test, not an optimization, transport download budget, or simulated live ORM latency.

| Renderer | Treatment | First observed rail (ms, two trials) | First observed rail + station (ms, two trials) |
|---|---|---|---|
| Canvas | Control | 611, 561 | 794, 744 |
| Canvas | Station delay | 537, 591 | 1254, 1275 |
| Canvas | Rail delay | 1016, 1026 | 1299, 1226 |
| WebGL | Control | 2033, 1413 | 2067, 1463 |
| WebGL | Station delay | 1005, 1056 | 1455, 1523 |
| WebGL | Rail delay | 1571, 1649 | 1605, 1649 |

Frozen filmstrips use independent absent/rail-only/station-only/full visual controls; first witnesses use the same 25% threshold and retain preceding negative and first positive expected-display timestamps. Station delays left Canvas's first rail in the control range apart from minor sample jitter, but shifted the first combined frame by approximately 0.5 s. Rail delay also shifted first combined paint; it changed the queue's schedule, not just presentation of rails. The WebGL controls vary by 603 ms, so comparisons across arms do not establish an effect size or a renderer ranking. Within one delayed-station WebGL trial, tracks precede the station witness; this is a valid ordering, not a no-delay performance estimate.

## URL-level stage join on instrumentation-only copies

Four additional baseline replays, two each renderer, applied the separate diagnostic patch. Only local vendor bundles changed, not main or deployment. Clock alignment uses the page performance mark on Chrome trace's clock. Each of the 16 station localization operations joined to its exact composite URL and browser ResourceFinish ID: four visible station tiles per run at z15, all `lang=en`, no underzoom or fallback. Lower zoom, unrepresented scripts and optional derived transactions are not assumed equivalent.

- The station await (request admission, transport, buffering/validation and resumed code) took **36–149 ms in Canvas** and **149–277 ms in WebGL**. These overlap across tiles and are not summed as critical-path wall time.
- Reading the measured station geometries/properties took **at most 1.5 ms per call**; station label re-encoding **at most 2.1 ms per call**. The measured post-fetch rail routine max was **4.9 ms**, and measured Canvas vector wrapper and individual geometry/property layer decodes max **0.8 ms** and **1.1 ms** respectively. The Canvas envelope and geometry/properties intervals before first both totaled at most 4.3 ms even when adding their separate interval unions (an upper bound on removing these observed spans in these two runs, not a browser-wide CPU estimate).
- Logical station work resumed **0.6–73 ms after browser ResourceFinish in Canvas** and **8.5–113 ms after it in WebGL**. In the larger gaps, a main-thread microtask span overlaps **68–86 ms**. This is real shared browser work on the clock, not 68–86 ms of this station tile's measured decode. The gap can include response/validation/app scheduling, and a time overlap does not identify the microtask's code or prove it is avoidable.
- Trace message IDs associate WebGL worker callback/message timing, not tile method/identity or rendering GPU cost. Chromium's expected display is not physical presentation. Filmstrip steps can be wide, especially WebGL. The controlled fixtures retain rail and station marks, not proof of correct layout for every label.

**Decision:** no Wasm prototype for this observed Canvas decode or station localization path on first paint: the timed synchronous stages are too small here relative to the 50 ms end-to-end bar. Early visible tile delivery and the long post-response main-thread task are better leads. This does not reject Wasm for WebGL worker layout, dense/sparse contrasts, later gestures or a physical browser/device. Next replay separate fixture admission vs response/validation, identify the overlapped browser task with call stacks and exact request key, then test bounded scheduling/reuse (preserve coalescing, type/language fallback, station/rail pixels and inspection). Do not use 500 ms delay, a timer-only guard, or different feature output in production.

## Reproduce and restore

Verify the archive with `sha256sum -c frozen-inputs.sha256`, extract `tar -xJf frozen-inputs.tar.xz`, and run the following with NumPy and Pillow:

```sh
python supply.py frozen/verified frozen/controls > baseline-replay.json
cmp freeze-baseline.json baseline-replay.json
python supply.py frozen/stages3 frozen/controls > stages-replay.json
cmp freeze-stages.json stages-replay.json
python stage.py frozen/stages3 stages-replay.json > stage-join-replay.json
cmp stages-summary.json stage-join-replay.json
```

Retained inputs are projected audit traces, not full browser sessions; original trace hashes, screenshots used, relevant event/message/request IDs and matched numeric measurements are retained. No browser profile or unrelated activity is stored. For independent capture, use the pinned checkout/dependencies and the fixture from the Tokyo baseline, place `atlas-tokyo-supply.local.mjs` in `scripts/`, set `CHROMIUM_EXECUTABLE`, `ATLAS_DATA`, `ATLAS_TRACE=1`, `ATLAS_COLD_ONLY=1`, and a new `ATLAS_OUTPUT`. The 500 ms batch uses `ATLAS_DRAIN_MS=1200 ATLAS_DELAY_MS=500 ATLAS_MODES=webgl:on:none,canvas:on:none,webgl:on:rail,canvas:on:station,webgl:on:station,canvas:on:rail,canvas:on:none,webgl:on:none,canvas:on:rail,webgl:on:station,canvas:on:station,webgl:on:rail`. For the separate stage diagnostic, apply `instrumentation.patch` only to a throwaway exact checkout with dependencies, rebuild with the pinned browser build script, and use `ATLAS_DRAIN_MS=1100 ATLAS_MODES=webgl,canvas,canvas,webgl`. Use the prior control data or regenerate the four visual controls from the [previous verified evidence](https://github.com/c933103/openrailwaystyle/blob/9df644fe63ec7dc05b08ac7578e93949540a618b/verification/atlas-588/20261211-chromium-first-both/README.md). Run `freeze.py` with destination, raw run directory (`verified` and `stages3` children) and raw controls directory. Do not use these marks as a production change.
