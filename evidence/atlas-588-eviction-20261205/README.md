# Atlas #588 — retain reusable tiles, retire evicted requests

This extends the controlled MapLibre 5.24.0 actor-transport fixture on exact Atlas main e4612c11ca253e90eb9e97e72ca6efc10d41b6fc. It compiles MapLibre's installed source files, including VectorTileSource, TileManager, TileCache, Actor, worker request transport and serialization. JS DOM realms simulate the browser and worker, the request pool is Atlas's actual code, the remote provider is a deterministic local Response mock, and worker decoding after the request is stubbed. No real renderer, production or upstream service was changed or used by the fixture.

A loaded tile that is refreshing after expiry still has reusable vector data. Ordinary view removal moves it to the out-of-view cache without calling abortTile. The previous main-thread lease sketch retired only at abortTile. Clearing the source then resets the real cache and calls unloadTile, but the earlier sketch lets either a late worker envelope or an unfinished request transform reach the provider. In the two-map case it lets the evicted map join the still-live map's read, even though the provider still sees just one GET. Connection count alone misses that wrong admission.

The revised candidate marks actual unload/eviction as the terminal ownership event with a weak-key tombstone, retires and aborts an active Atlas rail/text lease, and checks the eviction state again when a pending transform settles. It does not retire on cache entry: reentry takes the same pending tile out of TileCache and completes once. No timeout, provider-specific coordinates or admission delay. It keeps a second map's independent lease and the existing duplicate URL coalescing. Vector-data expiry and stale-disposal behavior for non-Atlas protocols are not changed in this fixture. Multiple concurrently active expiry generations of the same tile object, true browser decoding, production vendor bundle integration and WebGL/Canvas matched-camera measurements are still open.

Run from the repository root with the pinned lockfile installed:

```sh
p=evidence/atlas-588-eviction-20261205
node "$p/fixture-build.mjs" bridge  # prior exact actor-path sketch, adapted to expose TileCache
node "$p/fixture-build.mjs" evict   # candidate including unload/evict
for name in cache-evict-after-worker-start cache-transform-eviction two-map-shared-eviction; do
  CASE="$name" REQUIRE_CURRENT_WORK=1 node "$p/fixture-run.mjs" bridge # expected exit 1 each
done
REQUIRE_CURRENT_WORK=1 node "$p/fixture-run.mjs" evict # expected exit 0, all nine cases
node --test tests/*request-pool*.test.mjs            # actual pool unchanged
```

Result: both disposed-path races are rejected before provider start (1→0 each). In cache reentry one request starts, one callback draws, and the same tile object survives. In the two-map case admission changes from two consumers to one while the survivor still draws and provider requests remain one. All nine cases pass on the experimental fix; every case has zero leftover leases. Original request-pool tests: 31 passed.
