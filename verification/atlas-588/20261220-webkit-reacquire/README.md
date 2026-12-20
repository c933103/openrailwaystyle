# Atlas #626 and #588: independent WebKit touch and tile-demand replay
Dec 20 2026 UTC. This is off-main evidence, not a release, device acceptance, or a change to either renderer.

Exact renderer bundles:
- Previous atlas.13: SHA-256 eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8. Published first-party bundle from main b5bffa0641e9c4d8c88411d075d1a19eb37d973b.
- Candidate atlas.14: SHA-256 3b84f89a64435154945a11d90ec4b227fd86f4aeec6be5fa49749e41b32ec186. Deterministically generated from PR #659 exact head 8ab0d5169063f7e53a7a0c99966fd2a536a3b48c. Neither compiled bundle is re-uploaded here.

Node 24, Playwright 1.64.1, Linux headless WPE WebKit 27.2 with software WebGL. Assets, generated MVT and HTML are loopback-only. The touch traces are DOM events with touch properties; Linux WPE rejects the Touch constructor. Real WebKit runs the MapLibre handler, compositor and networking, but these are not trusted OS input or an iPhone test. Do not use results as live-service or hardware timing.

Reproduction:
```sh
node touch-invariants.cjs atlas.13.js atlas.14.js 3b84f89a64435154945a11d90ec4b227fd86f4aeec6be5fa49749e41b32ec186
export WEBKIT=/path/to/WebKit/pw_run.sh LIBGL_ALWAYS_SOFTWARE=1
node webkit-touch.cjs atlas.13.js /path/to/playwright atlas.14.js
for z in 16 16.35; do
  node webkit-tile-demand.cjs atlas.13.js /path/to/playwright "$z" atlas.14.js
  node webkit-reacquire.cjs atlas.13.js /path/to/playwright "$z" atlas.14.js
done
```

- State-machine matrix: 1,024 single-contact paths, 10,240 checkpoints; old missed 7,168, candidate missed none. All 1,024 sub-threshold traces stayed still; all 2,048 mixed-contact old/new matches, 2,048 cooperative matches, and 2,048 reset matches passed.
- Camera and real WebGL red test-rail pixels: at z16.35, flat, pitched/bearing and close globe return to their exact starting pixel and restored colour samples. At wide globe z2.1 candidate and no-prefix control both have the same 1.134 CSS px projection residual and restore original zoom and rail pixel count; do not claim zero residual or use the small probe to infer full label fidelity.
- 24 vector cases: at widths 390 and 810, z16 and z16.35, and three relative edge gaps, use a genuine pending MVT HTTP response. With the correction, the map returns to the starting viewport and closes the response only once its tile leaves the viewport. The original shows a -23/+23 CSS px offset and retains that tile because it is still in the actual view. Still-visible reads stay coalesced; healthy rail remains queryable.
- Four outward/reverse/outward cases: the newly needed previously-cancelled tile issues exactly one additional request, completes and renders its newly visible rail ID, without re-reading the overlap. This does not measure broad startup, physical Safari touch, full Canvas/WebGL parity, or the unrelated hosted WebKit mainline stall.
