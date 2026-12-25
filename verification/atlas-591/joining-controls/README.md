# Station script joining controls

The previous head `ca227bb3d20cd7ecb6df099c0248f1b6995eb83c` fails
the new focused test: its Canvas painter gets `ᠠ ᠠ` and a separate ZWJ
instead of the original single Mongolian run `ᠠ‍ᠠ`. The fixed caption
partition reuses the same shaping-run logic as the regular Mongolian
layout, rather than reclassifying Unicode controls from raw script
segments. The test exercises ZWJ and ZWNJ, variation and the narrow
suffix space, two Mongolian words, Latin/Cyrillic order, and CRLF.

The exact candidate built with token `20261212-canvas-station-script-2`
passed mounted Chromium 156 with each control character in the same word
for traditional-only and both mixed-script orders; all held the same
station-relative native ink throughout the date-line pan/return.
Copy this directory's `probe.mjs` to the checkout's `scripts/` before
running. With Playwright and built assets:

```sh
POINT=8205 CHROMIUM_EXECUTABLE=/path/to/chromium node scripts/probe.mjs zwj.json
POINT=8204 CHROMIUM_EXECUTABLE=/path/to/chromium node scripts/probe.mjs zwnj.json
```

`offline.json` is the existing Canvas release probe rerun from built
old and new #620 heads: a failed new bundle preserves an offline-capable
prior shell; clean retry and fresh/old offline tabs use their own exact
bundle and responding track worker. Only local fixtures. No actual
WebGL/serving-rail verification or deployment.
