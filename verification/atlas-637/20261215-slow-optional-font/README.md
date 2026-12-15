# What waits for a slow optional IVS font?

#637 and #588 follow-up, Chromium 156 SwiftShader, loopback only. Uses the same exact v6.22.0 pinned upstream bundle and test-only pair-aware font choice as the preceding evidence. No shipped Atlas or provider change. Four cold browser starts per cell and balanced 0/650 ms hold order, 64 maps. Two browser batches overlapped near their boundary; timing medians are descriptive, not speedup claims. The primary result uses ordering within each run.

The scene contains one exact IVS (U+6CE8 U+E0102), an unrelated two-character station name, a rail line sharing the ordinary name's tile, and a separately sourced rail control. Layout changes isolate the variant to a separate GeoJSON source or to a neighboring z6 tile (zero feature buffer). The no-pair control uses the nominal base and never requests the preview. On each render callback the test reads four nonoverlapping colored framebuffer crops and checks the rendered feature IDs; it does not measure physical presentation. The exact ordinary-name alpha hash can differ across the placement controls even though ink counts agree, so checks compare **full vs shard and hold/no hold within each configuration**. The IVS crop and both rail crops agree across all IVS layouts.

| Painted before the deliberately held font response ended | Ordinary station | Nearby rail | Separately sourced rail |
|---|---:|---:|---:|
| Variant shares the tile | 0/8 | 0/8 | 8/8 |
| Variant in another tile, same source | 8/8 | 8/8 | 8/8 |
| Variant from a different source | 8/8 | 8/8 | 8/8 |

The 15,202,540-byte original SC preview and a 2,464-byte one-pair OTF paint the same exact variant in this fixture. The same-tile wait still occurred with the tiny payload: reducing transfer size does not remove waiting for the response. [The v6.22.0 worker](https://github.com/maplibre/maplibre-gl-js/blob/v6.22.0/src/source/worker_tile.ts#L138-L202) awaits glyph/icon/pattern/dash dependencies before returning the tile, and [the main glyph manager](https://github.com/maplibre/maplibre-gl-js/blob/v6.22.0/src/render/glyph_manager.ts#L156-L170) returns its batch after all requested glyphs. This accounts for the shared-tile effect and separate-tile isolation here. The runtime fixture is not an assertion that the deployed Atlas engine waits this way for IVS.

Next: test a generation-bound delivery path that can keep geometry and ordinary names usable while an optional exact sequence is pending, preserving settled identities and fallback. A second source was an isolation control, not a recommendation to duplicate station data. Capacity of real shards, initial physical-device results, late/failed font recovery, rapid pan/zoom, and station-placement/collision parity remain separate acceptance gates.

## Replay

Use official npm MapLibre GL JS 6.22.0 extracted as `package/` here, plus `ATLAS_IVS_INPUTS`, `ATLAS_CHROMIUM` and `ATLAS_PROJECT` from the preceding immutable receipt. No font or npm binaries are committed. With the same FontTools build:
```sh
python make-shard.py "$ATLAS_IVS_INPUTS"
node timing.cjs > timing.jsonl
ATLAS_ONE_PAIR=1 node timing.cjs > timing-shard.jsonl
python verify.py > summary.json
```
ResourceTiming verifies actual returned bytes and the font response end on the same page clock as the sampled renders. Node-side request timing is retained but not used for the ordering decision.
