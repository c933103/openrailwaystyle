# GeoJSON readback: overlap transfer and ordinary style control

Draft source: openrailwaystyle 411fa8191b3a87438e5a57461b3a7e8cfa0b1978, packaged atlas.12 SHA-256 2c31b14c4accedfdc629ca6b0dd3cf0139cf8c6167cd6fec79beef27369a781c. The prior exact ownership-only and deployed atlas.11 controls are independently restored and hash checked by tests/fixtures/maplibre-historical.mjs. The live HTML at the time of the check still declared atlas.11. All measurement traffic is loopback, with zero outbound requests.

## Result

| Input / schedule for one observed tile | Initial raw bytes | Replacement raw bytes before acceptance | Raw bytes after acceptance |
| --- | ---: | ---: | ---: |
| 1 point, 1 forced replacement | 64 | 64 | 0 over 4 relayouts |
| 96 points, 3 forced overlapping replacements | 2,922 | 8,766 (3 × 2,922) | 0 over 4 relayouts |
| 768 points, 5 forced overlapping replacements | 25,046 | 125,230 (5 × 25,046) | 0 over 4 relayouts |
| 96 / 768 points, ordinary serial public layout changes | 2,922 / 25,046 | not applicable | 0 over 9 relayouts |

Exact atlas.11 and the ownership-only control both sent zero raw bytes in the first three held-race reloads; the winning tile reported loaded but both rendered-feature and source-feature queries yielded no IDs while its raw readback could not be installed. This is not a visual-pixel comparison. The exact draft retained all 96/768 expected query results across the matching race and old completions. The same per-tile byte counts occur in Chromium 156.0.8078.4 and WPE WebKit 27.2. The held schedule is reproducible with public setLayoutProperty on circle-sort-key, not just direct TileManager.reload calls. The ungated arm processes each normal change to completion; it does not measure the frequency of overlap in real use. Three replacement generations, empty state, recreation, fractional zoom and pan return remain in the replay.

These are worker-to-renderer raw feature byte counts for one tile, not HTTP transfer, CPU time, FPS, heap growth, or a quantitative live-site performance claim. We deliberately lose all but the final reply in the stress arm. A raw payload sent while installation is unknown is necessary under this reply contract; zero transfers from the older arms is not equal feature behavior. Do not keep a duplicate buffer indefinitely or weaken tile ownership to suppress the byte count. No change to the production renderer, to the pending PR head, or to station placement. Next performance acceptance needs naturally overlapping mounted workflows with realistic data and serialized byte/encode timing separated from total callback time, if observed. #588 and #640 remain open.

## Replay

From the exact draft checkout with its dependencies installed and `node scripts/build-browser.mjs` run, invoke this bundle's scripts by absolute path (or set ATLAS_CHECKOUT to that checkout). For a nondefault Chromium executable set ATLAS_CHROMIUM; for installed WebKit set ATLAS_BROWSER_ENGINE=webkit and PLAYWRIGHT_BROWSERS_PATH. Use ATLAS_BROWSER_EVIDENCE to save a full JSON witness. Browser enables software WebGL; no Firefox or physical device claim.

```sh
node /path/to/ack-amplification.mjs current 1 1
node /path/to/ack-amplification.mjs current 3 96
node /path/to/ack-amplification.mjs current 5 768
node /path/to/ack-amplification.mjs ownership-only 3 96
node /path/to/ack-amplification.mjs atlas11 3 96
node /path/to/natural-layout.mjs current 3 96
node /path/to/natural-layout.mjs current 5 768
node /path/to/ungated-layout.mjs current 5 96
node /path/to/ungated-layout.mjs current 5 768
```
