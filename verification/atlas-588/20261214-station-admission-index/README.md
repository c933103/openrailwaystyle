# #588: an ordered station-membership index before projection

This isolated candidate changes neither the PR nor the deployed site. Base for the comparison is exact #635 head `2ce86c4da568b7826a66336d07b0902bd07bea60`; `expected-blobs` pins `flat-labels.mjs` and `flat-frame.mjs`. Verify the reconstructed exact bundle against the previous [station-filter split](https://github.com/c933103/openrailwaystyle/tree/c91ad0e66d629d4641f2b8c59ed63f1501701b47/verification/atlas-588/20261214-station-filter-split). No requests reached real public OpenRailwayMap: the mounted preview was loopback and provider routes were fulfilled locally.

## Invariant and scope

The immutable decoded feature array, canonical tile, exact filter zoom, and compiled station style determine point eligibility. Those inputs recur while the screen camera pans. Under the old traversal, each layer inspects every station candidate again before painting. The candidate retains source-order packed indexes, not duplicated features or projected positions; retains no strong feature-array key; and still runs the live mask, live properties/style expressions, projection, and collision handling per frame. Replacement data with a new decoded array cannot hit an old index. Wrapped copies share canonical membership but still get individual projection and placement. A change of exact filter zoom invalidates the layer's index. The candidate indexes only supported existing provider-station point filters, in arrays of 32 through 8,192 inputs, with at most 64 entries and a 32 KiB packed-index budget per compiled label before turnover. Geometry/state/unsupported predicates and smaller or oversized inputs keep the original path. This does not alter marker geometry, cross-tile deletion/handoff, source admission, or WebGL.

## Reproduce

1. Restore the earlier prepared exact preview, including dependencies and assets, from the linked prior evidence. Unpack `replay.tar.gz`.
2. Run `bash prepare-index.sh NEW_DIR PREPARED_EXACT_PREVIEW`. It verifies the two source blobs and all three generated browser hashes, and runs the parity contract. The input `flat-labels-baseline.mjs` must be the pinned #635 version, not a previous unqualified candidate.
3. From the new directory run `bash run-index.sh CHROMIUM_EXECUTABLE FIREFOX_EXECUTABLE`, then `bash run-repeat.sh CHROMIUM_EXECUTABLE FIREFOX_EXECUTABLE`, then `node summarize-index.mjs`. Browsers are run serially. The instrumented `diag` arm is for admission counts only, not timing. Pending data returns are controlled, and the two sentinels and the full Canvas RGBA hash must match for each engine/fixture across measured arms.
4. Retained timings refer to this local synthetic browser run. Frame callback timings are not the same as displayed animation intervals. Chromium at mobile size uses 4x CPU slowdown; desktop Chromium is 1x, and Firefox runs at native speed. No real-device, installed, or live latency is implied.

The painted RGBA bytes are compared directly. One Firefox sparse run encoded those same pixels to a different PNG byte sequence. The raw PNG hash is retained in each trace, but is not treated as a change to map pixels.
