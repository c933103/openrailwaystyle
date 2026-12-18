# Atlas #588: identify the Firefox Canvas label shift

Evidence only. One cold capture per control, 390×660 CSS pixels, DPR 2, Tokyo corridor, exact matched 44-payload replay from 20261217-2340/20261217-2140, Firefox 157.0 and Chromium 156.0.8078.4. All requests were loopback; no request misses. Compare initial and return at identical center, transform, and hit inspection in each arm. Full capture includes the actual Canvas measureText result, its bounding box, the values consumed by the label layout, and the resulting Canvas raster hash. This is not a performance timing test.

| Canvas arm | Harajuku text advance, initial → return | Harajuku label x | Meiji-jingumae text advance | Same-pose raster |
| --- | ---: | ---: | ---: | --- |
| Firefox, generic fallback | 26 → 30.7667 | 177.7971 → 175.4138 | 117 → 146.25 | changed |
| Firefox, named installed JP font | 30.7667 → 30.7667 | 175.4138 → 175.4138 | 146.25 → 146.25 | unchanged |
| Firefox, app's initial Japanese fallback list | 30.7667 → 30.7667 | 175.4138 → 175.4138 | 146.25 → 146.25 | unchanged |
| Chromium, generic fallback | 30 → 30 | 175.7971 → 175.7971 | 144 → 144 | unchanged |

The 2.3833 CSS px shift is exactly minus half the change in measured advance; Harajuku's projected x stayed 190.7971 throughout same-pose frames. In the generic Firefox run document.fonts was loaded with size 0, and the Canvas CSS font string did not change. The font-family control matches the generic arm's later metrics for four selected labels, but does not prove that Gecko used the same face across all labels: full raster hashes differ. The earlier run changed on its first same-pose redraw; in this trace it appeared on returning after a pan. Do not equate map movement with the cause, nor infer live visibility or an engine-global defect from this fixture.

The prior synthetic mount omitted the app's getCjkFont callback. The third arm uses the initial Japanese stack and script gate found in styles/app.mjs and styles/cjk-font.mjs at 5bf568c21daf7fd9751c1910a1a28465c8de23f2. It is a static control, not a full app boot: it omits installed-family selection and actual font loading. Next test stock app boot with locale, missing and delayed fonts and repeat loads (including Android where named installed fonts may be unavailable) before deciding whether to change any font code. Do not count this as an optimization or as resolving the Canvas/WebGL load, decode and frame parity tracker.

## Reproduce
Recreate check-first-diff.js and the fixture files from the parent record. Put 0040-instrument.py, 0040-summarize.cjs and chromium-http.cjs beside them. Use the parent's firefox-http.cjs and Playwright 1.64.1.
~~~sh
python 0040-instrument.py
REPLAY=1 BUNDLE=check-0040-trace.js node firefox-http.cjs "${FIREFOX:?}" >0040-trace.json
REPLAY=1 BUNDLE=check-0040-named.js node firefox-http.cjs "${FIREFOX:?}" >0040-named.json
REPLAY=1 BUNDLE=check-0040-initial-ja.js node firefox-http.cjs "${FIREFOX:?}" >0040-initial-ja.json
REPLAY=1 BUNDLE=check-0040-trace.js node chromium-http.cjs "${CHROMIUM:?}" >0040-chromium.json
node 0040-summarize.cjs >0040-results.json
~~~

Raw traces: concatenate all raw-base64.part-* in lexical order and decode with base64 -d. Result SHA-256: a62b1519ee7bca6feadabe8194ca9e8aa01f3160450db7cb6097f544201d945b.
