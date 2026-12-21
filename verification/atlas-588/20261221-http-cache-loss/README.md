# Atlas #588: separate the browser’s HTTP disk cache from installed shell storage

21 December 2026, 05:40 UTC job. Exact app baseline `6de91b71beba7cce5240ed04e25cb4f5f73d5bc7` (Atlas.14, build token `20261220-single-touch-pan`). The four paired Firefox profiles use the same browser, switch settings, application bytes, viewport class and cacheable synthetic rail/station data. This is the actual app and worker, not a synthetic shell; the data provider and outage are synthetic.

## Isolation

Both renderers paint the named visited station and line online under a controlling worker. After a clean full browser close, the intervention removes only `cache2` below the newly created fixture Firefox profile, not user files, service-worker storage or site data. The control does not remove anything. HTTP disk cache is enabled in both. The removed directory was populated (129 Canvas / 132 WebGL entries in the tested intervention profiles). Both the app HTTPS server and local tile proxy shut off bytes before the same profile is relaunched. Socket probes independently verify no Atlas or provider responses. No public provider was contacted.

The script records exact Cache Storage key/URL inventories before and after restart and requires them to match within each profile. It requires a worker-served app navigation, matching build identifier and loaded renderer, separately from rail geometry and the exact visible station name. Canvas observes paint calls on the live canvas; WebGL reads rendered features. Neither is a physical-device screen or a native home-screen launch.

| After restart | Canvas: kept / removed | WebGL: kept / removed |
| --- | --- | --- |
| Same service-worker shell (200) | Yes / Yes | Yes / Yes |
| Same Cache Storage URL inventory | 157 / 157 | 159 / 159 |
| Previously visited rail and station name offline | Both / Neither | Both / Neither |
| Previously unseen rail and station name offline | Neither / Neither | Neither / Neither |
| Previously unseen rail and station name after reconnect and new navigation | Both / Both | Both / Both |

The differential isolates loss of the HTTP cache: stable shell storage is not evidence that a previously viewed area remains available offline. This is deliberate removal of a populated cache, not a measurement of quota thresholds, eviction frequency or a particular device’s browser policy. Restoring the normal network is not evidence of durable offline tiles.

## Recovery in the same page

Two additional cache-removal profiles repeated the entire outage. When only the fixture network path was restored, the previously unseen camera painted its line and station **without navigation or interaction** in 3.70 seconds on Canvas and 0.88 seconds on WebGL (one observation each, polling cadence 125 ms, not comparative performance). Browser `navigator.onLine` remained true and neither page received an `online` event. This distinguishes ordinary retry in an already-open page from recovery induced by a reload.

## Replay

Build the exact commit, with its original lockfile, then copy the script beside the fixture modules under `scripts/`. Use Firefox under a virtual or real display with WebGL support; no existing browser profile is used. `FIREFOX_EXECUTABLE` can point to the Playwright-compatible Firefox 144.0.2 binary used here.

    node scripts/check-firefox-profile-cache-loss.mjs
    ATLAS_CLEAR_HTTP_CACHE=1 node scripts/check-firefox-profile-cache-loss.mjs
    ATLAS_CLEAR_HTTP_CACHE=1 ATLAS_STATIONARY=1 node scripts/check-firefox-profile-cache-loss.mjs
    node --experimental-vm-modules --test tests/{flat-recovery,flat-source-loader,rail-provider-recovery,sw-navigation-http-outage,sw-navigation-order}.test.mjs

The archive includes both renderers’ machine-readable results with build hashes, fixture-request traces, cache inventories and feature observations, plus the 95 passing focused tests. Decode with `base64 -d receipts.json.xz.b64 | xz -dc`. No production or provider configuration changed. Keep actual installed-app launch, tested storage-pressure behavior on supported devices, and installed-version migration open. Do not implement bulk prefetch from the public tile provider as a workaround.
