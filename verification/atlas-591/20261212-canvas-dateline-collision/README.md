# Mounted Canvas station labels across the date line

This is an independent loopback fixture for Atlas #620 and #591. Use the
complete built source tree at candidate `ca227bb3d20cd7ecb6df099c0248f1b6995eb83c`
(tree `d7e9c548c158f97982350aaca26e1bd7132a50b8`). Copy
`probe-wrap.mjs` into its `scripts/` directory, build the project's assets,
and run from that checkout:

```sh
ATLAS_HOLD_FONT=1 CHROMIUM_EXECUTABLE=/path/to/chromium \
  node scripts/probe-wrap.mjs /tmp/canvas-wrap.json
ATLAS_HOLD_FONT=1 CHROMIUM_EXECUTABLE=/path/to/chromium \
  ATLAS_BASE_BUNDLE=/built/21d8d90/styles/vendor/flat-browser.js \
  node scripts/probe-wrap.mjs /tmp/canvas-wrap-negative.json
```

The negative intentionally fails the relative-ink assertion; it substitutes
only the built Canvas bundle from `21d8d90c81a824c79247cf891499bf95eff6bf18`,
keeping the same app shell, browser, font, provider fixture and gesture.
The test retains native drawing, coloring fixture vertical-script ink
separately so bitmap analysis can distinguish it from its horizontal run.

The real app starts at 179.98°E and pans 100 CSS pixels to −179.9513°, then
returns. There are three typed station points astride the cut and synthetic
serving rails split at the cut. In Chromium 156.0.8078.4, the candidate
painted one vertical run per station each time, with 366 sampled ink
pixels per run, unchanged bounds within the configured tolerance and
marker centroids exactly on the rail row in this fixture. With the font
request held, all markers remain, no station text painted, and both
independent labels have space. After release, only the actual overlapping
label X is suppressed; control label O remains throughout the round trip.
With the old bundle, the short mixed station has a 63 px lateral
displacement relative to the pure column, the long mixed column has no
ink inside its own measurement window, and X/O selection is reversed.

Not verified here: permanent font failure/recovery, labels in WebGL,
physical stop-to-serving-track alignment, every viewport edge, and live
deployment. No external tile traffic and no code change to the PR.
