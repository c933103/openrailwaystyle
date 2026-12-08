# Warm WebGL detail changes: duplicate resize isolated; frame stall remains

Tested exact deployed app `770f83db469860d5bb7848090daf2e8bca233d80`, Chromium 158/Linux, software WebGL, DPR 1, 1024×720 and 390×700. The PWA-controlled app uses synthetic HTTPS tiles on loopback; the proxy cannot reach public providers. The same established gesture path warms every detail tile before a new page performs the traced native click. The fractional wheel event is a no-detail-change comparison, not the same rendering path.

The exact bundle's `applyDetail` writes CSS detail classes, calls `map.setPixelRatio` (which synchronously calls `resize`), then calls `jumpTo` with the compensated zoom. The MapLibre container ResizeObserver subsequently calls `resize` again and redraws. In the experiment, **only** an observer-origin resize with the exact same CSS/transform and backing-buffer dimensions is bypassed. The synchronous resize, genuine map events from the click, ResizeObserver's redraw call, tiles, CSS, styles and rendering remain unchanged. The guard is test instrumentation, not product code.

| View and repetition | Exact second resize (ms) | Diagnostic second resize (ms) | Largest sampled rAF gap, exact → diagnostic (ms) |
| --- | ---: | ---: | ---: |
| 1024×720, 1 | 12.86 | 0.07 | 116.7 → 100.0 |
| 1024×720, 2 | 12.16 | 0.08 | 100.1 → 116.6 |
| 390×700, 1 | 8.56 | 0.05 | 83.4 → 66.7 |
| 390×700, 2 | 7.72 | 0.05 | 83.3 → 83.3 |

All four exact/diagnostic pairs held the same route, camera, viewport, rail-area screenshot digest and visible layer list. 64 desktop or 32 phone-width detail requests per case hit ordinary browser cache, with **zero provider tile transfers**. In each ablation, exactly one redundant observer callback was bypassed. The first resize and jump still took roughly 9–13 and 12–14 ms, while direct canvas dimension assignment took at most 0.16 ms in these samples. Removing the repeat is a real CPU saving, but the largest frame gaps did not consistently improve, so this is **not** the complete stall cause or a device-performance claim. Browser trace reports repeated compositor main-thread frames and, in three exact cases, a 30–43 ms overlapping V8 optimization-thread task; coincidence does not establish a blocking dependency.

Detailed trace summaries include click-relative method times, ordered main-thread events, tile cache outcomes and visible rail/layout measurements. The two instrumented runs were sequential. No claim about independent pixels exposed by real viewport/DPR change or high-detail station/platform parity follows from this fixture. No application code changed.

## Reproduce
Copy the two `measure-atlas-detail-*.mjs` sources into `scripts/` in the exact repository checkout with its pinned fixture helpers and built browser assets. Use Playwright Chromium with software WebGL, OpenSSL and Python/Pillow.
```sh
CHROMIUM_EXECUTABLE=/path/to/chromium ATLAS_NATIVE_RENDERERS=webgl \
 ATLAS_NATIVE_VIEWS=1024x720,390x700 ATLAS_MOTION_THRESHOLD=1 ATLAS_MOTION_NET=1 \
 ATLAS_NATIVE_REPEATS=2 ATLAS_NATIVE_OUTPUT=/tmp/detail-trace.json \
 node scripts/measure-atlas-detail-trace.mjs
CHROMIUM_EXECUTABLE=/path/to/chromium ATLAS_NATIVE_RENDERERS=webgl \
 ATLAS_NATIVE_VIEWS=1024x720,390x700 ATLAS_MOTION_THRESHOLD=1 ATLAS_MOTION_NET=1 \
 ATLAS_NATIVE_REPEATS=2 ATLAS_DETAIL_TRACE_VARIANT=observer-equal \
 ATLAS_NATIVE_OUTPUT=/tmp/detail-observer.json node scripts/measure-atlas-detail-observer-ablation.mjs
python summarize-detail-0540.py /tmp/detail-trace.json
python summarize-detail-0540.py /tmp/detail-observer.json
```
