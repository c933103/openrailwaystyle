# Railway Atlas #588: bind visited station bytes to their source release

2026-12-21 11:40 UTC; exact main 6de91b71beba7cce5240ed04e25cb4f5f73d5bc7. This is an offline-cache qualification step, not a deployed fix.

The Atlas-hosted, ODbL worldwide station-point overview is a narrower pilot than the upstream provider. The app's Canvas and WebGL paths share prepareWorldStationOverlay/TileBundleReader. Pages stages the station files from one immutable data-branch commit at build time; main currently requests the manifest, index and archives at separate, unversioned paths. The completed producer snapshot at afff8ea3256fa57e53959a28bb424a833a282ed0 has a tilesDigest for the entire snapshot, not an index of expected member bytes. The loader validates completeness, schema and index shape but does not bind the later bundle to that release. That distinction matters when adding a cache that persists beyond a shell change.

## Controlled test

The exact producer builds ordinary gzip + ATB1 + MVT archives for two stations. Releases A and B have identical counts and byte-identical index JSON, but distinct station IDs, geometry and compressed bytes. The exact runtime accepts A manifest/index with B archive and returns B's valid MVT; the inverse returns A. Separate coherent A+A and B+B controls return their own station. A fixture-only expected-member hash guard accepts coherent pairs and rejects both cross-pairs. An uncached 503 is still an error; the invalid index test still disables the optional source. See results.json. No production network or upstream tile requests are used.

For the module replay, copy replay.mjs into the root of that exact main checkout after installing its pinned dependencies, then run node replay.mjs. The fetch adapter is synthetic; the station producer, state/manifest validation, bundle reader, gzip decompression and returned MVT are real. This test demonstrates eligibility/identity, not physical-browser performance, installed upgrade or a deployed incident.

## Production acceptance left open

1. Publish a revisioned root or a manifest-bound per-member index from the staged first-party source. Pin the verified manifest/index and cache entries to dataset ID, release, exact variant (including language if applicable), and member. Never fetch all archives just to verify one visible bundle. Do not alias provider URLs or assume permission to persist upstream data.
2. During upgrades, preserve the prior complete dataset or fall back to standard markers until the requested release is ready. Never satisfy a missing new-generation member using bytes from an old generation. Keep source-specific fallback and copyright attribution.
3. Test positive reuse and rejected mismatched members for both renderers, persistent browser restarts, old/new shells, unavailable prior releases, partial writes, no-store and storage-pressure eviction. Then separately measure offline frames, loading and drawing across pan/zoom/detail with covered data.

## Mounted Firefox Canvas cross-check

The same failure reaches the installed map code path (not a standalone PWA): headful Firefox 144.0.2, Playwright 1.57.0, service worker disabled, 960 × 640 CSS px and DPR 2, z4, synthetic localhost. The matched old and new runs each painted their station and opened its OSM node from the map. With old manifest and new bundle the map painted and opened the new node, even though the observed bundle digest differed from the fixture manifest. No public requests; unrelated optional data endpoints are deliberately absent. WebGL-mount and a modeled installed-cache transition were not run. To reproduce, build the exact main assets including contour/Google stubs or optional bundles as normally provided, copy mounted-canvas.mjs into scripts/, and use the pinned compatible Firefox/Playwright pair (or use the supported browser version paired with the installed Playwright). The browser script observes actual station pixels and DOM inspection details independently of the module replay.
