# Atlas #591: current-language ownership in packaged WebGL

Evidence only. The verifier launches the actual Atlas page and its selected
MapLibre distribution over loopback, with only synthetic map data. It drives
the actual language control through English → French → English, including the
real style replacement. At the source boundary it deliberately supplies a
curated row from the prior language, a raw caption with no localized text,
and an accepted current-language name. The injected test input is held long
enough to observe the real GeoJSON worker and settled map. This is not a
claim that a production request naturally returned stale during the run.

Both lanes use the same previously verified typed placement prototype. The
control uses the exact original app / map-model module bytes. The candidate
replaces only the two in-memory responses, checking their original Git blob
identities. The underlying curated point is never hidden. A same-name,
different station and a way sharing the same numeric ID are independent.
No provider calls escape the fixture; the public tile provider does not
participate.

Expected: the active-language provider label is the only label if the
curated text is stale, absent or an unlocalized raw caption. When the
accepted curated name belongs to the active language, it takes over for its
typed alias. The old generic text expression can paint stale names and lets a
raw caption claim the real provider label's slot because it is not empty
glyph data. The candidate makes current nonempty localized text the only
renderable curated caption. Provider and unrelated layer expressions are
unchanged.

```sh
node verification/atlas-591/webgl-placement-20261209/verify-language.mjs --placement --pixels    # negative control
node verification/atlas-591/webgl-placement-20261209/verify-language.mjs --fence --placement --pixels
```

`--pixels` recolors only the curated text layer to mark its visible ink in a
small captured region, without changing glyphs, dimensions, marker, or
collisions. A settled image is not a frame-by-frame audit of the transition.
No live map, fallback outage, vertically shaped Mongolian string, or
production deployment is certified here. This does not resolve station
alignment, marker sizing, or the independent Safari failure.

The repeated language switch has nine states; the camera lane adds six more
at z6.27, z6.55 in the next world copy, and the return to z6.5. It verifies
the actual center/zoom, not the requested values. This is one world copy at a
time, not two copies visible together.

```sh
node verification/atlas-591/webgl-placement-20261209/verify-language.mjs --fence --placement --camera
```

The pixel counter reads back the completed WebGL framebuffer after the
curated text paint has been set, not a rendered-feature query in disguise.
The original provider label and separate dot are checked independently by
the renderer's feature query. During the switch and asynchronous handoff,
native fade is intentionally untouched by the language fence. This probe
does not certify every intervening frame.
