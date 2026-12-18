# Railway Atlas WebGL IVS deployment verification, 18 December 2026

[Production](https://10671435.xyz/) · [Pages run](https://github.com/c933103/openrailwaystyle/actions/runs/50202492526) · [Application source](https://github.com/c933103/openrailwaystyle/tree/142f77d0e18e97f7fc50bf2c53802193abe5107c/scripts/atlas-637-ivs) · [Prepublication checks](../20261218-atlas13-release)

## Public downloads

Checked after the Pages publication step on 18 December at 02:32 UTC.
The public page selected generation `20261218-han-ivs` and Atlas.13.
[published.json](published.json) lists the public URLs, byte lengths and
SHA-256 digests. The app, map controls, service worker, pinned renderer and all
21 OTFs matched the reviewed files. The label bundle carried the merge SHA
and source URL. Removing only those two build metadata values produced the
local label bundle byte for byte. The page hash is an observation because
Pages pins release download links during publication.

## Replay using published bytes

Ran the [release replay](https://github.com/c933103/openrailwaystyle/blob/142f77d0e18e97f7fc50bf2c53802193abe5107c/scripts/atlas-637-ivs/verify.mjs)
in a separate built fixture directory. Replaced generated/candidate.js,
styles/vendor/tile-labels.js and styles/fonts/ivs-v1/*.otf with the public
downloads. Used `node verify.mjs --release` with Node 24.24.0, Chromium
158.0.8127.0 and SwiftShader. Map inputs, scalar references and fault
injection stayed on loopback. No automated map provider downloads.

* All 48 maps passed. Ten were scalar references and four used synthetic
  one-pair or explicit-default fonts. Of the other 34, eight bare or unsupported
  maps requested no optional face. The remaining 26 used the two files covering
  the tested pairs, 6cbc.otf and 9f8f.otf.
* All 20 gated maps showed the ordinary name and rail on the shared tile
  before release. Actual holds ranged from 669 to 1,003 ms. HTTP 503 and
  substituted font bytes retained nominal output.
* The two positive sequences matched the independent glyph and framebuffer
  controls. Assertions cover source and rendered identity, wrapping,
  collision, cache order, style replacement and panning.

See [summary](release-summary.json) and [per-map records](release-runs.jsonl).
This verifies the published files and controlled WebGL behavior. It does
not measure live tile latency or certify every supported outline. Required
glyph delivery remains a separate concern under #588.
