# Atlas #591: WebGL fallback must survive failed symbol placement

Source qualified in main `4f2e4803469d08ae243ed7f8ce6a6d08403d1764`: app blob `12830880b9d2988ae6b239a268df0c315314d970`, style blob `7db066bdf0fe958dd7d67629d93445ebedc88cfe`, MapLibre bundle SHA-256 `bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86`. Chromium 156.0.8078.4, 990 × 670, full loopback app, synthetic tile/style fixtures, 43 intercepted tile-layer reads and no external provider calls. The two labels use the same typed identity and same English name; the separate way shares the numeric suffix and name but is a distinct typed identity.

| Phase | Matched node labels | Distinct way labels |
| --- | ---: | ---: |
| Curated language response held | 1 | 1 |
| Both placed, before and after pan | 2 | 1 |
| Curated English label remains in source; ordinary symbol prevents placement | 1 provider | 1 |
| Negative control: suppress provider merely because typed ID exists in curated source | 0 | 1 |
| Restore provider filter, still under collision | 1 provider | 1 |
| Remove collision | 2 | 1 |
| Zoom across style handoff | 1 | 1 |

Station circle queries remained identical through the collision and negative-control phases. This is a placement-query check, not a screenshot or live-provider audit. No fixed filter, patch or production mutation is proposed by this artifact.

The current style processes curated overview labels before low-provider names (later style order; MapLibre walks top to bottom). An identity reservation should be made only for a curated representation with text actually admissible in its visible world. It must be visible to the lower-priority duplicate before that duplicate contributes collision boxes, and must not reserve an identity for absent, language-ineligible, occluded, offscreen, or rejected text. Keeping the existing higher-priority geometry and lower-priority fallback is preferable to introducing post-paint filtering and blank labels. Traditional-script runs and their shared station anchor need separate positive evidence. This fixture uses split positions to keep the diagnostic obstruction local to the curated candidate; it does not prove real-world displacement, either script's layout, or antimeridian placement.

From the exact built repo root, with pinned Chromium installed and project dependencies available:

```sh
CHROME=/path/to/chrome-headless-shell FIXTURE_LAYOUT=split node /path/to/replay.mjs
```

The replay asserts the old/current observation; a future implementation must replace duplicate assertions with expected single selected labels while retaining the collision-fallback and distinct-station assertions.
