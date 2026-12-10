# Atlas #629 deployed entry verification, Dec 10 22:02 UTC

Merged source 3a73dd1deac5516beed11f6abc8421d0607b091e, tree 15ae8798a6ca71259816d860f8fa15871bcf33d9. The public URL https://10671435.xyz/ serves 20261210-worker-hidden-1. app.mjs and sw.js are byte-identical to exact merged source; MapLibre JS and CSS match pinned hashes. The only source-to-live HTML differences were the expected station search metadata plus two immutable ODbL release link substitutions. The live station-search manifest matched its served HTML generation.

SHA-256 and verified first-party paths:

```
7bb6c007b15cfd18c2668f4c6ddefa8342c8072e8a58aa1e8045121ceed874dd  index.html
c99781ea4abd66efb444722dfb321de00c79403f8027291f227135b3128fa0aa  app.mjs
daf6b42ff5bbb2ea034897adcf047283a688e240a5d621235f1858775349863e  sw.js
bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86  vendor/maplibre-gl-5.24.0-atlas.10.js
ab1e70d59ec40465bae7e7030da2f3ccf28133fd502e62bd598eefbadfd7a732  vendor/maplibre-gl-5.24.0.css
```

Independently loaded the public page in fresh Chromium 156.0.8078.4; first-party assets served from the live site, external providers isolated in fixture. Loaded exact MapLibre .10 binary (HTTP 200) and actually panned, zoomed, and returned to original position.

```json
{"build":"20261210-worker-hidden-1","vendor":[200],"providers":"external fixtures","motion":{"start":[2.35,48.86],"pan":[2.844384765625364,49.04037187449441],"zoom":6,"zoomed":7,"end":[2.35,48.86],"endZoom":6}}
```

[Pages workflow](https://github.com/c933103/openrailwaystyle/actions/runs/48647922423/job/149544137933) passed all six predeployment browser groups, deployed, matched reference, rail vector bytes, both polar caps and crossings, and passed deployed Firefox with WebGL disabled. Additional hosted postdeployment checks were still running at 22:01; this receipt does not declare their results or close #588 / native Safari.
