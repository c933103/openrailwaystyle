# Atlas #588: overlapping WebGL station-name demand

Dec 16, 2026, 23:40 UTC slot. Chromium headless with SwiftShader and the served MapLibre atlas.12 module used real WebGL symbol placement. The application excerpt came from served app.mjs with SHA-256 637d030962bb052199e907aace26df83fe3c020ca1bde0a93fc2f05bee19fcec, associated with main 0689d079c27b7d13c1b61e8f09c55327e0f439f9. Synthetic only: delayed tile adapter responses and injected inspector state; no public provider requests or timing claims.

The old viewport requests node-1 and way-1, the new one way-1 and relation-1. All share the pending first tile, which returns empty; a neighbor names all three. The same experiment also replaces the GeoJSON source while the tile is pending or keeps node-1 open in the inspector. The final camera reveals the cached source only, without issuing a new application request.

| Case | Function-level tile lookup attempts, stock → candidate | Underlying adapter reads |
| --- | ---: | ---: |
| Partial overlap | 8 → 7 | 2 → 2 |
| Source replaced | 8 → 6 | 2 → 2 |
| Inspector open | 10 → 10 | 2 → 2 |

All six runs drew way-1 and relation-1 without publishing the old node-1 on the map; the inspector received node-1 in both inspector runs. The guard stopped old logical continuations but did not reduce adapter reads here: the existing cache already coalesces them. An inspector can keep two independent logical chains alive for the same typed ID, without a second adapter read here. No performance win, real-provider behavior, production change, or deployment is claimed. Do not promote this guard as the principal performance fix on this evidence; continuing #588 should quantify remaining browser work under equal output.
