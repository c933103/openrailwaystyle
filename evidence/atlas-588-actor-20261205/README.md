# Atlas #588 — exact MapLibre 5.24.0 actor-transport fixture

Run from the Atlas repository root with pinned package-lock dependencies. No network, web provider, browser, WebGL or physical device is exercised by this fixture. The fixture compiles the actual npm package's VectorTileSource, TileManager, Actor, serializer and ajax transport under two controlled DOM realms; the worker media/type/decoder behavior is stubbed after the real request handoff. Timer-free retirement uses the exact VectorTileSource.abortTile call from TileManager's release path. The Atlas request pool runs unchanged.

```sh
node evidence/atlas-588-actor-20261205/fixture-build.mjs old
node evidence/atlas-588-actor-20261205/fixture-build.mjs bridge
node evidence/atlas-588-actor-20261205/fixture-run.mjs old
REQUIRE_CURRENT_WORK=1 node evidence/atlas-588-actor-20261205/fixture-run.mjs old    # expected exit 1
REQUIRE_CURRENT_WORK=1 node evidence/atlas-588-actor-20261205/fixture-run.mjs bridge # expected exit 0
```

Three formerly stale network starts vanish: queued/retired overlap candidate after only the first worker cancel delivery, late custom-protocol envelope, and removal while request transformation was unresolved. The other consumer of a shared URL completes with one provider read; symbol-fade and the actual overzoom parent request still complete. The per-load lease id survives the real serializations and request choice, and registry occupancy ends at zero. The bridge scopes the lease to atlasrail/atlastext in this experiment; no claim for every provider or other MapLibre source. The pre-transform guard is deliberately tested separately from the delayed cancellation transport. No extra delay or priority change.

This is an integration of pinned source modules into a deterministic fixture, not a production app patch. Real renderer tests must still cover the full worker decoder/actor and parent/child cache lifecycle, map/style replacement, renderer parity, genuine unseen return, steady pan and real observable timings. Before connecting a production wrapper to the Atlas vendor build, establish that reentrant reloads on the same tile object do not leak or invalidate the replacing lease; only intentionally cancelled requests should abort.
