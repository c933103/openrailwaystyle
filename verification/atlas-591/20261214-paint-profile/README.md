# Dense Canvas station carry: browser callback and heap evidence

Part of Atlas #588 and draft #635. This is separate from the adjacent-tile
correctness fixture. Exact old 6df8fb9a79712406df0596009170990e20539b74, bundle
50110bd2802d45b0600c002c5f397afe7cf80418bfd877d6450d45795c07144c; exact draft
2ce86c4da568b7826a66336d07b0902bd07bea60, bundle
efcd5928ebb4264588d71b501f72a039ccaaa5d774663d33414416b9641f5257. Headless
Chromium 156.0.8078.4, fixture-only, built v2 Canvas assets, Linux. No
production request. No changes to the production source.

The mounted application at z10.3 receives two target stations and 768
synthetic background stations. Start at the same ground position; use
two ordinary pointer drags and reversals in each of pre-detail, high-detail
with both target replies gated, and high-detail after settlement. Script
checks both controlled requests are pending in the entire measured
pending phase, then releases them. Test windows: desktop 1024×720 no CPU
throttling, and 480×824 with Chromium CDP 4× CPU throttling. That latter
condition is a resource sensitivity, not an actual phone, and neither
measurement includes WebGL. A RAF callback timer samples only callbacks
making a real Canvas clear/draw. RAF intervals are separately sampled and
are not display timing or Event Timing. After each measured phase, explicitly
GC and sample the **page** JS heap outside timing (not worker, native or GPU
memory). The instrumentation creates some trace objects; deltas are
comparative, not byte accounting or a standalone cache size. No public
ORM traffic and no app startup/network benchmark in this file.

The draft does more useful pending paint work than the base because the
base drops the target marker/name, and fewer background names pass layout.
Therefore the wall time difference is **incremental delivered workload**,
not a causal estimate for the snapshot helper in isolation. Treat the RAF
tail and apparent settled differences cautiously, and do not compare the
base's blank target output as if it were equivalent. No review approval,
deployment, claim of a fix for the cross-tile gap, or production speed claim.
Do not advance the PR solely because sprite correctness and CI are green.
Next: break down carry admission, circle paint, per-style expression
resolution, label layout/collision and camera changes within the exact
same output. Optimize the measured component without dropping restored
names, losing terminal empty behavior, or raising a timeout. Repeat
main-thread, heap and feature-presence checks on both renderer modes when
the specific change applies to both.

Copy the provided check to scripts/check-flat-station-paint-profile-evidence.mjs
in each disposable exact checkout. Build the project's Canvas bundle using
its pinned dependencies, invoke the script from the checkout root, choose
ATLAS_PROFILE_FORM=desktop or mobile, and set CHROMIUM_EXECUTABLE to the
pinned headless shell. Each fresh context uses an isolated profile, both
providers fenced by Atlas's browser guard. Set ATLAS_PROFILE_REPS to 3 for
the first series and 2 for reversed block order. To recompute the summary:
extract the profile-*.json.gz files in one directory and pass the unpacked
directory to summarize-paint-profile.py. Statistics use nearest-rank within
context, then medians across contexts. Comparison with reverse ordering is
reported separately in the raw and per-file summary. Files contain only
synthetic station names and generated browser observations.

## Pending phase results

Median of five within-context p95 measurements; 3 in the first order and 2 in reverse. Heap is median pending-minus-pre after GC.

| Window | Revision | Fresh contexts | Render callback p95 (ms) | RAF interval p95 (ms) | Page JS heap delta (MiB) | Target label frames |
|---|---|---:|---:|---:|---:|---:|
| desktop | baseline | 5 | 12.7 | 16.7 | 0.846 | 0/38 |
| mobile | baseline | 5 | 64.3 | 50.1 | 0.779 | 0/36 |
| desktop | candidate | 5 | 25.6 | 16.8 | 1.123 | 38/38 |
| mobile | candidate | 5 | 131.9 | 100 | 1.085 | 36/36 |

The increase in pending render callback time was present in both sequencing blocks. RAF intervals must not be equated to callback time: desktop median pending interval remained near one refresh even though the app's callback took longer. The desktop ready results and emulated mobile settled results are not a repeatable ranking. The delayed Support browser check may have overlapped only the initial baseline mobile block; the reversed mobile block, run after that tab closed, still showed the same ordering. No smoothing, fallback changes or provider policy changes were made.
