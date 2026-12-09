# Atlas #591: WebGL station identity placement

Baseline is main `13fb486f4334f29c233d3815a76bb75712c59ff1`, the exact pinned Atlas MapLibre 5.24.0-atlas.7 distribution and the unmodified generated stationLow and stationMajor symbol layers. This isolated fixture has actual vector provider symbols and a synthetic independent world-point layer. It does not load the full Atlas app, any external service, or real tile payloads. The names and IDs provide controls for geographic identity, not a new map release.

From repository root on this evidence branch, install the locked dependencies, build, and launch packaged Chromium:

```sh
npm ci --ignore-scripts
npm run build
npx playwright install chromium
node verification/atlas-591/webgl-identity-20261209/reproduce.mjs --evidence
```

For the failing acceptance check, omit `--evidence`. The optional CHROMIUM_EXECUTABLE environment variable uses an existing executable. The test default command exits nonzero on this baseline after running all controls; the evidence flag only records history and is never a product acceptance pass.

At z6.7, before name hydration, the exact node appears once from the provider. Supplying a curated label for the same typed ID produces two independent rendered labels at nonoverlapping pixels. Rolling back to unnamed restores the one provider label. Distinct node/way typed IDs with the same number and a distinct same-named node remain visible. A static provider suppression for the shared ID makes the station nameless while curated text is unavailable, even with its independent point still visible.

The provider's lower-zoom name filter is deliberately permissive in the compiled style. Provider fallback is necessary when curated text is missing, stale or fails placement; independent MapLibre layers have no cross-source typed identity association. The next test should distinguish actual curated placement from presence in a source, preserve winding/world copies, and ensure suppressing a duplicate does not reserve collision space. No timer or geographic exception; Canvas already has a separate placed-label approach. This is proof of the failure boundary, not an implemented or deployed fix.
