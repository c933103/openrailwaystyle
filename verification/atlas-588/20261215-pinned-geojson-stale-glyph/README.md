# Atlas-pinned WebGL glyph gate and GeoJSON old-write reproduction

Exact served runtime MapLibre 5.24.0 atlas.11 SHA-256
0c50f49ef1c8edf21103b7c44faeb693579beb7c4f897d09384b9674482ed31d;
main 8e9e1f991fda6de6adc2e63ed7f1f23315cea7f7. A scratch variant replaces
one unique GeoJSONSource.loadTile distribution substring only, hash
e230fa43596aaca34a6e1128f7c7f7bd08419bf4c692c846aab8f42e6dcf7f11.
It demonstrates reply ownership; it is not a production patch. The original
bundle and glyph fixture are not duplicated in evidence.

Replay with ATLAS_PROJECT pointing at a checkout having Playwright, vt-pbf
and tests/fixtures/browser-glyphs/0-255.pbf; ATLAS_VENDOR points to the
exact generated or retrieved archived atlas.11 bytes; ATLAS_CHROMIUM points
to Chromium headless shell 156. In this directory run:
  node replay.cjs > trace.jsonl
  ATLAS_PROBE_PATCH=1 node replay.cjs > candidate-controls.jsonl
  ATLAS_GENERATION=1 node replay.cjs > generation.jsonl
  ATLAS_GENERATION=1 ATLAS_PROBE_PATCH=1 node replay.cjs > candidate.jsonl
  python3 verify.py
Expand traces.tgz with tar -xzf to inspect the reported run without replay.
The protocol serves an existing synthetic Latin glyph PBF for two stacks, not
production typography or an IVS comparison. No public tiles/fonts were used.
Readback pairs actual WebGL framebuffer regions with public feature query IDs
and source properties. 620 ms simulated delay, a 503 with normal local fallback,
plus placement and no-optional controls. The timing establishes ordering, not a
production-millisecond estimate. A 503 here intentionally excludes Atlas's
production glyph pool retry/augmentation so does not time that transport.

Stock: current feature IDs and pixels initially arrive after setData while the
old label is still waiting. Its late reply restores old geometry and deleted
green label; in all three generation cases they persist after fractional zoom
return and an out-of-view pan/return. The scratch guard only permits the
controller which still owns the tile to unload/install data, dropping stale
completions and stale rejects without aborting other consumers. It preserves
the new source and rendered IDs after return. All 20 cold controls match stock
settled pixel hashes, source values, and query results. The original shared-tile
glyph readiness gate is NOT fixed. Do not fold an independent lifetime fix into
a broad renderer/IVS change. Integration should verify source/tile removal,
stale rejection, initial-only scenes, two same-generation refreshes, actual
Atlas source entry points and multiple browsers before deployment. No public
MapLibre issue or browser setting change.
