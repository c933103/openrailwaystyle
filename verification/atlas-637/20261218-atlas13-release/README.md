# Atlas.13 packaged WebGL replay for #637

[Application PR](https://github.com/c933103/openrailwaystyle/pull/645) ·
[Source and commands](https://github.com/c933103/openrailwaystyle/tree/cf4dd4d41a79c658d951005f31c22e2bae7667e0/scripts/atlas-637-ivs)

Chromium 158.0.8127.0 with SwiftShader, Node 24.24.0 and FontTools 4.61.1.
Synthetic vector and GeoJSON sources on loopback. The release replay was run
on dae83ad155ab360220326e4e6ef42938e75d3e33 with the corrected terminal
condition. After restoring literal esbuild entry discovery and extending CI
input tracking on cf4dd4d41a79c658d951005f31c22e2bae7667e0, a fresh build
produced byte-identical distribution JS and label JS without CI metadata.

| Local build output | SHA-256 |
| --- | --- |
| maplibre-gl-5.24.0-atlas.13.js | eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8 |
| tile-labels.js | 5bcd85992d6f1225e204faa98bf29fd4036d2496b2115614cc73a93f4e77afe9 |

Run `node verify.mjs --release` after setup. All 48 maps passed. Ten are
scalar controls. Four use synthetic single-file and explicit-default faces.
The other 34 exercise the release installer. Both pairs hit separate files.
Before unlocking the server, all 20 held maps had painted the ordinary
label and rail on the same tile. Gates ranged from 693 to 3421 ms. In the
four held two-file successes there was one targeted reparse per map.
Failure and digest mismatch kept nominal pixels. No external requests.

The replay checks pixel hashes and glyph distance fields against scalar
controls, source and rendered feature identity, three-line wrapping, collision
winner, both cache orders, split formatting, replacement and pan return.
The run log includes the observations for each map. The stacks check uses
the original full test faces. Regression logs cover #641 ownership, Mongolian
lines and the existing #588 diagnostic. A required delayed glyph still holds
its shared tile. Optional IVS delivery takes a separate path. The asset check
uses the real built files and synthetic providers, including verified and
tampered Atlas.12 cache inputs. These are local results, separate from
GitHub CI and live publication checks.
