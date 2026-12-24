// Traditional Mongolian in map labels: per-run shaping inside the map's
// own shaping layer, the way the RTL plugin's Arabic shaping is hooked
// into transformText there (see docs/maplibre-backport.md). A Mongolian
// letter inside a mixed label is replaced, before glyph collection and
// shaping, by a private-use code point that names its contextual form —
// isolate, initial, medial or final, plus its free-variation-selector
// variant — so the glyph ranges the worker requests carry exactly the
// forms the word needs. glyph-fallback.mjs decodes those code points and
// generates each form's glyph from the packaged Atlas Mongolian font by
// drawing the letter in joining context (a zero-width joiner on the
// joined sides), then rotates the bitmap 90 degrees clockwise: vertical
// Mongolian is the horizontal script rotated 90 degrees clockwise, which
// the atlasMongolianVerticalize pass below completes by stacking each
// run's glyphs downward from the run's place in the line.
//
// atlasMongolianShapeText and atlasMongolianVerticalize are deliberately
// self-contained (no imports, no module-scope references): the MapLibre
// backport embeds their source verbatim into the patched distribution,
// so the code the worker runs is the code the tests exercise here. They
// are defined in map-controls.mjs — the module that owns the backport,
// whose cached bytes must stay executable standalone, with no imports of
// its own — and re-exported here, next to the allocation they share with
// the glyph supply.
import {atlasMongolianShapeText, atlasMongolianVerticalize} from './map-controls.mjs';
export {atlasMongolianShapeText, atlasMongolianVerticalize};

export * from './mongolian-forms.mjs';
