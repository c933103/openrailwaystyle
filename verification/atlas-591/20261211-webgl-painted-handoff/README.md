# WebGL station-label pixels and reverse handoff (Dec 11, 05:40 UTC)

Scope: [Railway Atlas issue 591](https://github.com/c933103/openrailwaystyle/issues/591), building on the [04:40 placement result](https://github.com/c933103/openrailwaystyle/blob/e295aadb85f6294fcf254dc8c77da231486ea4ae/verification/atlas-591/20261211-webgl-placement-handoff/README.md). This is bounded browser evidence, not a production patch. The deployed site and issue state are unchanged by this experiment.

## What was compared

Repository main checked at `4f2e4803469d08ae243ed7f8ce6a6d08403d1764`. Verified loopback app, style, HTML and worker Git blob IDs match that commit: `12830880b9d2988ae6b239a268df0c315314d970`, `7db066bdf0fe958dd7d67629d93445ebedc88cfe`, `f7f4036c48838665f366ea153eac45f3f734b5bf`, `b0422ec218149af0d2cb411f07d100c522510065` respectively. The generated pinned MapLibre JavaScript checked SHA-256 `bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86` before each injection. Use the matching native build and dependency setup, not a random upstream MapLibre build. No underlying fixture data were read from public OpenRailwayMap; the harness blocks unmocked traffic.

Software Chromium 156, 990×670 CSS pixels (DPR 1), mounted Atlas, typed identity node-566997277, intentionally separated representations. Substitute magenta/red and blue for the two instances of that exact typed station identity only; the other station names remain grey and paint layout is otherwise unchanged. Set diagnostic colors after theme load (the application overrides style-file colors initially). Each render event reads the actual WebGL framebuffer in a 300×116 region centered on the two labels. Color difference cuts reject near-grey/background, and at least 16 pixels of each color count as a painted label; this is a controlled proxy, not a human legibility or hard timing budget. No changes to layout, collisions, glyph text or source eligibility from the color probes. Frame counts depend on host scheduling and cannot be compared as time improvements. The exact vendor run stops deliberately after initial admission, so its request count is not directly comparable to the longer two candidate paths.

Legend: **R** curated pixels only; **B** provider pixels only; **X** both pixel groups; **.** neither group. Deliberate initial unready, denylist, and handoff exclusions are kept separate. A mean or a final render query would miss short visible duplicates or gaps.

## Results

Baseline (no runtime code patch) really paints both after admission in both ordinary and date-line layouts. The placement-only candidate paints both during loading and both directions of a collision handoff, despite giving one settled queried label. Immediate handoff for paired IDs removes the observed dual paint, but still leaves a distinct reverse-handoff gap when a currently winning curated layer is hidden.

On the normal timing replay the provider source stayed ready and the previous placement still treated the now-hidden curated label as winner and the provider as rejected (`placement 34`, pair [5,3]). Both were absent in ten sampled frames 45–331 ms after hide. The new placement (`35`) first drew 416 provider pixels at about 366 ms with provider opacity already **1**, not a slow opacity ramp nor a tile refetch. This identifies the retained placement scheduling as the obstacle in this path. The zoom-to-medium boundary is a separate open transition; do not infer it from the curated visibility test.

A one-shot immediate-placement control did fire (12.2 ms after the visibility change), but the newly placed pass again accepted the old, now-hidden curated bucket. It left 10 ordinary and 8 date-line blank frames; the logged repeat left 11. This falsifies “just refresh placement sooner.” The discriminating variant also rejects the hidden curated layer **at placement eligibility**, before it can reserve identity/collision space. It painted full provider text in the **first sampled render** (42.0 and 42.2 ms from toggle, including framebuffer readback). There were no blank frames on hide (0/10 ordinary, 0/7 date line), no dual paint across the entire corresponding 182+147 sampled frames, and no additional tile-layer reads (43 each). The older placement-only pair showed 23/155 and 13/112 dual-paint frames. A small pan, ordinary collision fallback, distinct typed way, station circles and settled z7.1 checks still pass in the same replay. Do not extrapolate the synchronous pass or its timing to real devices; frequency/cost under style transitions is unmeasured.

[Raw bounded fixtures and sample traces](evidence.tar.xz) include both failures and controls. The immediate-placement-only variant is a negative control, not a proposed browser change.

### Replaying the fixtures

With Chromium headless shell and the repository npm dependencies already present, run from the exact mounted Atlas checkout. Unpack `evidence.tar.xz` into a scratch directory. Set `CHROME` to the executable path. Use isolated HOME/XDG/TMPDIR for each local browser. For ordinary and date-line layouts set `FIXTURE_SEAM=0` and `1`, respectively:

```sh
ATLAS_ARM=baseline node /path/replay-final.mjs   # exact vendor, static control
ATLAS_ATOMIC=0 node /path/replay-paint.mjs        # placement reservation only
ATLAS_ATOMIC=1 node /path/replay-paint.mjs        # reservation plus paired opacity
ATLAS_ATOMIC=1 node /path/replay-timing.mjs       # placement IDs/opacity and pixel times
ATLAS_ATOMIC=1 node /path/replay-force.mjs        # one-shot forcing experiment, not proven fix
ATLAS_ATOMIC=1 node /path/replay-event.mjs        # one-shot and diagnostic hook trace
ATLAS_ATOMIC=1 node /path/replay-visible.mjs      # immediate pass + actual visibility eligibility
python3 /path/summarize.py /path                 # rebuild the recorded phase table
```

The experiment leaves Noto shaping, station-platform markers, density, Canvas and actual Safari acceptance untouched. Acceptance for the next candidate needs the visible fallback and same-identity deduplication in **both** directions, including absence of blank paint when the alternative is already ready; independently validate unrelated labels, language/source changes, mixed world copies, higher-zoom handoff and frame pacing, and retain a negative on exact old code.
