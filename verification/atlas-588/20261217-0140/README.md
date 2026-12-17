# Atlas #588: Canvas label preparation, four-way drawing ablation

The previous benchmark timed label preparation in isolation. This replay isolates evaluating only the expressions a drawable name needs (gate), using a direct assignment loop with unchanged evaluations (loop), and both changes. The Canvas painter draws matched rail lines, station markers and labels. Two fresh Chromium Headless Shell 156.0.8078.79 browser orders, 900×640 DPR 1 and 390×660 DPR 2, 500 or 5,000 synthetic stations, and 0% or 85% blank names; 20 measured frames per arm/stratum/run, 960 combined. No external fixture requests.

| Data | Stock median draw call | Gate only | Loop only | Both |
|---|---:|---:|---:|---:|
| 5,000 records, all named | 34.85–37.90 ms | 34.45–37.80 ms | 29.70–32.15 ms | 29.65–31.40 ms |
| 5,000 records, 85% blank | 20.40–20.60 ms | 14.40–15.35 ms | 16.25–18.10 ms | 14.40–15.30 ms |
| 500 records, all named | 4.30–5.35 ms | 4.15–5.10 ms | 3.75–4.60 ms | 3.65–4.35 ms |

Ranges are extrema across two viewports and two orders, not confidence intervals. The direct loop explains most of the all-named gain; early rejection explains most of the blank-heavy gain. The combined draw-call p95 improves in all dense cases, but animation-frame intervals do not consistently improve. Neither synchronous Canvas call time nor adjacent rAF timestamps measure composited presentation latency or FPS.

Every timed layer count matched. 144/144 draw-callback plus metadata comparisons and 144/144 raw pixel comparisons matched. Separate mounted-Canvas fixture: 16/16 stock-vs-both outcomes match for pan away/return, fractional zoom over a label threshold, selected text property switch, hide/restore and station-label inspection. This is a real Canvas mount with synthetic local GeoJSON, not the deployed app shell, network loading, or a physical phone. Firefox did not complete the local automation run; no result is counted. No WebGL claim, no production change or issue closure.

## Replay

Use the 0689d079c27b7d13c1b61e8f09c55327e0f439f9 source tree, Node dependencies from its lockfile (MapLibre style specification 23.1.0 used) and Chromium Headless Shell 156.0.8078.79. The original deployed app blob retrieved at 01:43 UTC matches 0689d079; current repository head 64010118 has the same Canvas label and frame module blobs but different map-model and app blobs. The archive pins imported files, mount/painter/labels and app in source-files.txt; rebuild.sh checks these before rebuilding offline.

Extract with: base64 -d replay.tar.gz.b64 | tar -xz
Run: bash rebuild.sh <pinned-checkout>
Run: node frame-run.cjs <chromium-headless-shell> forward > forward.json
Run: node frame-run.cjs <chromium-headless-shell> reverse > reverse.json
Run: node mount-run.cjs <chromium-headless-shell> > mounted.json
Run: python analyze.py

Compare measured distributions, not exact milliseconds. Raw outputs and three scratch diffs are included, not a proposed production merge. Next: verify the real style's badge/legacy-token/vertical-name behavior on Firefox and measure a compositor-level witness at realistic station density before selection.
