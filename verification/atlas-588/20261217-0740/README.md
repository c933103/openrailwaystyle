# Shinjuku Canvas stage attribution (#588), Dec 17 07:40 UTC slot

Exact production-source baseline `0689d079c27b7d13c1b61e8f09c55327e0f439f9` and scratch label candidate from the [06:40 archive](../20261217-0640/README.md); Chromium Headless Shell 156.0.8078.79. Exact replayed ODbL Tokyo data © OpenStreetMap contributors; no public ORM or other network traffic. Shinjuku corridor, desktop DPR 1 and phone-shaped DPR 2 with CDP 4× throttling. Both browser orders; 40 small pan draws per pose after settling, at z13.1 and z12.95. The two orders retain matching output for 28 settled pairs plus 24 sampled mid-motion pairs; all 320 matched motion-counter pairs agree. Repeated poses, not independent hardware samples.

| Phone-shaped, median ms | Baseline callback | Candidate callback | Baseline line-layer work | Candidate line-layer work | Candidate label build + group order | Candidate text draw |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| z12.95 baseline first | 117.75 | 115.80 | 105.10 | 104.15 | 1.80 | 3.30 |
| z12.95 candidate first | 121.15 | 103.40 | 108.80 | 93.15 | 1.70 | 3.35 |
| z13.1 baseline first | 68.90 | 64.00 | 59.10 | 56.30 | 1.45 | 3.10 |
| z13.1 candidate first | 59.60 | 67.10 | 51.80 | 58.20 | 1.80 | 3.05 |

At z12.95, line layers account for about 90% of candidate callback wall time in both orders. That bucket includes feature lookup/ordering, style evaluation, clipping/path preparation and Canvas draw submission; it is **not** portable JS time, Canvas raster time, or panel presentation. At z13.1 in the slower candidate order, deleting the entire measured candidate build+group-order cost per sample leaves a 65.60 ms median vs baseline 59.60 ms. That is an optimistic limit for a label-build-only port, not a simulation of a new implementation. The previous z12.95 slowdown did not recur in this instrumented run; do not assume this instruments the exact same timing or clears the scratch change. The desktop control likewise disagrees across orders at z12.95. Next isolate reusable line/style/path preparation from Canvas submission using the exact same outputs. No release, renderer change, or Wasm integration.

## Replay
Extract the preceding evidence archive, prepare the exact baseline checkout and pinned Tokyo archives as instructed there, and run the prior replay script. It regenerates `views.json.gz` (this run SHA-256 `4364792a04cb04415a103a4103414f47283a220182a78d7ffd3558787aa57c3f`) and the prepared instrumented sources. In that directory apply `stages.diff`, copy `analyze.py`, then:
```sh
node_modules/.bin/esbuild check.mjs --bundle --format=iife --outfile=check.js
REPLAY=1 THROTTLE=1 node run.cjs /path/to/headless-chromium > forward.json
REPLAY=1 THROTTLE=1 REVERSE=1 node run.cjs /path/to/headless-chromium > reverse.json
python3 analyze.py
```
The archived `forward.json.gz` and `reverse.json.gz` are the full two measured runs. Each callback stage timed once per layer or stage, not once per feature. `cold` in the motion data is the settled first pose, **not** download/startup time.
