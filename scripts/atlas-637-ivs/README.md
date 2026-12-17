# Sequence-aware WebGL glyph selection for #637

This directory builds an opt-in **local renderer** from the Atlas.12 vendor file.
The default app, deployed asset names, verified offline recovery and worker UTF-8
codec stay unchanged. The [December 17 evidence](https://github.com/c933103/openrailwaystyle/tree/e362cecdb48f3b947c36022dc61bbb196ca74066/verification/atlas-637/20261217-atlas12-ivs)
records the generated JS digest, source and rendered feature queries, framebuffer
hashes, gate durations, cache orders and input font hashes.

## Reproduce

Use a built Atlas checkout as described in the [development guide](../../docs/development.md).
The three ordinary Node tests in [atlas-637-ivs.test.mjs](../../tests/atlas-637-ivs.test.mjs)
require neither fonts nor network access. The full local replay uses Python 3
with FontTools 4.61.1, the repository's Playwright and a WebGL-capable Chromium.
The original run used Node 24.24.0 and Chromium 158.0.8127.0 with SwiftShader.

For the local replay supply two files outside the checkout. The generator checks
both SHA-256 values and the extracted SC and TC faces before use.

- [CJKFont1 Unicode Sans Regular 0.111 TTC](https://raw.githubusercontent.com/c933103/cjkfont1/34a3b08e803432ae8cba8cf01e69d069dde05cc8/CJKFont1/Unicode/0.111/Sans/CJKFont1UnicodeSans-Regular.ttc)
  with the [corresponding font notices](https://github.com/c933103/cjkfont1/tree/34a3b08e803432ae8cba8cf01e69d069dde05cc8/CJKFont1/Unicode/0.111).
- [Atlas Jigmo block 313](https://10671435.xyz/fonts/rare-han-v1/313.woff2)
  or the identical local slice from the [rare Han build](../../styles/fonts/README.md).
  Jigmo 20250912 is CC0. The regional Noto fonts come from the checkout.

From the repository root, with a shell on Linux, run the following.

```sh
node --test tests/atlas-637-ivs.test.mjs
cd scripts/atlas-637-ivs
node setup.mjs /path/to/CJKFont1UnicodeSans-Regular.ttc /path/to/313.woff2
export ATLAS_CHROMIUM=/absolute/path/to/chromium
node verify.mjs
node stacks.mjs
python3 demo.py
```

Open [the loopback demo](http://127.0.0.1:8637/) and use **Replay** to compare
SC and TC with delayed, failed, immediate, single-pair, bare and explicit-default
controls. Stop it with Ctrl+C. The setup creates ignored local files under
`generated/` and `evidence/`. Keep the test fonts and generated vendor local.

For the existing #588, #641 and Mongolian checks, run `node regression.mjs` from
this directory. It requires the local Git object for
[the held-glyph diagnostic](https://github.com/c933103/openrailwaystyle/blob/88e76b484ac15cc5ca3fcee929d2f8d202917ab9/scripts/check-maplibre-progressive-tile-browser.mjs)
or an exact copy of that script pointed to by `ATLAS_PROGRESSIVE`. The driver
verifies the diagnostic digest, substitutes the candidate in temporary copies
and retains the original assertions. The browser fixtures use loopback data.

## Design and review points

- [build.mjs](build.mjs) accepts only the exact Atlas.12 distribution at
  0689d079c27b7d13c1b61e8f09c55327e0f439f9. Shared [cluster helpers](clusters.mjs)
  give each Han base and selector one numeric glyph key above Unicode. These
  keys never become characters, PUA strings or glyph range requests. The tagged
  string retains scalar offsets for wrapping and formatting. The base owns
  the pair's scale and font. Unsupported pairs reuse the nominal texture slot.
- [prepare.py](prepare.py) builds the coverage index from FontTools.
  [coverage.mjs](coverage.mjs) independently reads sfnt format 14 and checks
  every entry on font arrival. Each IVS1 index stores the font digest, count
  and selector-major delta varints. The low bit denotes explicit default.
  Membership selects that face's own nominal glyph in this case. A missing
  entry preserves the existing fallback. The index contains no outline IDs.
- [runtime.mjs](runtime.mjs) installs a style-specific selector on GlyphManager.
  It requests an optional face only on an exact hit. The ordinary glyph batch
  can complete with the nominal base while that request is outstanding. Ready
  variants use isolated per-face and per-stack caches and whole-pair TinySDF
  drawing. The installed worker result marks unresolved pairs. Completion
  coalesces refreshes and checks current style, tile ownership and state before
  reloading a matching tile. It never replays stored geometry. A new style
  needs its own installation. [scene.mjs](scene.mjs) shows the integration and
  [stacks.mjs](stacks.mjs) demonstrates regional stack routing.

## Results and boundaries

The original run passed 48 Chromium maps including 10 scalar reference maps.
In 20/20 gated maps the ordinary name and rail sharing the tile were visible
and queryable before release. Eight held successes each reparsed one current
tile. The vector replay observed no extra tile HTTP requests. Four HTTP 503
responses and two digest mismatches retained nominal output. Four bare and
four unsupported controls requested no optional face.

For U+6CE8 U+E0102 and U+31350 U+E0100 the selected SDF and framebuffer hashes
matched independent scalar-only font controls. Raw metadata and geometry were
checked separately. The three-line wrap and collision winner survived the
transition. The suite includes both cache orders, split formatting, GeoJSON
replacement, style replacement and pan/zoom return.

All seven regional Part 1 indexes match direct inspection across 124,796
face/sequence records. Each contains 17,828 mappings including 16 punctuation
mappings outside the Han matcher. The SC index is 18,687 bytes (7,912 gzip)
against 15,202,540 bytes for the complete face. The original fonts have no
explicit-default rows, so that check uses a synthetic positive control.
The independently generated single-pair subset is 2,460 bytes.

The existing #588 diagnostic still reproduces the required-glyph wait in
four shared cases. This change addresses optional IVS delivery. It does not
implement general progressive rendering. The fixture prepares the compact
index before mounting the map. A production integration should make that
metadata locally available without adding a tile dependency. This experiment
uses private renderer APIs and fixed-width Regular faces. Firefox WebGL,
real-device timing, line-following and vertical IVS, bidirectional plugins,
other weights and production service-worker migration remain open.
