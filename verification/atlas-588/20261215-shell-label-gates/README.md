# Atlas #588 / #642: translated overview names and installed-shell replay
15 December 2026, 22:40 UTC slot. Fixture-only, exact main
`6401011861d4852f0ea0463e6d18d13f74165d84` and draft
`27d1b937fbc505dc0466940083f2bd56035b90a3` (tree
`a84e97dafc43acb99b320556265ab37aa1a1cb0f`).
The remote style-tree manifest was compared to file bytes using Git blob hashing:
127/127 tracked files at base; 126/127 at draft in the previous scratch directory.
That directory had an uncommitted cache generation change. For exact tests the
script served the independently fetched worker whose Git blob `02ef08c...`
matches **both** heads. Neither head deploys or requires worker 135; the HTML
entry names a new version and the exact shell 134 saves it as a separate
snapshot. The separately labelled Chromium rotate run is a diagnostic using
the uncommitted 135 worker; do not use it as the exact-head receipt.
Generated vendor assets were from the local build and pinned renderer.
Data/provider replies are synthetic, and an unavailable loopback HTTP proxy
prevents any live provider request. Generate an ephemeral localhost TLS cert
to reproduce the worker test; the keys are intentionally excluded.
Adapt absolute paths in the scripts to the two checked out working trees,
their installed dependencies and your local browser executables. Use the
candidate checkout as cwd. The earlier Chromium smoke receipt was generated
with verify-shell-observed.mjs; verify-shell.mjs adds WebKit blob fixture
isolation and waits for the map on all six steps.
- Low zoom: synthetic provider-form PBF at z8 names a typed node; a way with the
  same numeric ID and coordinate must not win. Six visible cases passed in
  Chromium at both heads and in WPE WebKit at the candidate. Cases include
  English/French/local, fractional zoom across z6, and a rapid distant return.
  This verifies settled labels and coordinates, not intermediate animation,
  physical-device performance, or provider availability.
- Actual installed-shell lifecycle over isolated HTTPS: inject 503 for the new
  required station-fallback module; the old complete page is retained.
  Restore the asset, allow complete app update, verify the old and new module
  hashes, navigate offline, restore old server files, and verify offline
  rollback and both past/current hashes. Chromium exact has all six stages
  with map-ready and no page errors. First WebKit exact replay validated the
  cache/bytes but had fixture worker-blob/PMTiles noise; a separate checked
  replay passed all six stages with the map ready and no page errors.
- Exact-hosted run 49656093147 completed successfully; worldwide reference
  retry/renderer acceptance is tracked in the existing PR discussion.
  No merge, production deployment, or frame-speed claim.
