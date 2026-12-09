# Atlas #591: typed station identity must survive the provider's wire shape

Evidence only. The production site, renderer bundle, station and city layers, both coordinates, and all provider URLs are unchanged. Base: the exact merged #623 build at `411aa6980763c8e6c7e43b7482050b28d07af191`. No public provider requests are made.

The earlier placement prototype read a separate `osm_type` and numeric `osm_id`. The provider contract used by the application's station tests instead carries a typed identity within its feature string, for example `node-566997277-train-station`. The production localization pass writes language and label properties but is not an identity-field converter. This fixture creates a station tile in that contract, runs it through the production localization codec and inspects the resulting properties before the exact pinned MapLibre runtime draws any of it. This is synthetic payload data shaped like the contract, not a claim about every live tile.

In the baseline and the former prototype using only separate fields, both station labels paint (263 provider-color pixels and 252 curated-color pixels). The former prototype works in its old explicit-field positive control, so the missing fields, not a disabled handoff, explain the difference. Parsing the positive typed prefix at placement lets the duplicate be omitted before it reserves collision space; the now-available space shows the independent annotation. It keeps a different same-name node and a way with the same numeric ID. An explicitly listed node alias also works. If separate and compound identities conflict, it does not suppress the provider label. An unnamed, stale-language, blocked or offscreen curated caption must not hide the provider fallback. World station points are independent of all these choices.

Using native 600 ms fade, the observed WebGL frames showed provider/curated color-pixel counts of 263/0 before the handoff, 0/252 after forward ownership transfer and 263/0 after reverse transfer. Counts use two fixed text regions and test-only colors, not map-wide density or performance. A second viewport at fractional z6.05 near Tokyo crossed the production normal-provider z6 gate with a pan to z5.75 and returned; the tested text-region counts and rendered station identities were unchanged on return. No default fade duration or publication gate was modified.

```sh
npm ci
npm run build
npx playwright install chromium
node verification/atlas-591/provider-shape-20261209/verify.mjs --expect-duplicate --pixels
node verification/atlas-591/provider-shape-20261209/verify.mjs --atomic-prototype --expect-duplicate --pixels
node verification/atlas-591/provider-shape-20261209/verify.mjs --atomic-prototype --canonical --native-fade --pixels
```

Work remaining: production integration with a reviewed placement change, hosted WebKit confirmation, mixed tile replacement/world copies, real geographic cases, and the independently tracked on-rail, traditional Mongolian and density requirements. This does not explain the intermittent #588 WebKit stall.
