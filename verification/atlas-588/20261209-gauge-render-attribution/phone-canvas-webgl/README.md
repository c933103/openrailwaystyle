# Phone-sized rail rendering and request comparison (2026-12-09)

Baseline: c933103/openrailwaystyle@cd273146e4b01e3e5aeff0b1cc292e854a4b75ce. Candidate only streams projected points into the existing Canvas path for lines with zero offset and gap. The order and number of draw calls, style behavior and alternative geometry paths are unchanged. The production source and application cache generation were not changed.

## Firefox rendering

Eight alternating baseline/candidate trials used a 428 × 812 desktop Firefox browser viewport at zoom 16, and a proportionally scaled viewport at zoom 16.2. The actual site handled same-page camera hashes over loopback replayed fixtures. This was not physical hardware or a touch-gesture test. Four separately instrumented runs count 17,704 temporary projected-point arrays in the final baseline paint at each zoom, and zero in the candidate; the same 17,704 points were streamed. Final rail pixel regions matched exactly by zoom, with 152 layer/tile passes and 2,863 final line-layer evaluations/render calls. The final synchronous draw measurements were 38 and 43 ms versus 34 and 37 ms at zoom 16, and 45 and 46 ms versus 37 and 37 ms at zoom 16.2. Frame pacing varied, including a slower candidate p95 at zoom 16. The exact baseline fails the new no-allocation assertion; the candidate passes and produces the same ordered drawing trace across 150 combinations.

## Chromium request behavior

Same baseline build, 428 × 812 viewport and camera, software WebGL (SwiftShader). Canvas and WebGL each started six requests and received 84,368 fixture payload bytes cold. Both closed the held obsolete west rail socket and showed the unseen east rail witness. Across the away and rapid return segments, Canvas started six additional requests: two 50-byte west rail responses and four 24-byte signal responses. The resulting payload difference was 196 bytes for this fixture; it is not a bandwidth estimate for live tiles. No external tile provider was benchmarked. Test assets were synthetic. The exact-app/frame/vector files record the compared baseline, not an independent deployment.

The evidence does not establish physical-phone pacing or a general production win. Keep issue #588 open. Before proposing a production change, measure continuous input and actual devices, and account for the Canvas bundle and service-worker version together.
