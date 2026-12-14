# #588 Canvas station candidate split and bounded filter pilot

Evidence only. No change to the deployed code, draft PR #635 or Work-owned #587.
Main: 6df8fb9a79712406df0596009170990e20539b74; draft #635:
2ce86c4da568b7826a66336d07b0902bd07bea60. The preparer enforces both exact
source blobs and all three expected built bundle hashes.

## What is measured

An exact control and an instrumented build both use the mounted Atlas page,
Canvas, two intentionally pending higher-detail tiles, two named sentinels,
and 192 or 768 generated background stations (fixed-z same-zoom pan/return).
Chromium 156 is 4x CPU throttled; Firefox 157 is native. Both use 480x824 CSS
pixels. Trace clocks are nested in the instrumented build and perturb execution:
their medians are not exact cycle attribution or additive against another
run's median. Batch time starts inside flatLabelCandidates; it does not measure
the preceding frame-level allowFeature work or the later collision/layout pass.
Expression-clock time is for all style operands after the filter. The remaining
batch time includes projection, iteration, object construction, state lookups
and timing overhead. Firefox inner clock values are quantized.

The independent pilot stores just the boolean result for vetted combinations
of scalar filter inputs for each station style layer, at most 96 entries per
layer for one exact style zoom. It does not cache per-feature paint, geography,
admission, projection or labels; unsupported expressions and unusual input
values go through the original MapLibre filter. The first pilot build had an
insufficient grammar check for legacy comparisons, so its two browser results
were excluded by hash. The retained version conservatively opts out for such
comparisons, including nested legacy syntax. It passed 3,117 original resolver
and placement comparisons and 53,568 additional mixed-attribute/legacy
comparisons. These prove equality only for tested inputs, not live acceptance.

The mixed dense fixture keeps both sentinel features and the same geometry,
but background station mode, status, size and some missing attributes vary.
It tests whether the estimate survives a less repetitive attribute distribution.
It must only be compared to its own exact branch control.

## Restore

Verify and concatenate the ordered trace fragments using their file sequence,
base64-decode and verify the gzip hash in trace-checks.json. Unpack into a clean
folder alongside summarize.mjs and run node summarize.mjs; cmp against result.json.
An expected two mismatched-build samples are recorded but not counted. No map
traffic or launch is needed to reproduce the reported aggregation.

To build fresh, prepare the pinned source, preview assets and dependencies
from the parent constant-hoist evidence. Run from this folder:
  bash prepare.sh NEW_FOLDER PREPARED_CONSTANT_HOIST_PREVIEW
In the output folder:
  bash replay.sh CHROMIUM FIREFOX
  ATLAS_ORDER=membership bash replay.sh CHROMIUM FIREFOX
  SUFFIX=b ATLAS_ORDER='membership exact' bash replay.sh CHROMIUM FIREFOX
  bash replay-mix.sh CHROMIUM FIREFOX
  node summarize.mjs > result.json
Fresh timing runs vary and will not contain the two intentionally discarded
unvetted samples. Body/data fixtures are local and only mocked provider responses.

## Results and decision

23 accepted browser runs, with 828 pending callbacks showing both sentinels.
In each engine, density and dataset pairing, full pending-return RGBA,
visible labels, their captured positions and camera URL match. This is
not equality for every intermediate pixel, click behavior, offscreen
culling rule, or loaded live providers.

The dense homogeneous instrumented run did 5,390 filter evaluations per
frame, rejected 4,620 (85.7%) and evaluated 770 style outputs. With mixed
background data, 4,661 of 5,390 were rejected (86.5%), leaving 729 style
outputs. Dense Chromium 4x median nested candidate batch/filter/style
times were 33.4/14.6/10.1 ms homogeneous and 33.6/13.7/11.8 ms mixed.
The candidate data show repeated eligibility checks, not merely color
resolution, and not a user device speed forecast.

The bounded membership cache is not a release candidate. The 768-station
homogeneous Chromium control callbacks had medians 62.2 and 65.8 ms;
the single accepted candidate did 58.6 ms. But sparse Chromium p95 rose
to 38.2 ms (controls 25.4 and 30.6 ms), and mixed Chromium median was
60.4 vs 61.1 ms (same rAF p95 83.4 ms, noisier callback tail).
Firefox was mixed. Requested-GC Chromium heap was within a few KiB for
the bounded pilot, not a space improvement estimate. These are run-specific
values and no general improvement. Next use a bounded decoded-source
eligibility index to reduce traversal itself instead of only caching the
outcome after repeated traversal; retain exact source, tile, filter zoom
and admission invalidation. Independently verify mixed wrapping, zoom,
replacement, style updates and failed/pending provider paths before any
production integration. The cross-tile move/deletion ambiguity is separate.

For the extra mixed Chromium probe use the same command as replay-mix.sh,
with ATLAS_SPLIT=1 and ATLAS_PROFILE_BUNDLE=split.js for that one case;
save as chromium-768-split-mix.json.
