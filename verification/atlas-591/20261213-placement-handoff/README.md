# #591: WebGL station label placement and source handoff

Fixture only. Pinned app source `791e42819759bd9a99d35e5b1b27a492ba202f03`; vendor MapLibre JS SHA-256 `bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86`. Chromium Headless Shell 156.0.8078.4 / SwiftShader. Synthetic local data, no provider timing claims or production changes.

Two candidates opt in specific native text layers, identify candidates by typed ID (including explicit aliases) and world copy, and reserve ownership only when text is placed. The second also transfers opacity when the same station changes owner. Neither candidate changes icons, station dots, unrelated text, source data or geometry. We did not benchmark placement overhead.

In the full app at zoom 6.7 (initial settle and after returning from 7.15), the duplicate between curated and provider names went from two to one. The other same-name station and independent world station marker remained. The healthy canvas screenshots differ only at the removed label (bounding box x495–548, y485–499). The no-curated-name canvases match exactly, and the provider label remains. Native checks also cover viewport edges, collision, typed node vs way, aliases and copies across the antimeridian.

At native 300ms fade, ownership without opacity transfer produced nine double-label samples in each measured preferred-ready handoff. Atomic transfer removed the double samples, including on visibility toggles. **Still fails when the preferred source is replaced with empty data:** 10 samples across about 150ms had zero label ink. The instrumented trace confirms the preferred feature count drops to 0 while two provider tile results remain available; the last committed owner still points to the preferred cross-tile ID until a later placement commit. The disappearance is not merely a fade-out. This is a source/placement lifecycle reproduction, not a claim about physical display latency.

Next: test placement invalidation at source-bucket replacement, or retain the old drawable owner until its replacement can commit. Preserve the no-duplicate/no-gap rule while bounding extra placement cost. Run dense full-app and target-device tests before production, then verify live. No Wasm proposed on the basis of this work.

## Reproduce
Check out the pinned source and install its locked npm dependencies. Copy the three `placement-0040*.local.mjs` files to `scripts/`. Set `CHROMIUM_EXECUTABLE` to Chromium Headless Shell and create `/tmp/atlas0040`. Run from the app root.

- Native baseline/candidate: `ATLAS_OUTPUT=/tmp/atlas0040/results.json node scripts/placement-0040.local.mjs "$PWD"`. Set `ATLAS_CANDIDATE=1` for ownership; additionally set `ATLAS_ATOMIC=1` for opacity transfer. Add `ATLAS_DYNAMIC=1 ATLAS_DYNAMIC_ONLY=1` for the handoff trace.
- Full app: `ATLAS_VARIANT=base node scripts/placement-0040-app.local.mjs`; repeat with `ATLAS_VARIANT=atomic`. Fixtures serve the app on loopback and inject the tagged layers and test data; no permanent vendor changes.
- The latest instrumented native trace records each sample as phase, milliseconds, preferred/provider ink, last placement commit time, owner pairs, preferred/provider source query counts. Earlier traces lack the instrumentation suffix.
