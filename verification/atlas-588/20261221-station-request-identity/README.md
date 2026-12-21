# Railway Atlas #588: station-composite request identity

December 21, 08:40 UTC. Local HTTPS fixture against `6de91b71beba7cce5240ed04e25cb4f5f73d5bc7`; graphical Firefox, distinct Canvas and WebGL profiles, zoom 16. No public provider traffic. Traces retain the full synthetic provider path and search parameters, browser-initiated fetch stacks, and station/rail render witnesses; the former trace had used only the pathname and therefore mislabeled nine requests per renderer as duplicates.

The first load in both renderers makes nine native requests and nine for the same coordinates with `?lang=en`. Each full URL occurs once. The same split appears during stationary restoration after a rail-only outage, while the warm repeat navigation has no provider transfers. Choosing the local language produces nine native requests total and no localized requests while both features render. A synthetic English-only name differing from the native name is selected by both Canvas and WebGL when English is requested. Thus the two URLs cannot in general be treated as interchangeable. WebGL checks the selected `atlas_name` on its rendered station, not only the station's raw `name`; Canvas records the actual label draw call.

Source join: the station label sources are wrapped in `atlasstation` by `styles/app.mjs`; `stationTile` in `styles/tile-labels.mjs` explicitly adds or deletes the language query. The active `stationEntrances` style source is drawn as supplied through the ordinary labelled-source path; it uses native bytes. `styles/rail-source-catalog.mjs` rewrites the logical endpoints to the shared physical composite pathname without dropping the query. `styles/request-pool.mjs` keys raw reads by the full normalized URL. Native mode therefore allows those sources to share a transfer; a language variant does not. The traces do not claim a warm cache hit at any single cache layer or establish that every supplier has the same variant contract.

Do not strip the language parameter or count these as retry churn. A future optimization must preserve both the selected label and all needed non-label source layers, across overlapping and disjoint source coverage; establish layer and cache-key equivalence before attempting reuse. Durable visited-area offline coverage is still open. No runtime code, deployment change, external tile load or production throughput claim.

## Replay

Copy `check-station-request-identity.mjs` into the pinned repository's `scripts/` directory. Run in graphical Firefox (optional `FIREFOX_EXECUTABLE` override), with the repository's fixture dependencies, and use a new profile for each invocation (the script does this). Run from the repo root:

```sh
ATLAS_COLD_ONLY=1 ATLAS_DISTINCT_STATION_NAMES=1 node scripts/check-station-request-identity.mjs > english-proof.json
ATLAS_COLD_ONLY=1 ATLAS_DISTINCT_STATION_NAMES=1 ATLAS_FIXTURE_LANGUAGE=local node scripts/check-station-request-identity.mjs > local-proof.json
ATLAS_CLEAR_HTTP_CACHE=1 node scripts/check-station-request-identity.mjs > baseline-proof.json
node verify-metrics.mjs
```

`receipts.tar.xz.b64` contains the three raw trace files and the metrics. Decode with `base64 -d receipts.tar.xz.b64 | tar -xJf -`. It excludes browser profiles, credentials, and upstream data.
