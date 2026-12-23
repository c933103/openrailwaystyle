# Native Firefox qualification of #666, 2026-12-23 22:40 UTC

The application candidate head ff8f4886ffa6d50049b4699330c38b8d18259897
and previous main 55a4567a9115425ba1ba7f4b144a919aa299b5d7
use style Git blobs 838cb3354a7743ee3bc34ca8ab5c0aa3a8595dc9 and
7db066bdf0fe958dd7d67629d93445ebedc88cfe respectively (read back from pinned paths).
The earlier Firefox profile launch error was reproduced with the inherited
home; a new writable scratch HOME and XDG dirs, including tmp and mode-0700
runtime directory, allowed the existing pinned Firefox 157.0 binary to
launch. No profile or credential data is included.

The unchanged application Canvas runtime was tested using the candidate and
old generated styles, same one-real historical station fixture, network
guard and fixture-only provider. The Firefox preference webgl.disabled was
set and a new canvas actually returned no WebGL2 context. All paired nine
settled zoom-position images across the z12 boundary are pixel-identical
and byte-identical, with identical label text counts and blue-ink counts.
Both requested exactly 12 fixture provider tiles; no page errors.

The initial parallel comparison observed 1 versus 4 zero-label/zero-ink
samples during asynchronous loads; timing is not a causal comparison.
A sequential rerun with explicit 450 ms delay on z10/z11 fixture requests
produced 10 zero-label/zero-ink samples in each arm (stock 5 at z11.99, 5
at z10.2; candidate 4 at z11.99, 1 at z12.01, 5 at z10.2), again nine
settled pairs pixel and byte-identical. These tests do NOT fix the Canvas
pending-retention gap (existing #635). The 450 ms delay is a diagnostic
fixture, not a production timer. The actual WebGL context was unavailable in
headless Firefox even with software preference; the existing Chromium WebGL
fix and hosted browser matrix are separate evidence. No Firefox WebGL
claim. No public providers contacted.

The local fixture in this archive uses STYLE_OVERRIDE to load one of the
two exact style bytes without modifying runtime source, and TILE_DELAY=1
for the artificial fixture delay. Run from an exact source checkout with
fixture under verification/atlas-591/20261223-2140-zoom-threshold/ and the
historical-names.geojson previously preserved there. Use separate fresh HOME/
XDG paths and an existing Firefox executable. EVIDENCE_DIR is writable.
