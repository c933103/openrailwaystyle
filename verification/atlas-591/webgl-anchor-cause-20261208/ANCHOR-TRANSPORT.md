# Native WebGL station-anchor transport prototype

This follows the shaped-label diagnosis in [ANCHOR-FRAME.md](ANCHOR-FRAME.md).
It is evaluation code, not included in production builds.

The native worker creates one collision box with the whole mixed-script
footprint. The prototype adds a sparse, per-text-box sidecar to SymbolBucket
for a station shaper's independent reference rectangle. In the worker, the
reference receives the native padding, scaling and per-edge integer
quantization. The existing transferable codec carries the sidecar to the main
thread. The main thread uses the new dimensions for variable-anchor shift and
persists those same dimensions for replay. The collision index and debug box
continue using the full original extents, not the smaller reference box.
Unmarked, line-aligned and rotated labels retain native placement.

Run with the already built, hash-pinned Atlas MapLibre 5.24.0 atlas.7 asset:

```sh
node verification/atlas-591/webgl-anchor-cause-20261208/check-native-anchor-bridge.mjs \
  styles/vendor/maplibre-gl-5.24.0-atlas.7.js
```

The fixture supplies independent shaping metadata and runs isolated instances
of the exact original and patched packed runtime. It uses native collision
storage, transfer serialization, deserialization and candidate placement.
Only the final projection/collision response is stubbed, so this does not
measure actual collision rejection or glyph paint. The test calls the
candidate recording helper directly, not a production layout invocation.
All 270 cases retain collisions, replay and feature index. The 54 explicitly
managed cases include six centered cases with no baseline drift. The old
layout drifts in the other 48, the prototype in none. The reference is not
yet produced by the production station shaper. That and browser frame,
fallback, paint and actual served-track tests remain separate acceptance
work. Nothing changes in existing app or build files.
