# Canvas #588: actual Firefox placement, native metrics and collision split

Exact draft #635 at 2ce86c4da568b7826a66336d07b0902bd07bea60. The normal
renderer bundle reproduced exact SHA-256
efcd5928ebb4264588d71b501f72a039ccaaa5d774663d33414416b9641f5257.
Use the pinned Firefox 157 (Playwright build 1555) and fixture assets in the
prior 01:40 evidence and the same pinned esbuild 0.28.2. All requests use
loopback or fixture route responses; no public provider traffic. Real
desktop-sized 1024×720 Canvas with native CPU, not a mobile device or WebGL.
The input returns to the same camera after two identical drag/reversal
gestures, with a fixed 800 ms collection dwell, and the two high-detail
replies remain withheld throughout pending sampling.

An exact uninstrumented code build is compared with an outer-stage probe,
then native measureText timing and collision operation timing in separate
arms. Candidate timings include per-layer decoded admission and style
resolution; placement includes width, shaping and box logic; drawing
times only issuance on the main thread. Nested measures must not be added
to their parent. Firefox's integer-millisecond individual readings and
added wrapper overhead make tiny timing differences particularly noisy.
No wall-time percentage is attributed to a stage of a different arm and
no draw-command timing is used as GPU or display latency.

To reproduce: copy the exact draft styles to control/split/collision/grid
build roots under a sibling directory resolvable through the pinned
node_modules; compile the ordinary renderer with
`esbuild <path>/flat-browser.mjs --bundle --format=esm --platform=browser --target=es2022 --minify --legal-comments=eof`.
Run `python make-split.py <styles-dir>` for the coarse probe, then
`python collision-probe.py <styles-dir>` on a copy for collision.
For the uninstrumented grid, run the retained prior `grid-pilot.py` from a
directory containing the exact draft's file as styles/flat-labels.mjs.
Copy phase-fixed-split.mjs to the exact draft's scripts directory and set
ATLAS_ENGINE=firefox, ATLAS_EXECUTABLE, ATLAS_PROFILE_BUNDLE, ATLAS_DENSITY
(768 or 192), ATLAS_PROFILE_REPS and ATLAS_NATIVE (0 or 1). Use ATLAS_LEAN=0
for the four full-position cross-ordered timing arms. A fixture-only
temporary Firefox profile is sufficient. Only numeric timings, counts,
synthetic sentinel positions and frame hashes are retained.

`python reduce.py <arm names>` makes sanitized receipts; `python compare.py`
replays their visual/digest checks and result. Same-density final RGBA,
sentinel positions and camera are compared and full ordered movement labels
are compared by phase in the grid trial. The independently produced PNG
data URLs were not stable even between exact control runs, so compare raw
RGBA rather than the container bytes.

## Results

The fourteen fresh contexts produced 532 pending draws. Both sentinel names
stayed visible on every draw, with no early replacement. Full RGBA was
identical within each density across arms. The four cross-order timing arms
matched ten distinct ordered movement-frame label signatures per phase
(screenspace positions rounded to 0.1 px by the fixture).
On the dense coarse arm candidate stage was 8 ms median and placement 7 ms,
versus 0–1 ms median issuing the final draw commands. On the narrower native
probe there were 729 width measurements for 21 accepted draw records, with
4 ms median in native calls in both contexts. The separate collision arm
counts approximately 2,881 rectangle queries and 4,660 pairs, but only
1 ms median in collision queries; insert time was below the sampling
resolution. At 192 background points only 183 candidates reached placement
and 11 records drew. A sparse 55 ms outlier still contained 38 ms placement
(3 ms timed collision), so candidate count or collision is not an explanation
for all spikes.

The uninstrumented prior numeric grid changed dense callback p95 from 49
to 48 ms and from 27 to 25 ms across the crossing order. Animation interval
p95 was 33.30–33.54 ms. Both absolute pairs are within a narrow range versus
between-run tail variation and do not establish a meaningful Firefox gain.
The one 102 ms control callback is not representative or an identified
candidate effect. Do not prioritize collision-table changes alone. The
better next experiment is to avoid provably unused candidate layout without
moving, hiding or reordering names, and check the same boundaries in Chromium,
Firefox, mixed scripts and narrow viewports. No WebGL performance result,
production code change, #587 change, merge or deployment.
