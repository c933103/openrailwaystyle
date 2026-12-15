# GeoJSON completion owns both tile installation and readiness

December 15, 2026; #640 / #588. The original failure was reproduced on the exact served MapLibre 5.24.0 atlas.11 bundle SHA-256 0c50f49ef1c8edf21103b7c44faeb693579beb7c4f897d09384b9674482ed31d. Tests do not hit public glyph or rail providers. Headless Chromium 156, SwiftShader, 960×680, local synthetic GeoJSON and vector tiles, one pinned Latin glyph fixture SHA-256 8cacfee41fb15f2973bcab503f519e9ae8159ef77381d6331690d48a4355eb3f. Existing v5 TypeScript anchors: GeoJSONSource.loadTile/abortTile/onRemove and TileManager._loadTile/_tileLoaded. Browser traces record actual framebuffer pixels, rendered and source feature IDs, tile data events, and source/tile ready state.

## What a simple guard misses

While the original tile awaits Slow glyphs, an actual setData changes the IDs, removes the green symbol and (in old-first arms) makes the new tile need a third font range. The relay releases the old range before the new range in those arms, both with successful old range responses and with 503/local fallback. Other arms reverse the order or replace the data twice. Assertions check observed completion order, not just timer settings.

- Exact stock: in both early-old arms, old IDs [1,2,3] emitted source data with tile state loaded and source loaded **before** the new glyph finished. Stale green painted in three sampled frames per arm; the eventual clean replacement cannot prove correctness. In three late-old arms, deleted IDs and ink returned and stayed wrong after fractional zoom and far-pan return (8/7/10 captured stale frames here).
- Controller ownership gate that returns normally: no stale green paint, but **both** old-first arms emitted a source tile completion event for the affected tile while it was still loading and the replacement glyph was pending. A consumer seeing a data event still got a false completion signal for that obsolete parse.
- Lifecycle-aware scratch gate: outdated completion returns the existing Atlas TileManager atlasObsolete sentinel, on both fulfilment and rejection, so it cannot install data or emit a completion event. The current owner alone may clear the controller. All five browser race arms finished with the correct IDs after both zoom and far-pan return, **zero** stale frames and **zero** premature tile data events. It does not cancel a shared glyph read. The successful plain-empty path still commits an empty current tile, and a genuine current error still propagates.

## Controls and remaining acceptance

- Seven direct transition controls compile the exact matched stock completion sequence (replacing the surrounding generator yield with an await for the harness). They distinguish obsolete reject/resolve first, obsolete resolve last, abort, source removal, genuine current error and genuine current empty. This is low-level evidence for rejection and cancellation; the browser's 503 case exercises the normal local-glyph recovery path, not a rejected tile RPC.
- Remove and re-add the same source ID while a glyph waits: stock and guarded variants passed both browser arms. These are regression controls, not a separate demonstrated stock failure.
- 20 independent cold cases per build (40 maps) match stock precisely on settled visible pixels, query membership and source IDs/properties: vector and GeoJSON, split tile/source, shared tile, optional component absent. First-paint readiness delay on a shared tile is unaffected, and still belongs to #588.
- In total 59 completed Chromium maps, plus seven direct controls. Firefox 155 could not create a WebGL context in this environment (exhausted GL drivers); no Firefox pass claimed.
- This is an evidence-only branch and a scratch candidate, not a production bundle or site change. Next: GeoJSON worker-side parsing-cache supersession/abort review, then integrity-verified Atlas bundle/cache version update and deterministic test coverage for real dynamic Atlas layers. No close, merge, rollout, data source change or upstream contact.

Replay with pinned artifact and installed Atlas dependencies:
`ATLAS_PROJECT=/path/to/atlas ATLAS_VENDOR=/path/to/served-atlas.11.js ATLAS_CHROMIUM=/path/to/chrome ATLAS_GENERATION=1 ATLAS_VARIANT=guard node replay.cjs`.
Use variants stock/simple/guard; add ATLAS_READD_ONLY=1 for remove/re-add or unset ATLAS_GENERATION for cold controls. `ATLAS_VENDOR=/path/to/served-atlas.11.js node outcomes.cjs`. Saved traces correspond to those commands. `python3 verify.py` checks extracted traces in the same directory.
