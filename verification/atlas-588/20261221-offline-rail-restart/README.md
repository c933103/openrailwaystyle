# Railway Atlas #588: offline rail and station recovery is conditional on the browser cache

21 December 2026, :40 UTC slot. Tested the actual Atlas app and service worker on exact main `6de91b71beba7cce5240ed04e25cb4f5f73d5bc7` (the prior release plus a CI-only touch test). Core source, fixture and lockfile Git blob IDs were checked against this commit; the built atlas.14 renderer had SHA-256 `3b84f89a64435154945a11d90ec4b227fd86f4aeec6be5fa49749e41b32ec186`. Firefox 144.0.2, Playwright 1.64.1, Linux virtual display, software WebGL. This is not an installed home-screen application or device test.

## Method

Two synthetic z16 areas have separate lines and named stations. Both renderers must paint the first area online. After the worker controls the page, navigate back to that area online, cleanly close the full browser process, and relaunch the same persistent profile. Deny HTTP responses from both the Atlas origin and the synthetic tile endpoint and verify those denials independently. The test uses normal browser network/cache behavior, not Playwright request routes, since routing can disable HTTP caching. All HTTPS destinations other than the Atlas loopback origin are sent to a loopback fixture; the proxy does not resolve or connect to any upstream host. No public-provider egress.

After restart, read the visited area and a previously unseen area separately. Require a worker-served 200 shell and the expected application version, not just a successful navigation. Canvas checks the rail stroke and exact station-name draw in the current canvas frame; WebGL queries the rendered rail and station layers. The unseen area must be unpainted during the outage and show its own fixture rail and name after reconnecting. These are render-stage witnesses rather than screenshot comparisons or physical-display measurements.

## Results

| Provider response / Firefox storage | Visited area after restart, Canvas / WebGL | Unseen area while offline | Unseen area after reconnect |
| --- | --- | --- | --- |
| Public cache, max-age=3600; disk cache enabled | Rail and station / rail and station | Neither, both renderers | Both, both renderers |
| Same cacheable response; disk cache disabled | Neither / neither | Neither, both renderers | Both, both renderers |
| No-store on the same vector tile bodies; disk cache enabled | Neither / neither | Neither, both renderers | Both, both renderers |

The service worker reopened the shell in every offline navigation. It does not take ownership of these cross-origin rail/station tile responses: the guard in `styles/sw.js` passes them to the normal browser fetch path. Turning off disk cache or changing only tile cacheability removes the recovered rail and station data, without changing the shell or online geometry. This is a paired cache-retention experiment, not evidence of the production provider's actual cache directives, long-term storage or eviction behavior. Do not count bytes by the early paint phase as a warm-cache miss rate: late cold requests may finish after the first paint witness. No public build, provider, data, runtime, service-worker or deployment change.

Next acceptance: a real supported installed launch with local/provider data and a bounded cache/eviction case. Test fresh version switching from an actual installed profile separately; a working shell or recent HTTP-cache entry does not establish durable offline map data. Keep #588 open.

## Replay

From the exact commit run the normal locked install and app build. Copy `check-native-offline-rail.mjs` to the checkout's `scripts/` directory so it can import the existing fixture helpers. Use a fresh compatible Firefox binary under a display with software WebGL where needed. OpenSSL only generates the synthetic fixture's own local HTTPS certificate; the test's trust setting is scoped to its isolated profiles.

    FIREFOX_EXECUTABLE=/path/to/firefox node scripts/check-native-offline-rail.mjs
    FIREFOX_EXECUTABLE=/path/to/firefox ATLAS_DISK_CACHE=0 node scripts/check-native-offline-rail.mjs
    FIREFOX_EXECUTABLE=/path/to/firefox ATLAS_PROVIDER_NO_STORE=1 node scripts/check-native-offline-rail.mjs

Raw receipts are bundled as an xz-compressed JSON file encoded in base64 so GitHub's text API can be used. Decode with `base64 -d receipts.json.xz.b64 | xz -dc`. The summary retains exact source hashes and per-mode feature results. A parallel/fresh-display attempt had an Xvfb accessibility failure; it is not a product result. The completed controls ran on qualified virtual displays.
