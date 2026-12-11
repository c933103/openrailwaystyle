# Atlas #591: WebGL duplicates a typed station even at the same point

2026-12-11 hourly evidence, production application source `3a73dd1deac5516beed11f6abc8421d0607b091e`, deployed renderer build `20261210-worker-hidden-1`. Full loopback app, Chromium 156.0.8078.4 software WebGL, no external provider requests. App Git blob `5ab1e959442042f5a548d4efe4a7cb3ab09bc10f`, base style blob `7db066bdf0fe958dd7d67629d93445ebedc88cfe`, MapLibre bundle SHA-256 `bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86`. Published style and app are unchanged; the fixture substitutes one real curated record in the style's GeoJSON, encodes synthetic provider features as MVT and holds the independent z8 tile that supplies the curated name.

## Expected versus observed

One visible station should have exactly one label for a current-language typed OSM identity, irrespective of which source supplied it; a different typed identity must survive, including one with the same name and numeric suffix. The two arm inputs use the same curated coordinate and the same low-zoom provider coordinate before MVT quantization, or an intentionally separated provider coordinate (+0.6° longitude, not a claim about the actual source). The labels in the experiment are ASCII; not evidence about Mongolian script.

| Phase | Queried placed representations of the matched node | Control |
|---|---:|---|
| z6.7, z8 naming response pending | 1 | The provider can label it before curated data is ready |
| naming response arrives; z6.7 | 2 | Curated and provider both placed; same active language and text |
| pan and fractional zoom, z6.85 | 2 | The duplicate persists |
| hide only the curated label layer | 1 | Provider still labels node; rendered station-dot queries unchanged |
| restore curated label | 2 | Duplicate returns |
| zoom over handoff to z7.1 | 1 | Medium provider delegates the name; distinct same-name way remains |

Both arms report results from the app-exported map via MapLibre's `queryRenderedFeatures` (placed symbolic features, not source features or a screenshot-based glyph audit). The apparent point proximity does not enforce identity: the renderer runs placement on two ordinary named symbol layers, which can each place the station. Hiding one layer at runtime is a control, **not a fix**. A permanent provider ID filter would erase the only label while the curated source is pending or hidden. The dispatch boundary must honor typed identity after source/language eligibility and the placement decision, not raw name, fixed coordinates, city, or zoom. Keep all script runs of the chosen representation and the independent station point. Do not use this result to infer the native Safari stall or the optimal WebGL placement implementation.

## Reproduce

From a built checkout at the source above (dependencies, vendored renderer, and repository glyph fixtures installed), copy this directory's `replay.mjs` to any local path. In the repository root run

```sh
CHROME=/absolute/path/to/chromium FIXTURE_LAYOUT=split node /path/to/replay.mjs
CHROME=/absolute/path/to/chromium FIXTURE_LAYOUT=overlap node /path/to/replay.mjs
```

The assertions document the currently observed duplicate; the eventual corrected implementation should independently require one selected representation on the affected frames. This does not replay live provider data, a certified healthy worldwide point layer, native Safari, the Canvas seam candidate, or either script's anchor. No source/deployment changes; #591 stays open.
