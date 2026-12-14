# #591 — test a shared station-name source at the paint boundary

An isolated local WebGL fixture uses the exact main package from
791e42819759bd9a99d35e5b1b27a492ba202f03. There is one GeoJSON source
and one symbol layer, with ordinary collision placement and stock fade.
Each copy starts with a fallback name and an unrelated same-name station;
one setData call replaces or explicitly removes the target. Colors are
paint witnesses, not a count of labels. The independent queried IDs and
pinned bucket keys accompany the rendered pixels. No provider requests.

- Stock, same spelling and geometry: 0/5 sampled transitions blank.
- Stock, same station and geometry, changed spelling: 1/5 sampled
  transitions blank (28 callbacks before replacement ink). Layout key
  changed 47063 → 51484 and internal fade identity 1 → 3 in all five.
- Stock, same station and spelling, anchor moved 0.07° across a
  tile boundary: 2/5 sampled transitions blank (28 callbacks each).
  Key retained; internal fade identity still changed 1 → 3.
- Experimental stable key scoped to this fixture: 0/5 blank for each
  replacement scenario. Name change retained internal identity 1.
  The moved anchor still acquired identity 3 in all five. Five
  apparently continuous moves do not prove safety for that path.
- Both arms: explicit removal cleared only node/10; node/20 kept
  painting. No simultaneous old/new color in the sampled updates.

The timing-sensitive witnesses above are observations, not a deterministic
blank-frame count, guard interval, or latency estimate. Same-layer shared
ownership removes two-source overlap in this fixture, but it does not
guarantee continuity. Stock computes the horizontal symbol key from
shaped text. Cross-tile matching additionally uses position, which is why
the stable key alone does not cover a changed anchor. Do not change
general MapLibre key semantics or treat the candidate as shippable.

Next gate: prepare candidates by canonical typed station/visible world;
retain the drawable old payload until the accepted new anchor and text
are committed together with placement and render resources. Explicit
retirement is distinct from pending work. Test independent tile replies
and collisions with the shared owner before introducing this into the
actual WebGL or Canvas pipeline. Coordinate changes, visibility/language
epochs, stale/failed answers and property-id collisions still need tests.
No production code, merge or deployment.

Reproduce from the repository root with the exact renderer and local dependencies:

    p=verification/atlas-591/one-source-handoff
    CHROMIUM_EXECUTABLE=/path/to/chrome-headless-shell node "$p/run.mjs" > /tmp/station-stock.json
    CHROMIUM_EXECUTABLE=/path/to/chrome-headless-shell node "$p/run.mjs" --stable-key > /tmp/station-key.json
    node "$p/assert-receipt.mjs" /tmp/station-stock.json
    node "$p/assert-receipt.mjs" /tmp/station-key.json

The checked receipts are stock-repeat.json and stable-repeat.json. Render
callback observations with identical outputs are run-length encoded.
