# Mongolia: source station versus served rail (#591, draft #608)

The two points in the high-zoom report have an explicit on-rail stop, but not on the adjacent main track. At Tavan Shar the served way is a siding. At Tolgoit the stop sits at the joint of two siding segments. A fixture showing only one of those segments cannot test the loss of either segment. Nearest-track snapping is not used.

| Station | Station → stop (OSM node IDs) | Served way IDs | Displacement | Gap to served geometry, z12.8 / z17.3 |
| --- | --- | --- | ---: | ---: |
| Tavan Shar | 10073768618 → 10073768619 | 591658179 | 2.07 m | 0.281 / 6.366 CSS px |
| Tolgoit | 1317293828 → 10073768626 | 1446927311 and 597051844 | 17.44 m | 2.367 / 53.556 CSS px |

The last column measures the minimum station-to-segment distance in the application's unpitched flat camera. It is **not** the point-to-point shift (also in report.json), a raster or a screen capture. With the proposed coordinates the geometry gap is below 1e-7 CSS px on all nine accepted records at both zooms. The canonical station file is identical with and without the optional build. No evidence here of actual placement in either renderer, handoff between zoom levels, duplicate label elimination, or a deployed change.

## What remains unresolved

- 122 canonical stations: 109 unverified, 3 ambiguous, 10 explicit in the schema-5 regional proof. The final rail graph accepts nine. This is a one-region test, not an assertion that these nine are sufficient worldwide or that all 122 should have a single anchor.
- Ulaanbaatar (566997277) has one canonical record but three candidate stop nodes. It gets no guessed anchor. Resolving two rendered labels for one station is a separate identity/paint problem.
- The ten explicit records need twelve stop references. The final graph lacks exactly two, both bus stops in Dund Gol stop area 14653250. Either alternative alone still leaves the train stop unproved; inserting both original bus nodes into a local graph copy admits the tenth station without changing the canonical compressed file. Giving one bus an additional train flag withholds it again. This is a sensitivity test, not authority to backfill stale bus records. A general fix must reconcile excluded stop revisions, deletions and conflicting modes across overlapping regions before using them. Do not weaken the final-graph guard.
- Removing Tavan Shar's single way removes just that result. Removing either Tolgoit way alone keeps just the surviving segment; removing both drops Tolgoit. Removing all three drops exactly those two stations. Missing and modified sidecars both yield zero anchors. The test asserts the complete lists, not just counts.
- The raw stop areas are absent from the filtered release. The input hashes below are separate. A local re-filter with Osmium 1.18.0 produced SHA-256 `0493929913d93f98079ee613cca25161edabcf2bdda08969d10108c910c2e577`, not the released 1.19.0 PBF. The OPL dumps were identical in order (167,450 objects; SHA-256 `c1c0f687b9b16474840e11dc640d8977cbfd485ee6e821c7debcdb63030bfe73`). Both builds generated the same compressed station and optional output hashes under the same test generation. The proof below deliberately binds the **actual release bytes**, not the re-filter.

## Reproduce offline

Linux x86-64, Node 24.24.0, Osmium 1.18.0 / libosmium 2.22.0, project dependencies as locked. Evidence only. No PR, production or data workflow consumes these files. From a full repository with both commits available, make an isolated checkout of the prospective union. No merge or publication is needed.

```sh
main=f92b8cf6aca2e7b5d460199bca8c3de9fc45e15a
draft=69207b39ae3bcd5d5071f625bb57013d13ebe1fe
tree=$(git merge-tree --write-tree "$main" "$draft")
test "$tree" = 8a418e34bae934f5370747c72b739a0c7c6ae282
# Use a new empty directory; run the commands below from the exported tree.
mkdir mn-replay
git archive "$tree" | tar -x -C mn-replay
cd mn-replay
```

Set E to the absolute directory containing this README and DATA to the directory of the three retained inputs. They are not included here. Published inputs may rotate; no substitution of a newer file for a missing dated snapshot.

1. [Geofabrik Mongolia, 2026-12-28](https://download.geofabrik.de/asia/mongolia/mongolia-261228.osm.pbf) (62,720,035 bytes, source time 21:21:02 UTC).
2. [Atlas index](https://github.com/c933103/openrailwaystyle/releases/download/osm-extract/index-20270101T115139Z-53133690862.json) (831,381 bytes).
3. [Atlas Mongolia PBF](https://github.com/c933103/openrailwaystyle/releases/download/osm-extract/region-mongolia-20261228-ebe98d0e30ad.osm.pbf) (1,141,032 bytes).

```sh
node "$E/check-anchors.mjs" "$DATA/mongolia-261228.osm.pbf" \
  "$DATA/index-20270101T115139Z-53133690862.json" \
  "$DATA/region-mongolia-20261228-ebe98d0e30ad.osm.pbf" > actual.json
cmp actual.json "$E/report.json"
# Focused tests on the same prospective tree (Bash): 154 + 10 passed; no skips.
node --test --test-concurrency=2 --experimental-vm-modules tests/{station-anchor-build-install,station-anchor-coverage,station-anchor-output,station-builder-hook,extract-pages-handoff,served-track-real,served-track-cross-relations,ci-node-runtime-security,request-pool,viewport-settle,rail-snapshot,flat-frame}.test.mjs
REQUIRE_OSMIUM=1 node --test tests/station-anchor-acquisition.test.mjs tests/station-anchor-assembly-handoff.test.mjs tests/extract-release.test.mjs
```

The runner checks the input hashes, uses the released Mongolia polygon in an isolated local plan, assembles and stages the regional proof, and tests the optional builder, graph controls and projection. This does not run the aggregate build, publish an index or activate #608. No public tile service is queried. The optional station output is bound to a local test generation only. Source: [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0, via Geofabrik.
