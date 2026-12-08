# Detail station anchors must survive tiling and simplification

Pinned production inputs: Atlas main 13fb486f4334f29c233d3815a76bb75712c59ff1. Evidence only; no implementation, provider requests, publication, or visual acceptance. The compact ODbL fixture contains only named geometric objects, not mapper-account metadata. See [the original served-track evidence](https://github.com/c933103/openrailwaystyle/issues/591#issuecomment-7450796522) and the current December 8 source receipt.

From the repository root, after installing the pinned dependencies, run:

```sh
node verification/atlas-591/served-track-precision-20261208/replay.mjs verification/atlas-591/served-track-precision-20261208/tavan-public-receipt.json
```

The halt is 2.068 m from its explicitly associated stop on the siding. The associated stop remains roughly 5.49 m from the parallel main line. The actual Atlas worldwide builder emits both input coordinates at the identical MVT extent-4096 coordinate (4011, 2224) at its native maximum z7. Its overlay ends at z12. The real style's detailed dots are a different source starting at z12 (with native provider source maxzoom z16). Publishing a replacement point in the worldwide overlay alone cannot repair the detail marker.

Paired local detail tiles show two distinct risks. In the unsimplified z16 case the old halt is 2.099 m off the decoded rail, versus zero when stop and rail share their encoded vertex, without changing the station's typed identity. With extent 4096, local tolerance 3 and canonical z12, an ordinary simplifier discards the intermediate stop vertex. A point alone at the verified position is now 2.894 m from the remaining rail segment, even though it was on the original line. Protecting the named vertex before simplification and rejoining only contiguous pieces after quantization restores zero separation in all six tested zoom/tolerance combinations. The resulting decoded rail stays a single line here, and the adjacent main-line geometry is not rewritten. This is not evidence that OpenRailwayMap uses this particular simplifier, tile geometry, or tolerance.

Implementation gate: treat both as a matched view of the same typed, versioned track proof. Either retain the proven vertex through the served rail pipeline or withhold the visual relocation if the actually painted rail cannot be matched; do not choose the nearest line. Keep the original source point for inspection/search. A fallback must survive missing, stale, conflicting or multiple boarding positions, and never claim a shared visible anchor against an unrelated track version. Before any rollout, verify renderer style and tile-edge continuity, label placement and marker pixel positions in both engines, and the density/ambiguity requirements in #591.
