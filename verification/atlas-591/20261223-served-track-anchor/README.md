# #591 — served-track association on real Tavan Shar and Tolgoit topology (2026-12-23 00:40 UTC)

**Evidence/candidate only. No production data, runtime code, release, merge or deployment change.** This work is independent of #665's duplicate-name correction and #662/#663's station bundle and browser request work.

## Reproduced causal path

Current exact main `55a4567a9115425ba1ba7f4b144a919aa299b5d7`:
- `scripts/build-extract-station-points.mjs` Git blob `fd0599b612d506f28765e626ec319bb6592830ea` reads only station candidates; it computes original station geometry or relation bounding-box centres. The separate stop_area and stop-position evidence is not a station record.
- `scripts/station-point.mjs` `4c1053bb2db0bb7a52123330ed8ddf7544598fbe` emits only source lon/lat; `station-acquisition.mjs` `91e05e2a26d25ea68f2f6edf6cb48ed4b113a73a`; `station-overview.mjs` `26c864bd0d74e3442f04708ca29b14e90cd6604c` uses the station point for vector tiles.
- The platform-to-track offset is in the source's mapped station geometry, not a circle-paint offset. Do not correct station data by guessing a nearest track or changing OSM. Geometry for presentation and source identity/coordinates must be separate.

Two bounded OSM API 0.6 map reads (plus one node read for the Tolgoit station just outside the bbox); no ORM tile request. Sanitized real fixture captures precise coordinates, full stop-area roles, object versions/timestamps, candidate rail-node lists and rail geometry. © OpenStreetMap contributors, ODbL 1.0. Source URLs and SHA-256 of responses in the fixture; raw revisions are not retained in this public evidence package. API reads are not an atomic worldwide extract or evidence of live rail operation.

| Station | Mapped station | Stop-area relation | Explicit stop position | Matching rail way | Mapped-to-stop distance |
|---|---|---|---|---|---:|
| Tavan Shar | node 10073768618 v3 | 14655401 v1 | 10073768619 v4 | 591658179 v12 | 2.07 m |
| Tolgoit | node 1317293828 v10 | 14655668 v1 | 10073768626 v4 | 1446927311 v1 | 17.44 m |

Both rail ways are tagged `service=siding`; **do not reject a siding with direct explicit stop-area membership plus stop-node-on-rail topology**. Equally do not infer that arbitrary nearby sidings serve the station. The positive evidence is mapping association, not an operational timetable claim.

## Candidate

The bounded resolver requires exact typed station member, explicit railway-compatible stop position, positive way-node membership and matching geometry, known versions. Multiple different eligible stops or incomplete data return unresolved/ambiguous; a rail node connected to more than one way can be a single geometrical anchor if every verified way meets at that node. It returns the original station ID/version/coordinate separately from the qualified visual anchor and its stop/area/way revisions. No nearest-neighbour, name, city, or station exceptions. 16 tests with real fixtures and negative controls (missing/changed nodes, stale source, false nearest rail, multiple positions, type collision, shared station areas, direct station node). This is a bounded proof; a world builder must stream/select candidate relations, stop nodes and matching ways, not index every global rail vertex. Missing/incomplete snapshot coverage must fail closed; an actual content-addressed epoch must replace the fixture snapshot label.

## Native Firefox Canvas, rendered proof

640×480 DPR1 native Firefox 144.0.2, mounted production Canvas modules, #665 label source (flat-mount `d76679f4`, flat-labels `51e144fc`, flat-frame `f1947533`, flat-camera `1bab7c4b`, style `7db066bd`, all exact PR blobs). Existing local integration also contains other pending station-reader work; the used station marker paint/sizing function bodies were unchanged compared with #665, but the complete checkout is not claimed to be exact #665. Production style layers used and local MVT encode + localize + decode + paint. Colour/size from stationViewPaint; same code/rail geometry/record properties except the station point's visual geometry, which is moved only in the candidate fixture. Original source coordinates carried as fields; normal hit query retains the original station ID and source fields. No inspector UI integration yet. Measured distance from actual drawn circle centre (Canvas path) to the projected **source serving-way geometry** (not pixel-colour distance). 

| Station | Zoom | Original centre-to-rail (CSS px) | Candidate |
|---|---:|---:|---:|
| tavan | 12.8 | 0.296 | 0.078 |
| tavan | 17.3 | 6.395 | 0.068 |
| tolgoit | 12.8 | 2.300 | 0.040 |
| tolgoit | 17.3 | 53.558 | 0.053 |

All 14 cases passed; both stations at z17.3 had identical traditional-script glyph origins for original script order, traditional-only, reversed order and lengthened Cyrillic; both pan/return controls retained identical circle centres. View screenshots (white background, actual line geometry) show the ring now on the explicitly associated siding; nearby track/label clearance remains unqualified. Exact source coordinates were retained in inspection properties. Ordinary hit geometry still represents the visual anchor, so inspector original-coordinate handling is not solved. No WebGL, actual installed app, global mixed-density, alternate stop-position selection, or live provider equivalence proof. No source/data publication.

Reproduce: from this folder, `node --test station-served-anchor.test.mjs`; `node bundle.mjs /path/to/checked-out-atlas`; `FIREFOX_EXECUTABLE=/path/to/firefox MONGOLIAN_FONT=/path/to/NotoSansMongolian-Regular.ttf node mounted-run.mjs /path/to/checked-out-atlas`. Install the repository-pinned dependencies. By default the runner uses the repository's matching Playwright/browser pair; for an externally installed Firefox, `PLAYWRIGHT_MODULE` may point to its matching Playwright module. Native screenshots/log are evidence, not production data. Local test uses standard font path; hashes in the process receipt.

Next: qualify version-bound streamed extraction and station tiles, verify exact serving-rail geometry at all supported zooms/installed versions, consume the same anchor in both label and marker paths including source fallback/handoffs, keep source geometry in the inspector, test parallel/ambiguous and mixed-density views, and then exact-head review, required CI and authorized live deployment. Do not close #591.
