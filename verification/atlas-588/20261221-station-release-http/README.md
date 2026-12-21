# Station tile release identity: Firefox HTTP replay and candidate for #588

Exact old reader: c933103/openrailwaystyle@6de91b71beba7cce5240ed04e25cb4f5f73d5bc7. See the [mounted Canvas reproduction](../20261221-station-release-identity) for the user-visible original failure. The candidate here is a staged-source experiment, not a published Atlas change.

## What changes

Generate a manifest-bound SHA-256 for each **decompressed ATB1 archive** from the same staged station snapshot, immediately after existing checks in the "Stage independently verified station-point overview" workflow step and before site publication. The candidate generator streams and checks one file at a time, leaves the staged manifest unchanged if an archive is wrong or missing, and replaces only that manifest after success. The station reader checks the matching archive before decode and before eligible in-memory reuse. A present but malformed identity disables the optional source. Older manifests still render online as before, and do not qualify for durable persistence based on that metadata. No persistence is implemented here.

## Reproduction

In a disposable copy of the old checkout with its pinned Node dependencies installed, copy apply-candidate.mjs, stage-manifest-identity.mjs, and check.mjs to its root. Run `node apply-candidate.mjs styles`, then `FIREFOX_EXECUTABLE=/path/to/firefox node check.mjs` with the compatible Firefox (144.0.2 tested). The application modules are loaded by Firefox from loopback, with real HTTP handling and real producer-generated station tiles. No public or upstream requests. The browser tests exercise the shared source protocol, not a mounted map. The server sets no-store deliberately to control retry order; the existing browser cache, CDN, and service worker policy are not exercised.

In `results.json` the exact old reader returns the wrong station in both orders. The candidate accepts both coherent releases; rejects mismatched bundles in both orders; retries cleanly after either a mismatch or a 503; and separates an absent tile from a failed request. A coherent viewport read needs only the same one manifest, one index and one bundle; a repeat read reuses the eligible decoded member. Raw ATB1, manual gzip and HTTP Content-Encoding (including different gzip bytes for identical ATB1) yield the same valid station, without an extra fetch. Two coherent staging runs and four failure runs verified the staged manifest behavior.

## Mounted Atlas cross-check

Firefox 144.0.2 and Playwright 1.57.0, headful, 960 × 640 CSS pixels, DPR 2, local renderer fixtures and no service worker. `mounted-results.json` records both exact snapshot positives and both inverted archive/manifest cases in Canvas and WebGL. In each renderer the matching station opened the correct OSM ID in the coherent cases. Both mixed cases kept the normal fallback marker selectable, and did not select either candidate station at the tested location. Canvas sampled the fallback marker pixels; WebGL queried rendered features before clicking. WebGL retried the rejected member once in each mixed case, still without accepting it. Healthy loads used one member request in both renderers.

In the same disposable checkout, after building local preview assets, run the candidate copy script, copy the candidate's tile-bundles.mjs and station-world.mjs over styles/, and copy check-station-bound-mount.mjs into scripts/. Run with `ATLAS_RENDERER=canvas` and with `ATLAS_RENDERER=webgl` (headful display, compatible Firefox and Playwright; optionally set ATLAS_PLAYWRIGHT_MODULE to import the compatible package). This is synthetic mounted-site evidence, not a published- or installed-Atlas verification.

## Still open

- Integrate the generator and reader in production, including cache-busting of deployed modules, trusted metadata generation, and representative bundle-size/latency and browser compatibility measurements.
- Verify an actual publication and existing installed Atlas instances across cache transitions. A fresh request that sees stale HTTP/worker cache again is not guaranteed to recover; use explicit generation isolation rather than assuming a retry will fix it.
- Verify qualified durable first-party storage, no-store/eviction, old-shell reuse and fallback if the previous release is no longer available. Reject stale substitutions. Do not include upstream ORM persistence.
