# Independent renderer liveness controls for #588

This diagnoses the isolated MapLibre reference check. It does not modify the app, acceptance deadlines, renderer bytes, shipping asset version, or publisher. No public tile/provider requests are permitted. The local server provides synthetic rail tile bytes, the pinned Atlas renderer, and timing endpoints.

The same worker payload extracted from that pinned renderer receives only the observer tail. Compare native same-origin worker loading with direct Blob in Chromium and with the existing page-evaluate/Playwright Blob replay in WebKit. The runner receives:

- ordinary page timer and animation-frame pulses sent to local HTTP;
- actual MapLibre worker pulses sent directly to local HTTP, not forwarded through the page's JavaScript;
- native HTTP rail starts/completions and, for replay only, separate interception/fulfilment events.

The checks start with a loaded and pixel-verified rail. On the same run, hold only the page's main thread, only that real worker, then only a set of new zoom-tile responses. Assert that the other channels keep reporting in each case. After the hold the fixture must settle at real zoom 3 and query its synthetic rail. This distinguishes three controlled faults; it does not recreate or explain the intermittent Berlin/Paris failure. If all browser channels stop together, do not assert a worker deadlock from silence: inspect browser lifecycle, host timing and transport first.

Local witness: packaged Chromium 140.0.7339.0, both worker transports, rail RGBA [19,19,19,255]. Page hold: page 0 / animation 0 / worker 6 pulses. Worker hold: page 6 / animation 6 / worker 0. HTTP hold: page 6 / animation 6 / worker 6 / tile finishes 0 until release. Both local transports used the same extracted worker SHA-256 and no public egress. The old pending-request-only signal cannot distinguish the first two holds, even though the new channels can. Hosted WebKit remains a separate check, not desktop Safari, and the published-world readiness gate stays unchanged.

Run from the repo root after `npm ci && node scripts/build-browser.mjs`.
Use `WITNESS_ENGINE=chromium` or `WITNESS_ENGINE=webkit` and set `WITNESS_OUTPUT` for the JSON receipt.
