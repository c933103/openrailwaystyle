# Atlas #588 — overlapping expiry reloads

Follow-through to the cache-eviction fixture, still exact MapLibre 5.24.0 TS sources and actual Atlas request pool. Simulated worker response/decoder after the actual message handoff; no browser screenshot or production result.

A single tile object can have two outstanding network generations. The real TileManager._reloadTile(tile, 'expired') changes the state to expired; VectorTileSource then starts another request instead of using the generic already-loading queue. The abort/eviction candidate's one-active-token invariant throws on the second generation. Reproduced with a useful prior in-flight expiry request and the actual TileManager reload method. This is a regression in that candidate, not a newly proven production crash.

This revision keeps separate tokens and native controllers per actual load. Both same-URL requests share one read through the actual unmodified pool. Only the newest generation may apply the returned data; older completion cannot delete a later request controller. Genuine eviction aborts both matching provider subscribers and native actor requests. The native Actor deliberately leaves a cancelled promise pending, so the disposal test checks that actor callbacks, queued worker work and lease records are released, not that upstream's Promise semantics change. Weak ownership records do not retain destroyed tiles.

From the repository root with pinned npm dependencies:
```sh
p=evidence/atlas-588-expiry-20261205
node "$p/fixture-build.mjs" evict
CASE=expiry-overlap-retain REQUIRE_CURRENT_WORK=1 node "$p/fixture-run.mjs" evict # expected exit 1
node "$p/fixture-build.mjs" gen
REQUIRE_CURRENT_WORK=1 node "$p/fixture-run.mjs" gen # all 11 expected pass
```

The added retained test coalesces both admissions into one provider read, applies the latest callback once and leaves no active leases or actor callbacks. The added removed test evicts both generations and applies neither callback; no active leases, actor callbacks or queued work remain. The earlier nine cases still pass. Production MapLibre asset integration and comparisons on real WebGL/Canvas remain open. Different URLs / style epochs across overlapping expiry generations have not been exercised.
