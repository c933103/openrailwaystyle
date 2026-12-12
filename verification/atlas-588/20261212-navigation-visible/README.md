# Prior-document control for the Chromium compositor stall

Decision evidence for Railway Atlas #588/#631. Not a production optimization. Exact app/main `cbe0f6776b70633ec9b8edca87ee0befb7f71384` (`styles/app.mjs` blob `17be505ae28d58b882bc74a356e7f61d771f7b32`); Chromium Headless Shell 156.0.8078.4 on ANGLE SwiftShader, no hardware GPU. Same sparse fixture camera, WebGL, Track Counts on, viewport 960×640 CSS px at DPR 1, tracing enabled, cold browser instance/context, matched 250 ms hold before Atlas navigation. Matched first-party code and 56 synthetic URL/queries and lengths per launch (9,203 bytes); no requests to the real map provider. All eight final canvas screenshots are byte-identical.

| Outcome | Initial blank tab (n=4) | Same-origin no-store inert HTML first (n=4) |
|---|---:|---:|
| Renderer-main compositor teardowns ≥5 ms per run | 1, 1, 1, 1 | 2, 2, 2, 2 |
| Median largest teardown | 275.0 ms | 222.4 ms |
| Median sum of separate teardown intervals | 275.0 ms | 305.7 ms |
| Median first captured image with rail and station (estimated display timestamp) | 1,566.6 ms | 1,588.4 ms |

The primer contained no app assets and no WebGL; the instrumentation ran the same initial observation script. It stayed in the Atlas renderer process in all four primed trials. The pattern shows how navigation history can move or add native teardown in this setup, not whether origin, document reuse, HTTP transport warm-up, or compositor scheduling is individually responsible. In tracing, every stop was in Blink WidgetBase::Shutdown and overlapped a compositor FinishGLOnImplThread. All were after the first rail protocol and before the first captured positive frame. Highlighting just the longest stop would incorrectly suggest a >50 ms improvement; the pass did not achieve a reproducible first-visible improvement. This points away from decoding changes for this particular native wait, not against every CPU candidate in #631.

Visual scorer uses 535 rail and 168 station pixels, calibrated on same-run blank/rail-only/station-only controls and the settled full frame. Negative-control score pairs were [0,0], [1,0], [0,1], [1,1]. The first positive compositor screenshots are content witnesses, not physical screen timing. Chromium's [capture implementation](https://chromium.googlesource.com/experimental/chromium/src/+/HEAD/content/browser/devtools/protocol/tracing_handler.cc) describes the estimate. Each positive image matched renderer PipelineReporter by begin-frame source/sequence and joined to Viz finish-swap by display trace ID. Seven of eight had both all and partial reporters, one only partial, so the reported swap candidates are not an exact one-to-one screenshot match and no physical-display timing is inferred. All candidates finished 7.4–25.25 ms after the estimated image time. First positive feature query differs from the captured-image estimate and is not used as paint timing.

No production renderer/DPR/app change, no Wasm port, and no evidence about physical GPU, native Safari or phones. Keep the ≥50 ms user-facing threshold and visual quality check; next compare an acceleration-capable box or a bounded runtime CPU candidate with causes that reproduce on more than this navigation fixture.

## Reproduction

Build the named Atlas main checkout with its lockfiles; enable its existing local preview and synthetic provider fixture scripts. Put harness.mjs in base/scripts/profile-navigation-present-0640.local.mjs of that checkout. Run run.sh beside the base/ directory, with CHROMIUM_EXECUTABLE pointing to the named version. Score with Python, NumPy 2.3.5 and Pillow 13.0.0: python score.py <run-root>. The raw packet's SHA256SUMS validates run directories, logs and summary, independently of the configured Chromium executable. No app files are changed except adding an untracked diagnostic harness.
