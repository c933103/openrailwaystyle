# Native station tile reply ordering (#591)

This is a browser fixture and observed results, not a change to the Atlas app, MapLibre vendor, coverage, or production assets. It uses actual GeoJSON worker reloaded-tile (“RT”) results from the pinned vendored engine, not fabricated buckets or resolutions. The single loopback server supplies the vendor, glyph fixture, and three synthetic typed station identities. No public OpenRailwayMap tile, source, API, or glyph provider is contacted.

Two visible adjacent z5/y14 tiles x15 and x16 share one GeoJSON source actor. They have distinct native tile UIDs and two real decoded buckets each. An update moves one typed station from the western to the eastern tile. Two other same-name stations retain distinct native feature IDs. The fixture defers the propagation of already-received actor replies; it does not change their data, batch their creation, insert artificial GPU objects, or modify the vendor. A nondeferred ordinary initial frame is verified before pressure. Each named sample is read after an actual WebGL render and checks source and rendered queries, circle-center RGBA, and an independent below-circle label ink area.

| Fixture arm | Moving station before release | After first admitted completion | Settled |
| --- | --- | --- | --- |
| East first | One at west | Two: old west and new east; 194 red + 201 green label pixels | One east |
| West first | One at west | None, with neither label ink nor marker | One east |
| Same-turn reference | One at west | Both are deliberately released in one event turn; no observed intermediate old+new or empty typed station in render callbacks | One east |
| Real style disposal | One at west | New style has the newer blue station before held old responses are released | Still one east; both old worker tickets were aborted |

A generation split by itself is not a bug: a disjoint station may update independently. The failing invariant concerns a **single typed identity** crossing two tile publications. A per-tile newest-ticket check does not solve east-first/west-first while both requests are valid; checking that a stale style did not leak is a separate acceptance test. The same-turn reference is a correctness control, not a renderer algorithm or an instruction to defer all tiles. A candidate should couple only the affected identity and visible world copy; leave unrelated updates, feature inspection, legitimate aliases, and cached tiles intact. A next gate is to reproduce across separate curated/provider actor sources and zoom thresholds with actual drawable ownership and placement costs, including no second reply, stationary pan resumption, cancellation, and provider failure. The held interleavings are deliberately forced; this is not a measured incidence rate in production.

## Reproduce

From the repository root with existing npm dependencies and Playwright's Chromium (or set CHROMIUM_EXECUTABLE to a trusted headless Chrome binary):

    for arm in east west batch supersede; do
      ATLAS_RELEASE_FIRST="$arm" node verification/atlas-591/actor-boundary/actor-boundary.mjs
    done

Recorded in Chromium 156.0.8078.4 on SwiftShader using the official Chrome for Testing headless shell (Linux archive SHA-256 c3e50596aef52c58f8fda3c6b3411c33d34c88b177b3ed1c2243359fd3b8ba20). Vendor SHA-256 is asserted in the script and all reported snapshots are in results.json. Cross-tile symbol working-index isolation is separately covered by the parent native fixture. No timings gathered for Canvas or the full app in this run.
