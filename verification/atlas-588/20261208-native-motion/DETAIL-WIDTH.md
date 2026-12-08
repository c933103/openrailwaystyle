# Fixed-camera paint isolation

Follow-up to the cache baseline, on the same exact `770f83db469860d5bb7848090daf2e8bca233d80` build and native HTTPS fixture. Start directly at ground zoom **17.1**. Do not drag or zoom between measurements. Invoke the real More detail control from normal → high → highest → normal. Take the median number of blue pixels along columns containing blue in a fixed horizontal strip through the synthetic track. This is a raster count (not a CSS stroke-width estimate). Ignore empty columns; record viewport CSS transform, bounding box, center, rail visibility, and source requests separately.

| Renderer | Normal | Detail +1 | Detail +2 | Reset |
| --- | ---: | ---: | ---: | ---: |
| WebGL, both sizes | 6 px | 3 px | 2 px | 6 px |
| Canvas, both sizes | 6 px | 6 px | 6 px | 6 px |

The map footprint stayed 1024×720 or 390×700. The rail remained visible. In WebGL, the map DOM applies **1× / 0.5× / 0.25× / 1×** transforms ([CSS](https://github.com/c933103/openrailwaystyle/blob/770f83db469860d5bb7848090daf2e8bca233d80/styles/app.css#L20-L23)) while [applyDetail](https://github.com/c933103/openrailwaystyle/blob/770f83db469860d5bb7848090daf2e8bca233d80/styles/app.mjs#L1603-L1630) compensates with camera zoom and pixel ratio. The rail stroke itself scales with the resulting representation. In Canvas, [virtual tile/style zoom](https://github.com/c933103/openrailwaystyle/blob/770f83db469860d5bb7848090daf2e8bca233d80/styles/flat-mount.mjs#L192-L202) changes without that DOM scale, and [paint sizes use the physical camera](https://github.com/c933103/openrailwaystyle/blob/770f83db469860d5bb7848090daf2e8bca233d80/styles/flat-frame.mjs#L39-L45). The result is a paint-policy difference, not a symptom of the base rail transfer being dropped; no base rail composite was requested during the level changes. The detail implementation and its CSS are unchanged by #612. No paint policy was changed in this check. This does not establish station, platform, or label parity.

Copy `measure-atlas-detail-isolation.mjs` alongside the browser helpers in the exact checkout's `scripts/`, then run:

```sh
ATLAS_NATIVE_VIEWS=1024x720,390x700 ATLAS_MOTION_NET=1 \
  ATLAS_NATIVE_OUTPUT=/tmp/detail-isolation.json node scripts/measure-atlas-detail-isolation.mjs
```
