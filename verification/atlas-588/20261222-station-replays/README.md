# Station package tests for Railway Atlas issue #588

These are local test cases against 6de91b71beba7cce5240ed04e25cb4f5f73d5bc7. Each archive includes its own instructions, test inputs or source references, and recorded results. Use a separate working directory for each archive. Verify the downloads with `sha256sum -c SHA256SUMS` before extracting them.

| UTC on 22 December 2026 | Test | Observation |
|---|---|---|
| 07:40 | Retain two historical station snapshots in local staging | All eight changed z3 tiles returned the correct generation. The station-only tar measured 93,378,560 bytes. |
| 08:40 | Mount the station layer in Firefox Canvas | An incumbent tab with the candidate returned to the original set of 4,421 points. The new snapshot had 4,420. |
| 09:40 | Repeat in the full application with unrelated providers unavailable | The old tab loaded six unseen members from its original release. Its screenshot and ordered paint operations matched the original reference. |
| 09:40 | Trace demand for overview and detail | The estimate uses the observed request sequence. Its z5 requests were empty. |
| 10:40 | Split z3 from z4–7 and test nonempty detail | The Japan fixture transferred fewer station bytes on direct z3 and direct z5 entry. Visiting both bands gave little overall reduction. |
| 11:40 | Retain 16 geographic parents and coalesce pending reads | The return to Japan avoided eight reads. All eight paired PNGs and ordered paint digests matched. |

The 07:40 replay identifies the two source releases. Earlier staging and index changes are in the adjacent 20261222-station-rollout-compatibility and 20261222-station-index-identity directories. The 11:40 grouped reader supersedes the 10:40 split reader for cache tests. The recorded scripts assume local fixture directories. Adjust paths for the checkout, generated assets, browser and Playwright installation before running. The Firefox executable path has been generalized to /opt/firefox/firefox and the packages repacked without machine-specific archive metadata.

The tests cover station payloads and Canvas rendering under controlled conditions. They leave WebGL, installed and offline transitions, full provider coverage, final site size and deployment verification open.
