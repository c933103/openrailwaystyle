# Bind an Atlas station anchor to the rail geometry being drawn

Evidence-only follow-up to [#591](https://github.com/c933103/openrailwaystyle/issues/591), the [protected-vertex reproduction](https://github.com/c933103/openrailwaystyle/issues/591#issuecomment-7530791401) and the server provenance candidate f772f1ace1f2ce13f21805e57578650c2238deba. No normal build, source, acquisition job or browser preference enables this trial.

The detail map fetches station and rail geometry separately. A valid stop in an assembled extract does not prove that another generation, a retained lower-detail tile or a simplified geometry contains that vertex. Matching a name, a nearby line, a way number alone, or the bytes of a requested but not selected rail tile is insufficient.

The trial receives the selected tile bytes and generation from its trusted local fixture caller. It splits the data into the two actual detail source-layer names, decodes them through the existing Canvas or WebGL-side Atlas parser, and checks station snapshot digest, assembly, canonical tile, typed station/stop/way, object revisions and the protected non-degenerate line vertex. The display offset is returned separately from the source coordinates and names. A mismatch keeps the original marker, without choosing the adjacent main line. Cross-extent equality is exact on encoded grids, and the trial does not move a point across a canonical tile seam. The station geometry payload does not authenticate its own provenance; a future app adapter must bind it and the rail to an immutable first-party generation, not trust these fixture attributes from a remote provider.

## Run at repository root

```sh
node --test verification/atlas-591/decoded-anchor-proof-20261208/check.mjs
# After npm run build and installing Playwright Chromium:
node verification/atlas-591/decoded-anchor-proof-20261208/paint-browser.mjs
node verification/atlas-591/decoded-anchor-proof-20261208/paint-browser.mjs --canvas
# Negative control: use the old untouched station point; this must fail:
node verification/atlas-591/decoded-anchor-proof-20261208/paint-browser.mjs --canvas --baseline
```

24 exact decoder cases pass with identical decisions, including a translated fixture in a different tile, wrong revisions, wrong stop, missing/wrong/retained rail, and removed vertex. Both local packaged Chromium 140.0.7339.0 modes ran 10 initial/pan paint samples. With a matched protected vertex the marker was at most 0.29 CSS px off the serving track and at least 16.72 px from the adjacent main line. With the same protected rail geometry but a stale way revision, the marker stayed at the source; a simplifier removing the vertex also retained the source. Moving only the point over the simplified rail was 8.67–8.94 px off. The ungated negative control failed at the z16 positive case (6.38 px), as intended. The measurement colors and assembled single fixture source are not product styling. No public tile traffic; the real coordinates are from the bounded prior Tavan Shar ODbL receipt.

**Still open:** wire the attested rail and station tile pair to the actual production selection in each engine, including stale-while-loading after pan/zoom, quantization, tile seams and source switches. Use one display anchor for marker and both script runs without changing the source inspected or mixing frames. Test actual production label layout/collision, station density sizing and live behavior before proposing closure. This replay measures painted markers and tracks, not the final text appearance, identity on click, clipping along a real tile boundary, provenance of today's public provider, or #588's open renderer acceptance.
