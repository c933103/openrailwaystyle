# Atlas #588: Canvas font probe completion

Measured in the exact pre-existing Tokyo loopback tile replay, 390 × 660 CSS px at DPR 2. Firefox 157.0 and Chromium 156.0.8078.4. The stock Canvas bundle from the prior replay is unchanged apart from diagnostic sensors. Extracted the font-selection and Canvas label callback bodies verbatim from `styles/app.mjs` at `142f77d0e18e97f7fc50bf2c53802193abe5107c`; Git-verified app, CJK selection and rare Han modules. The details-panel/MapLibre callbacks and rare-font requests are stubbed. This is the actual font callback in a stock Canvas fixture, not full application startup. No public tile traffic and no physical-device timing. Every measured comparison used the same tile payloads and corresponding camera and hit inspections.

## Isolate visible changes before optimizing

- The Firefox cold shift is reproduced in the bare control: 原宿 width 26.0000 to 30.7667 CSS px at unchanged station x; shift −2.3833 px. With the production Japanese callback, width was 30.7667 throughout in both the regular and no-named-font fixture configurations. This does not show the shift is a production issue.
- Chinese fallback first appeared before the packaged-font response in both engines. Releasing the local TC font (17,636-byte test subset) caused a label repaint without camera interaction and without changing rail and station hit results. A deliberate 404 retained the original fallback raster. Neither the shipped TC font nor hardware typography was evaluated.

## Target one unnecessary repaint

Delay resolution of the native probe's promise until after the settled no-motion comparison point. The stock condition refreshes Canvas unconditionally for any current-language choice, even when the family is absent and no packaged family can be requested for that script. A one-condition scratch change keeps the refresh for a named choice and all Chinese Canvas choices. Expected old-negative, candidate-positive result:

| Late probe case | Stock paints | Candidate paints | Correctness control |
|---|---:|---:|---|
| Firefox Japanese, no named font | 1 | 0 | Same bitmap, paths, geometry/hits |
| Chromium Japanese, no named font | 1 | 0 | Same bitmap, paths, geometry/hits |
| Firefox Korean script, no named font, original text | 1 | 0 | Same bitmap, paths, geometry/hits |
| Firefox Korean script, no named font, Hangul text overlay | 1 | 0 | 하라주쿠 visible; same bitmap and hits |
| Firefox Japanese, named font selected | 1 | 1 | Actual named selection preserved |
| Chromium Traditional Chinese, no named font | 2 | 2 | First repaint starts download; second applies the font |

`verify.py` asserts 48 paired bitmap, pose and inspection samples, exact request lists, font-request counts, and old/new draw deltas. This is removal of one redundant paint in a controlled window, not a proved startup latency improvement. The named-font case intentionally preserves its refresh. Do not use a timer in production or suppress general label/font invalidation.

## Reproduce

1. Restore the 00:40 instrumented Canvas fixture (`check-0040-trace.js`, SHA-256 `f7b07332669fc2f6bcd89ab543a2fabf027b2124e4bdb5238c10826c8980bb3e`) and the parent 23:40 `views.json.gz` (SHA-256 `4364792a04cb04415a103a4103414f47283a220182a78d7ffd3558787aa57c3f`). See [earlier replay](https://github.com/c933103/openrailwaystyle/tree/b12b8899655df2b3dd236ce92794ed5ecf6d7ea3/verification/atlas-588/20261218-0040).
2. `git show` the three production sources from the commit above into `source-app.mjs`, `source-cjk-font.mjs` and `source-rare-han.mjs`. Expected blobs `a0f57d48c2cab5c726c52c68b0240d949a96ca5d`, `038747ca7e436588bcf0d8e8d1fc568d8640a392`, and `c77c57f4ed2df6371e98863d988fc6c20b3d9ace`. Run `python prepare.py`.
3. Generate the local fixture subset with `pyftsubset NotoSansCJK-Regular.ttc --font-number=3 --text='原宿明治神宮前渋谷新宿代々木東京千駄ヶ谷國田上野秋葉銀座線頓顿嘢冧𨋢俆㜏駅峠畑豈﨑㐀㙟𠮷' --output-file=fixture-font.otf`. The measured subset SHA-256 was `bb8ff490c75c4a0dde9458bb86bf285c04282ee828a5da5d59e7690b397633a5`.
4. Run `matrix.sh` with browser executable paths and Playwright 1.64.1; set `ATLAS_UNNAMED_FONTCONFIG` to the prior fixture's DejaVu plus Noto Serif CJK config. The harness asserts there are no unmocked requests. `python verify.py` prints the result JSON. Measured unmodified raw trace archive SHA-256 was `a4c8889d4f8ac6266916798519da750ba233d3beefc31f5aa2e67feaff7d1ee0`.

No production edit or deployment. Next: validate the counterexample and patch in real app boot (including Android/no named fonts), in both warm and cold profiles, and measure first useful frame before deciding whether to ship.
