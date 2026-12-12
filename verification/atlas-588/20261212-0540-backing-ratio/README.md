# Chromium compositor wait: separate page DPR from map backing size

This is diagnostic evidence for #588/#631, not a production patch or adoption recommendation. Exact runtime checkout base is Atlas `cbe0f6776b70633ec9b8edca87ee0befb7f71384`; runtime app Git blob `17be505ae28d58b882bc74a356e7f61d771f7b32`, SHA-256 `2f470d7a3fc8c25884590eb1916365d09d24fdb3a0f9ea231a6b309485031506`. The browser is Chromium Headless Shell 156.0.8078.4 on ANGLE Vulkan SwiftShader, software only. No DRM node or physical accelerator was available. The sparse loopback fixture, camera, 960×640 CSS viewport, content, cold browser process, and trace settings were held fixed. Requests to real providers were not sent. Continuous tracing screenshots were off.

| Comparison (four launches per arm) | 960×640 map buffer | 1920×1280 map buffer |
|---|---:|---:|
| Change page DPR 1→2: median renderer compositor stop | 318.8 ms | 470.1 ms |
| Page DPR fixed at 2; alter only map backing ratio: median renderer compositor stop | 305.8 ms | 665.6 ms |
| Page DPR fixed at 2: individual compositor stops | 262.6, 293.6, 318.0, 326.8 ms | 166.5, 659.8, 671.4, 882.0 ms |
| Page DPR fixed at 2: median first positive rail + station query | 1,564.4 ms | 1,910.6 ms |

Matrix order was interleaved. All 16 launches delivered 56 identical URL/query/length tuples, 9,203 synthetic bytes, and witnessed three rail features plus one station. The stop starts after the rail protocol in these runs and finishes before the first positive feature poll. This ordering does **not** establish first visible pixel timing; no continuous screenshots were collected. The native finish/teardown path remains mixed with other browser work and varies even in one arm. Do not compare across the two experiments as paired trials. This diagnostic does not set a production renderer threshold and does not show the effect on physical GPUs, native Safari, phones, or other areas.

At fixed DPR 2, final frames were byte-identical within an arm, but not between arms. One matched pair differs at 21,743 of 2,457,600 screenshot pixels, in the fixture rail/label band; `compare-crop.png` shows the softer map text when a 1× backing is composited on a 2× page. Feature count parity is not visual parity. The one-line ratio override is an isolation test, not a proposed fix. Do not downsample users' maps based on this. The controlled evidence shifts priority to browser graphics surface work in this trace; it does not justify a decoder Wasm port. Next: test hardware/actual first-presented frames; trace the responsible raster work, then change only avoidable work while preserving image quality.

## Reproduction

Install the exact checkout's locked dependencies and build/provision its existing renderer fixture assets. Copy `harness.mjs` to `base/scripts/profile-capture-overhead.mjs` in a disposable checkout named `base` next to these scripts; copy it to `base/scripts/profile-backing-ratio.mjs` with the supplied `backing-ratio.patch` applied. Accept a locally installed Chromium executable through `CHROMIUM_EXECUTABLE` or update the binary path in the replay scripts. Use `run.sh` and `backing.sh`; `compare.py <output directory>` reads `score-original.py` and the producer's result directories. Python Pillow is needed. Keep the first-party loopback and synthetic transport guard enabled. All source modifications are route-local instrumentation or the experimental one-line backing ratio.
