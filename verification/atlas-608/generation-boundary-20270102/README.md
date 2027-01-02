# #608 — draft station-anchor delivery boundary, 2027-01-02 UTC

Exact draft candidate: `69207b39ae3bcd5d5071f625bb57013d13ebe1fe`. All 37 source files used/fetched were checked against their Git blob IDs in that candidate (see source-blobs.json). Node v24.24.0. These are synthetic fixture bytes; no real OSM station ID, provider request, production deployment, browser raster or real regional graph is claimed.

To reproduce, check out the exact candidate, copy probe.mjs to its root, and run `node probe.mjs`. The test invokes the real candidate's `stationAnchorIdentity`, `qualifyStationSite`, and `prepareWorldStationOverlay`/registered immutable bundle reader. Its byte-level ATB1 fixture follows the candidate's station-release-identity test; it does not claim valid rendered MVT or exercise the separate individually-addressed tile reader.

* Extract input: the sidecar binding accepts exact assembly and compressed canonical snapshot; wrong assembly and wrong snapshot are rejected.
* Staged station-site qualifier: absent, valid and wrong-assembly sidecars all produced identical manifest/index digests, identical exact immutable receipt paths, and the same tile payload. The copied optional file is outside this receipt's immutable member list.
* Actual world overlay's bundle path: identical request sequence (manifest, immutable index, immutable bundle); no request for the anchor output in any case. The real workflow's station archive extraction excludes the canonical stations.json.gz but does not exclude station-track-anchors.json.gz. This probe starts from that staged layout; it does not execute the complete site workflow, the independently addressed per-tile path, or a real renderer.

This is a negative integration result, not a release approval. The draft still needs a generation-bound carrier and consumer, mismatch/removal handling, and actual browser/native and deployment acceptance as applicable. No product code, production routing, PR head or hold was changed.
