# Generation 166 actual WebKit worker response byte identity
Exact diagnostic commit cd8ea6c698b659cf452ee34a1380d46a1117ad74, native
run https://github.com/c933103/openrailwaystyle/actions/runs/52250276888.
All four original GitHub ZIPs verified against GitHub SHA256 and CRC.
The original binary is archived with all raw per-case receipts; compact
hosted-wire-contrast.json captures the independent byte identity.

- Both WebKit routing modes (catch-all and external-only) reproduce:
  81 + 82 + 81 + 81 = 325 raw worker bitmap inputs fail across four
  full-app cases. All response-origin headers/servers report 2,129 bytes,
  same PNG hash 36c5df5c75f6eac6b2ea43a3640dfc5d7dc93fdc40b2a8c0f04cab5a9899f871.
  Worker Blob.size also 2129, but actual Blob.arrayBuffer, FileReader and
  new Response(blob).arrayBuffer all read 93 bytes. Independent Node
  digest of transferred bytes is fac410aed552b539975cd9a7feb13860f5f6d4e65ccbf3ed9dcb9484950ab0b1.
  The bytes exactly equal the unrelated synthetic TileJSON response in
  scripts/checks/browser-renderer-fixture.mjs. No PNG signature, no PNG
  bytes hidden behind a malformed header. This is not a hash-calculation error.
- Same actual worker's independent Response.arrayBuffer returns the correct
  PNG, while both separate Response.blob read controls return the same
  wrong TileJSON. Main thread all three methods return correct PNG.
- Chromium and Firefox external-only routing: all 196 raw bitmap inputs
  match origin, zero raw failures; 160 derived repaired PNG inputs kept
  separately. Actual rail remained 1,080 pixels; settled relief 4,911
  Chromium / 5,182 Firefox / 3,224 WebKit with fallback.
- All native jobs succeeded under original numeric acceptance allowing
  optional repair fallback; those green checks do NOT prove native repair
  ran on WebKit. This is a synthetic-harness result; no inference that
  public provider or production transport corrupts PNGs.

Artifact IDs and SHA256:
18031981677 a5f6006f0978d739a3c0963169e2dde6024bb096926b85f9ac12ad98d1017849
18031561845 ba3093a0f95c2bd5466e6ca599193fd46e1c78d9df9a93da3ee4ebea6c75456c
18031483287 313b0b401af1965a3168b3e2b77fbce7a4782afec0cb4abafc8772766a1b469e
18030809865 16d78b08bffa7a3177cb10f0851b08f4e1b5a2e7e566882c87793b1f7815990a

Next isolate causality of the synthetic external response by (a) fail-closed
external abort + CSP, no synthetic JSON fulfillment; (b) tag ONLY unrelated
synthetic external TileJSON response, observe whether corrupted worker input
contains new marker. Do not change production decoder or lower acceptance.
