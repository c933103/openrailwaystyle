# #626: Firefox gesture compatibility on Atlas atlas.13

This is an evidence-only fixture, not a product patch. Tested Atlas main `b5bffa0641e9c4d8c88411d075d1a19eb37d973b`, vendor asset `styles/vendor/maplibre-gl-5.24.0-atlas.13.js` (SHA-256 `eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8`). The fixture builds three assets in memory: unmodified stock; one-finger latch only; latch with initial suppressed motion carried only on an exclusively single-contact gesture. It checks each targeted substitution is unique.

## Reproduce

Node, Playwright 1.64.1, Firefox 144.0.2, headed X11 with an 1100×680 display and working WebGL2 (software rendering was used). Use the pinned asset and set `FIREFOX_EXECUTABLE`. Touch-enabled context generates **untrusted DOM touch events**; native touch slop is not in this fixture. Local HTTP only. No map service is queried.

```sh
sha256sum styles/vendor/maplibre-gl-5.24.0-atlas.13.js
FIREFOX_EXECUTABLE=/path/to/firefox node extended-firefox.cjs /absolute/path/to/atlas.13.js /absolute/path/to/node_modules/playwright > firefox.json
node handler-handoff.cjs /absolute/path/to/atlas.13.js ./extended-firefox.cjs > handler.json
```

The Firefox fixture compares projected coordinates, zoom/bearing/pitch and visible synthetic rail features at matching checkpoints. It covers a pure pinch, pure twist, live 1→2→1 pinch handoff, cancellation before a subsequent subthreshold tap, and single-touch suppression in cooperative mode. The separate exact-handler fixture covers a prefix **before** the second contact joins, and uses an exclusive-single-contact trace as a negative control. A deliberately incorrect arm that carries mixed-contact motion returns 6 px instead of the correct 1 px on the first accepted one-contact move after the pair. Earlier [hosted Chromium](https://github.com/c933103/openrailwaystyle/issues/626#issuecomment-7881569697) used trusted injected input through the full site to distinguish the lost prefix from the lost reversal.

This result does not cover real tile demand, physical-device delivery, all projections, or an integrated product build. It does not close #626 or approve the older conflicting #627 head.
