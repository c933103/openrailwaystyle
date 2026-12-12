# Atlas #588 / #631 — glyph route, actor queue, and captured map pixels

Fixture-only, December 12, 19:40 UTC. Matched deployed source `791e42819759bd9a99d35e5b1b27a492ba202f03`, tree `630dd6d7ca3a79fe25c269416397a54be4bbc3d7`. The public app and MapLibre asset hashes equal the local inputs. Local vs public `tile-labels.js` differed only in the injected build commit and source link, byte-checked over the entire asset. No tile/provider requests leave the fixture. Desktop Chromium Headless Shell 159, SwiftShader, 960×640 DPR 1; not mobile, accelerated GPU, or Safari.

In the serial instrumented ABBA block (arms 10–13), all four runs had 24 identical tile paths and 20,565 tile bytes, one identical 115,882-byte glyph response, 224 parsed glyphs and identical settled canvas SHA-256. The matrix includes an independent blank/rail-only/station-only/full pixel calibration (2,387 rail and 90 station pixels); each settled control responds only to the class actually present. A positive frame has both signal scores ≥0.25; frames are trace compositor screenshots with estimated display timestamps, not physical presentation or the complete frame stream.

| Serial arm | Glyph fixture hold | Last negative to first positive compositor sample |
| --- | ---: | ---: |
| 10 | 0 ms | 1677.6–1727.6 ms |
| 11 | 250 ms | 1818.2–1851.5 ms |
| 12 | 250 ms | 1827.7–1877.7 ms |
| 13 | 0 ms | 1598.0–1648.0 ms |

The median first positive sample moved about **177 ms** in this four-run block. Rail pixels arrived before station pixels in all four. Another earlier timing set (arms 4–7; overlapping host tasks including the protocol pilot, no protocol probes) was not directionally consistent: one no-hold case was slower than both held cases. Report the evidence of a sensitive critical path, not a universal impact or an expected shipping gain.

The serial probe joins 48 native message IDs. With no artificial hold, worker→main receive reached 331 ms and worker-receive→worker-handler 28 ms across the two arms, compared with Latin range augmentation 1.8 ms, PBF parse 0.6–1.1 ms and each bitmap-clone loop up to 0.5 ms. With hold, the route/response took ~257–259 ms end-to-end (including the controlled wait), augmentation 0.9–1.1 ms, decode 0.6–0.8 ms, and worker receive→handler reached 38 ms. Tiny signed values for cross-thread boundaries are not exact transport estimates (possibly overlapping send/receive and clock resolution). Worker-post→main-receive includes receiver scheduling and cannot be assigned to serialization, JS execution or network from these signals alone. The large no-hold worker→main sample is one observation, not a repeatable single-cause finding. Latin input/output byte counts are equal, not validation for CJK/Mongolian augmentation.

**Decision:** no Wasm port for Latin glyph parse/clone on this evidence. Diagnose queue versus long main task with adjacent per-thread timeline, and test non-Latin generated ranges separately before considering optimization. Keep station geometry vs caption dependencies, actual affected devices, both renderer parity and old/new fixture gates independent. No runtime, deployment or acceptance change. 32 request-pool tests passed unchanged.

## Reproduction

Check out the pinned source and prepare the site's generated browser assets and project dependencies (see the development guide). Copy `actor-harness.mjs` to `scripts/profile-glyph-1940.local.mjs`; copy that script to a second filename for the protocol run after applying `protocol.patch` to the expected path (or preserve a copy of the unpatched harness for arms 0–7). Use the exact bundled MapLibre asset SHA-256 `bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86`; shipped glyph-route bundle SHA-256 `53a22e59ae0b22a5daabcb6a09bc5c5f2de3923f4dc1f4e673ef12dd0dc54a5a`. Keep fixture traffic only. Common environment: CHROMIUM_EXECUTABLE, ATLAS_MODES=webgl:dense, ATLAS_COLD_ONLY=1, ATLAS_SCREEN=1, ATLAS_OUTPUT per arm. Controls 00–03 use ATLAS_KERNEL=0, ATLAS_GLYPH_HOLD=0, ATLAS_PIXEL_CONTROL=blank,no-rail,no-station,full respectively. Arms 04–07 use the actor-only harness, ATLAS_KERNEL=1, controls full, hold 0/250/250/0. Arms 08–09 are protocol pilots (hold 0/250, tracing off). Arms 10–13 use protocol harness with tracing, control full, hold 0/250/250/0. For all except 08–09 set ATLAS_TRACE=1. Score with Python, numpy and Pillow.

`evidence.tar.xz` SHA-256 `ab57979f0c505eaf71470e866ff68b4aac26cc8887346ff2d40303511934cf90`. Contains the actor tuples, wire ledger, selected timeline types including all captured images, and settled canvas PNGs. Extract in a fresh directory and run `python score-1940.py raw`. No browser profiles, external maps or credentials.
