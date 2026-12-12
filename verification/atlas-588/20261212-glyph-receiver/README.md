# Glyph reply: renderer-main scheduler attribution

Railway Atlas issues #588 and #631, December 12 20:40 UTC slot. Reused the exact fixture build from commit 791e42819759bd9a99d35e5b1b27a492ba202f03 (tree 630dd6d7ca3a79fe25c269416397a54be4bbc3d7), Chromium Headless Shell 159/SwiftShader, DPR 1. Synthetic loopback only. Four serial ABBA cold runs, with zero/250/250/zero ms requested glyph fixture hold (actual hold approximately 1.83/249.65/256.62/2.73 ms). All 48 worker-to-main messages join to eight trace marks by native actor ID and all four runs have 24 identical tile paths, 20,565 tile bytes, and byte-identical settled canvas PNGs. This test did not measure native Safari, mobile, GPU or physical presentation and does not calculate saved time.

Measure worker-post to renderer-main-receive on Chromium's monotonic trace clock. Join on ID, require both thread names, require the one containing renderer-main RunTask for reception, calculate the union of preceding RunTask wall-time overlaps before that task starts, and retain unaccounted wall time separately. The measured time does not identify off-thread processing, wake/runnable state, exact postMessage transport, or CPU time in the overlapped fraction of a task. The scheduler task's own whole-task CPU time is retained as context, not allocated proportionately.

| Arm, requested hold | Largest post to receive | Prior renderer task overlap | Not covered before receiver task | Inside receiving task |
| --- | ---: | ---: | ---: | ---: |
| 0, 0 ms | 19.301 ms | 18.894 ms | 0.365 ms | 0.042 ms |
| 1, 250 ms | 2.448 ms | 0.717 ms | 1.680 ms | 0.051 ms |
| 2, 250 ms | 38.278 ms | 36.331 ms | 1.887 ms | 0.060 ms |
| 3, 0 ms | 43.497 ms | 9.007 ms | 34.220 ms | 0.270 ms |

In the first and third rows, a large overlap includes a main-frame task whose nested activities include FireAnimationFrame and FunctionCall. Arm 3 disproves treating all of every observed delay as continuous renderer-main JavaScript. Conversely, absence of a prior task marker does not prove idle or GPU, nor does four-run tracing explain the earlier 331 ms outlier. The artificial glyph-response hold occurs later than this boundary; the arms are not a causal comparison of receiver delays. No Wasm recommendation or runtime change; next capture renderer runnable/off-CPU state where permitted, and separately measure CJK/Noto/Mongolian generation.

Run receiver-harness.mjs as the prior linked actor harness, see issue #588. Enable ATLAS_TRACE=1 and ATLAS_KERNEL=1, ATLAS_PIXEL_CONTROL=full, ATLAS_COLD_ONLY=1, ATLAS_MODES=webgl:dense, ATLAS_SCREEN=1, and the four ATLAS_GLYPH_HOLD settings above. Extract receiver-evidence.tar.xz into a fresh directory and run python score-receiver.py with that directory as its sole argument. The filtered traces, scoped sample payloads, and final canvases reproduce scored.json byte-for-byte. Archive SHA-256 5205b52b04306d228e8f2dfee5cfae7992c4fcf330492ce8d6e8c5736e42963b. No browser profiles, credentials or third-party tiles.
