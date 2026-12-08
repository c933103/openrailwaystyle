# Detail station anchors must survive tiling and simplification

Pinned production inputs: Atlas main 13fb486f4334f29c233d3815a76bb75712c59ff1. Evidence only; no implementation, provider requests, publication, or visual acceptance. The compact ODbL fixture contains only named geometric objects, not mapper-account metadata. See [the original served-track evidence](https://github.com/c933103/openrailwaystyle/issues/591#issuecomment-7450796522) and the current December 8 source receipt.

From the repository root, after installing the pinned dependencies, run:

```sh
node verification/atlas-591/served-track-precision-20261208/replay.mjs verification/atlas-591/served-track-precision-20261208/tavan-public-receipt.json
```

The halt is 2.068 m from its explicitly associated stop on the siding. The associated stop remains roughly 5.49 m from the parallel main line. The actual Atlas worldwide builder emits both input coordinates at the identical MVT extent-4096 coordinate (4011, 2224) at its native maximum z7. Its overlay ends at z12. The real style's detailed dots are a different source starting at z12 (with native provider source maxzoom z16). Publishing a replacement point in the worldwide overlay alone cannot repair the detail marker.

Paired local detail tiles show two distinct risks. In the unsimplified z16 case the old halt is 2.099 m off the decoded rail, versus zero when stop and rail share their encoded vertex, without changing the station's typed identity. With extent 4096, local tolerance 3 and canonical z12, an ordinary simplifier discards the intermediate stop vertex. A point alone at the verified position is now 2.894 m from the remaining rail segment, even though it was on the original line. Protecting the named vertex before simplification and rejoining only contiguous pieces after quantization restores zero separation in all six tested zoom/tolerance combinations. The resulting decoded rail stays a single line here, and the adjacent main-line geometry is not rewritten. This is not evidence that OpenRailwayMap uses this particular simplifier, tile geometry, or tolerance.

Implementation gate: treat both as a matched view of the same typed, versioned track proof. Either retain the proven vertex through the served rail pipeline or withhold the visual relocation if the actually painted rail cannot be matched; do not choose the nearest line. Keep the original source point for inspection/search. A fallback must survive missing, stale, conflicting or multiple boarding positions, and never claim a shared visible anchor against an unrelated track version. Before any rollout, verify renderer style and tile-edge continuity, label placement and marker pixel positions in both engines, and the density/ambiguity requirements in #591.

## Packaged browser replay (same local geometry)

Run `node verification/atlas-591/served-track-precision-20261208/paint-browser.mjs` after building the packaged application and installing Playwright Chromium. Use `--canvas` to force Canvas; add `--firefox` to use Playwright Firefox. The evidence-only workflow pairs Chromium WebGL and Firefox Canvas. All tile providers are isolated; the local server only provides the compact fixture and app assets.

Local Chromium 140.0.7339.0 successfully exercised both packaged renderer paths: original z16 platform marker was 6.38/6.47 CSS px from the painted serving-track center (Canvas/WebGL). The same typed marker using the verified stop was within 0.29/0.17 px including movement. With z12 fixtures held to zoom 17.3, shifting only the marker onto a stop vertex discarded by the rail simplifier left an 8.94/8.67 px gap. Preserving the serving vertex through simplification and merging contiguous pieces reduced that gap to at most 0.14 px in both engines (initial and pan). Pan moved the marker 64–82 CSS px in the tested protected cases. Neither mode painted the marker on the neighboring main line. Color is a measurement aid. The fixtures test geometry only, not actual provider output, production, text positioning, identity through inspector, or density.
