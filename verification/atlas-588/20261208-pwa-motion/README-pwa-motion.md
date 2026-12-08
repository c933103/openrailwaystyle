# Service-worker controlled pan and zoom — Railway Atlas #588

Exact deployed source: `770f83db469860d5bb7848090daf2e8bca233d80` (app `20261208-optional-imagery-startup-1`). Production app, worker and Canvas bundle were verified separately [on #588](https://github.com/c933103/openrailwaystyle/issues/588#issuecomment-7505995697); the gesture measurements below ran against loopback HTTPS, not the live map or public OpenRailwayMap. The synthetic proxy has no outgoing upstream route. Chromium 158 on Linux with software WebGL, DPR 1; neither the phone-sized viewport nor the active worker claims to be a physical phone or an OS-installed standalone app.

Each renderer/viewport gets a fresh context. First load registers the site's own service worker. Navigations after closing that page require a non-null controller and both synthetic rail and station at startup. Then exercise real pointer drag out and drag back, a wheel step below the next tile-zoom threshold, the Zoom in button crossing it, and More detail. Both drag start points must hit the map canvas, camera motion and return are checked, and every gesture sample must paint rail ink. The first and repeat paths share a browser context/cache but not a document. The third navigation deliberately drops only the app-origin connection at the socket with normal browser HTTP cache disabled by CDP, leaving the synthetic cross-origin provider online. It tests shell recovery while tile traffic is possible, not fully offline use.

The service worker's fetch handler intentionally bypasses ordinary cross-origin rail tile URLs: versioned shell and selected fonts use Cache Storage, whereas reuse of repeat tile requests in this test is browser HTTP caching. Actual navigation and gesture data distinguish server arrivals from browser cache and worker flags. A zero new provider request during return is not itself evidence of a service-worker tile hit. Rail-ink counts are assertions of visible synthetic rail, not a full label/layout parity test.

## Reproduction
With the exact source checked out, run the normal project build; copy the archived fixture into `scripts/` as `measure-atlas-pwa-motion.mjs`. Use supported Node, installed Chromium, OpenSSL and Python/Pillow. Do not replace the loopback proxy with the public provider.

```sh
CHROMIUM_EXECUTABLE=/path/to/chromium ATLAS_MOTION_THRESHOLD=1 ATLAS_MOTION_NET=1 \
  ATLAS_NATIVE_VIEWS=1024x720,390x700 ATLAS_NATIVE_OUTPUT=/tmp/pwa-motion.json \
  node scripts/measure-atlas-pwa-motion.mjs
```

Open: physical device frame pacing and standalone installation, terrain, genuinely dense label behavior, and visual detail parity. Do not compare timing between rendering backends as hardware performance.

## What the three states isolate

First-path and repeat use the same shell version. Any difference in tile transfers follows which URLs the ordinary browser cache has already seen, not whether the service worker controls the page. The outage navigation exercises failure separately: the worker serves the saved shell while the provider can still answer new tile requests. Taken together these cases guard against declaring a repeat fully offline based on a controlled page and a visible map.

Asset SHA-256: app `0bcd0ef0d0a1cffa576485a883409fc487b353b91e0373916990a6f9ebdd3947`, worker `cec1de89d9c0ebb2b2de9aab762f8b334e588431e31b5d948def3250e3bfaa4d`, Canvas `32aa7c21e8ca090a86c993ffed1c14f7b8fd05988cee9172df0c69e7b53fc21c`.

## Results

16 navigations (four installs and 12 controlled pages), 60 gesture legs. All 16 navigations found the synthetic station plus visible rail, and all 60 gestures retained visible rail. Each of the four online repeats reproduced the five first-path rail-area image hashes under the same renderer and viewport.

| Gesture | First controlled path / origin down with browser HTTP cache disabled | Controlled repeat, browser cache warm |
| --- | ---: | ---: |
| Pan to previously unseen columns | 15 requests | 0 transfers; 15 browser-cache hits |
| Pan back | 0 requests | 0 requests |
| Fractional zoom | 0 requests | 0 requests |
| Cross into z17 | 16 requests | 0 transfers; 16 browser-cache hits |
| More detail, same camera | 64 desktop / 32 phone-width | 0 transfers; 64 / 32 browser-cache hits |

No gesture tile response in any stage reports service-worker delivery. With the app origin down, the shell worker returned HTTP 200 despite observed connection drops on the actual navigation, and the synthetic provider transferred the center rail tile again in every view. **Failed visual parity check:** desktop Canvas startup and all five motion ROI hashes differ during the origin outage even though the station gate, rail ink and camera movement passed. Both WebGL sizes and phone-width Canvas reproduced their online ROI hashes; no claim of parity for desktop Canvas outage or diagnosis of which pixels changed. The input deliberately drops optional app-origin manifests as well, so the cause cannot be inferred from the hash alone. Inspect pixel differences and isolate the failed asset/label path before any product change. A useful next follow-up is a same-camera pixel diff while dropping the navigation alone versus each optional app-origin response family.

Machine-readable [summary](pwa-motion-summary.json) and [navigation and CDP traces](pwa-motion-traces.json.gz) are fixture data. The validator deliberately keeps the desktop-outage mismatch as an explicit result rather than passing it as pixel parity.

Trace SHA-256: `3ae5d6dddae4d671ee6699989dfdee7a4d86430d4e4cb80cd705f0eb21be7bb3`.
