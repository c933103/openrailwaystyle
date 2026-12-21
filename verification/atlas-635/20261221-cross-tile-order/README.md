# Canvas station continuity across a tile boundary

Tested the mounted four-file port of PR #635 (source 2ce86c4da568b7826a66336d07b0902bd07bea60) on main 6de91b71beba7cce5240ed04e25cb4f5f73d5bc7. The exact built Canvas bundle SHA-256 is 181954dcd19eaacb8a6f969166001dc3731fb6cb6401735a0d939cb95bf86334. Build/port recipe: [prior equal-output replay](https://github.com/c933103/openrailwaystyle/tree/0feaf9086df89faa89f03dddee261577ab341a3e/verification/atlas-635). Place seam.mjs in the mounted project's scripts directory and run with ATLAS_FIXTURE_ENGINE=firefox and FIREFOX_EXECUTABLE set to the test Firefox binary (144.0.2 used); use an X display if the environment requires one. Map providers were fulfilled by fixtures.

A fixed camera at z10.3 switches on higher tile detail. The old station and its replacement are the same OSM node, 542. Separate gates release z11/1095/640 and z11/1096/640 one at a time. At each stage the harness checks Canvas label operations, station count, marker pixels, and an unrelated peer that stays painted. The disappearance of the old rim is verified at the old coordinates.

| Scenario | Both pending | First tile after paint | Settled |
| --- | --- | --- | --- |
| Move, origin tile first | Alpha + Peer | Peer only | Beta + Peer |
| Move, destination tile first | Alpha + Peer | Beta + Peer | Beta + Peer |
| Delete, origin tile first | Alpha + Peer | Peer only | Peer only |

The origin-first move and deletion yielded identical first response bytes (SHA-256 c4bee05a9bbdf21b8474ab76bba83e4ada35e111850c7d69ba34895c214be3c5). Immediate removal on an empty origin cannot also be seamless relocation under that observation model. A production change would need authoritative coverage/localization evidence or an explicit, bounded retention policy that acknowledges the deletion trade-off. This is a mounted Firefox Canvas ordering regression/control, not a fix or an installed/mobile touch/Chromium/production result. No production code was changed, merged, or deployed.
