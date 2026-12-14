# Dense Canvas: attribute painted frame cost without dropping labels

Part of #588 and draft #635. Candidate checked out at
`2ce86c4da568b7826a66336d07b0902bd07bea60`, exact built bundle SHA-256
`efcd5928ebb4264588d71b501f72a039ccaaa5d774663d33414416b9641f5257`.
Only disposable local bundles were changed. The two instrumented variants are
`fd11727fae3b0e08aa4a34320dc1214043f185c35f2a84cadefdf478ff416dbb`
(timers only) and
`50baaa09ed56f69724434c7e702d8081444c32d2f1be6b11b36677e6cc3fe06b`
(timers plus literal-property pilot). Neither is an exact production artifact.

## Same workload and pixels

Use the full Canvas map entry point, synthetic 768 background stations plus two
target stations, z10.3, pan and reverse while both high-detail replies are held.
Chromium Headless 156.0.8078.4, 480 by 824, 4x CDP CPU throttle, fresh contexts,
guarded local fixtures, no public ORM traffic. Never infer phone/compositor,
production, other zooms or WebGL timings from this. The exact candidate and traced
candidate had identical distinct ordered paint-text position signatures within
each of the three phases (10/10 each). Same returned-view Canvas PNG data URL
SHA-256, names, coordinates and remaining background labels are asserted across
the later traced, pilot and exact arms. This tests that the timings are not
bought by omitting targets or background output in this case. It does not prove
equivalence for every live dataset, font, or viewport.

## Result

The two repeat contexts in the first attribution pass spent, at the median
measured pending frame, roughly **25.3 ms generating label candidates** and
**21.8 ms laying out/painting labels** (including measurement and collision),
versus **16.5 ms on geometry**. Median carry preparation was **0.03 ms**, its
within-context p95 medians **0.55 ms**; carry capture ran below a millisecond
in the same pending phase. Decode time is measured inside its callers; do not
sum it again. Timers aggregate layers and use coarse intervals; a sampled zero
does not mean no work. The earlier carry-vs-blank comparison compared unequal
output; this measures which work dominates when the station is visible. It does
not identify a startup cost or prove that the carry helper is free on other
datasets.

The pilot pre-resolved only syntax-level literal/default properties when
compiling a layer, leaving filter/zoom/feature-state expressions dynamic and
avoiding per-feature intermediate entry arrays. Across two blocks, median
candidate-work fell **27.55→23.65 ms** and **25.48→18.52 ms** respectively
(medians of context medians). Full callback p95, measured separately, moved in
opposite directions (**100.1→111.3 ms**, then **117.3→110.75 ms**). First block
ran pilot before trace, second trace before pilot. That does not establish a
repeatable frame-tail improvement. **Do not ship or merge the pilot.**
73 focused/differential tests passed (37 exact-vs-pilot resolver test groups, each
with multilingual inputs, zoom/filter-zoom combinations and feature state).
Keep #635 draft and #588/#591 open. No production, provider, station coverage
or timeout change. Next isolate native text measurement/shaping from collision
and transform costs; any reusable layout must validate font availability,
style and zoom changes, native scripts, wraps, and terminal tile states.

## Reproduce

With current directory at a disposable exact-candidate checkout, its Canvas
bundle built with the pinned lockfile and dependencies and the Chromium binary
explicitly selected, run `bash /path/to/evidence/rebuild.sh`. The helper modifies
only that disposable checkout. If re-running, use a fresh copy so prior outputs
do not get reused. Recompute all summary metrics from the saved raw fixtures:
`python compare.py` in this evidence directory. The aggregate includes two
contexts per arm, 14 total, and all timings are scoped to real Canvas draw
callbacks. The calibration, pixel capture, and forced heap read occur outside
the measured per-phase frames. Node's raw TAP output is retained separately.
