# Sequence-aware WebGL font selection, bounded diagnostic

MapLibre GL JS v6.22.0, published ESM SHA-256 `69aabd76b8f12c0ea23ad7baa1aa2450bf03779260c27cec184c17db25468dbc`; worker SHA-256 `14531afed0d916ee11ae33d6be255a0ed815e705f4215cf7bf742c871290f850`. Real CJKFont1 0.111 SC/TC preview bytes pinned by hashes in `pairs.json`, with Atlas Noto/Jigmo as nominal fallback. Chromium 156, headless SwiftShader, local synthetic GeoJSON only, no provider traffic.

The preceding upstream test found that the rasterizer receives the complete grapheme, but font selection receives only the first scalar. The diagnostic passes the full cluster at the two pinned bundle call sites. It first checks exact cmap format-14 membership for each known candidate face whose style range covers the base, then falls back to the original selector. The extraction uses presence, not a difference from the nominal bitmap, and represents an explicit default if encountered; **the real preview fixture contains no explicit-default rows for these bases**, so that case has not been exercised. The patch is injected into the **test server's in-memory** upstream bundle, not Atlas production. The preview is not a committed font dependency; no URL harvesting or generic force-reorder.

## Reproduce

Place the official npm package's extracted `package/` here and point the inputs at the same files identified by the previous upstream receipt. The Atlas checkout supplies Playwright and the Noto WOFF2. From this directory:

```sh
python extract-pairs.py "$ATLAS_IVS_INPUTS" > pairs.json
node pair-browser.cjs > trial.jsonl
python verify.py > summary.json
```

`ATLAS_CHROMIUM` names the Chromium 156 headless-shell executable and `ATLAS_PROJECT` the pinned Atlas fixture checkout. The browser refuses all external requests. A rejected URL intentionally returns 503; a delayed font intentionally waits 350 ms before the local response. Delay checks final selection, not whether useful early frames are held behind the font.

## Observed (8 runs per regional stack)

- A regional fallback-first baseline draws both registered sequences as nominal. The pair-specific test picks the matching preview, with exact positive-control SDF and framebuffer hashes for both sequences. All bare/unsupported hashes stay nominal; ordinary text also matches in all ordinary layout runs. Registration is not inferred from the framebuffer.
- Warm bare → sequence and sequence → bare update one live GeoJSON source with the same stack and font revision. Warm entries remain unchanged, final text and IDs match, and both orders yield identical accepted pixels. Both registered pairs sharing the preview coalesce to one request. Rejection returns the stock nominal result for every crop; delayed success selects the positive-control glyph.
- One colliding placement control enables text wrapping and admission, with 7 source IDs and the same 6 rendered IDs before/after. That proves the hidden competitor remains hidden in this fixture, not that the sampled hidden competitor crop is equal (the crop can include a visible neighbor). No broad wrap, zoom/pan, vertical, language-switch, stale-generation, genuine vector-tile concurrency or presentation timing claim.

Production work remains open: verify explicit default and absent/dead-second-choice controls with real or purpose-built fonts; compact revision-bound metadata for deployable font shards; assess whether a 15 MB delayed font stalls unrelated labels; test visibility, wrapping and collision across real map style/gesture paths and engines. Do not replace regional bare fallback or move Atlas to v6 as part of this receipt.
