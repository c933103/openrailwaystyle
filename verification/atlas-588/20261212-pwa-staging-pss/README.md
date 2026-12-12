# Returning Atlas PWA: remove the digest body tee, then measure process memory

12 December 2026, 10:40 UTC slot. Diagnostic for #588 and #631;
not a production implementation. Same packaged fixture as the 09:40 experiment:
source main `5cb553170cf3d93e9772dd5538682d3e872d26f1`, tree
`3ce42815a0ec2bf3a5dee2e80605d4d749c8c9d8`, previous shell rooted in
`4f2e4803469d` where tracked files existed, current packaged dependencies
otherwise. [Asset ledger and provenance](https://github.com/c933103/openrailwaystyle/blob/e165dc22cd144cb920eb8e127021a2d33b2a50a4/verification/atlas-588/20261212-pwa-digest-reuse/asset-ledger.json).
Old and new style SHA-256 is
`5b471a86659f980be18ba4ea15e8f2984194905e19b9daf22ae8f6f013cdbff1`,
2,218,977 bytes. Only loopback served; no public tile requests.

## Design and matched result

The earlier streaming arm hashes a tee and holds its unread branch for
publication. The modified arm reads the same old cached style in 64 KiB
chunks and pipes it directly to one disposable CacheStorage entry while
hashing. After digest validation, two independent Cache.match calls supply
versioned and plain alias writes without a tee for this asset. All three
digest arms use the same four read slots and all-settled read gating. On
ordinary completion/failure the scratch cache is removed. The probe does
not establish cleanup after worker death or browser abort.

A clean run used twelve fresh Chrome for Testing 159.0.8154.59 headless
browser processes and old warm profiles; four each in mirrored order,
Canvas preference, fresh upgrade tab, no competing browser test during
this run. Summed Linux proportional set size (PSS) of the browser and
descendants sampled around every 25 ms during navigation. The delta is
highest sample up to DOMContentLoaded minus median of four samples
before navigation. This includes browser, GPU, renderers and worker;
it does not isolate the worker heap, distinguish application/native
buffer residency fully, capture between-sample peaks or measure a
physical/low-memory device. PSS sampling may add overhead.

| Arm | Median PSS increase (range), MiB | Median DCL (range), ms |
| --- | ---: | ---: |
| Native WebCrypto full read | 54.70 (50.02–58.98) | 308.14 (265.87–431.79) |
| Wasm stream with tee | 59.88 (59.78–64.26) | 337.91 (314.68–346.17) |
| Wasm stream into scratch, no tee for style | 57.32 (50.20–62.25) | 433.72 (287.98–529.27) |

All clean arms committed 78 exact hashes and MIME types; 17 versioned
responses, 155,225 gzip bytes, unchanged old-tab app hash. The streaming
arms both peaked at 405,636 bytes in the same narrow digest-backing
counter, yet no consistent process-memory win versus native was shown.
DCL is shell navigation, not first useful map frame.

## Failure boundary

- Chromium and Firefox 157 clean, same-size corrupt old style, incorrect
  successful required response and required HTTP 503: corruption triggered
  one refetch; late network/read errors kept the old HTML and zero new pins.
  Retry and returning/offline shell checks retained the exact bytes
  (Firefox offline network simulated by terminating localhost requests).
- Holding the bad response behind a controllable gate gave the old
  Chromium tab an opportunity to observe an already-staged scratch object with zero new
  pins and unchanged version list. For both wrong HTTP 200 bytes and
  HTTP 503, both concurrent new tabs received old HTML; the scratch entry disappeared,
  no new pins remained, and retry worked.
- A separate one-shot quota error was simulated at Cache.put while
  publishing the 10th versioned asset, **after** file reads validated.
  Both the unmodified baseline worker (plus observation/fault hooks) and
  the scratch candidate returned old HTML and preserved the old version
  list, but left **9/78 new pins**. Retry verified all 78 assets. The proof
  is a deterministic quota-exception injection, not a measured quota
  threshold, crash test, live outage or actual user-visible mixed-shell
  incident. It demonstrates that having one fully verified scratch
  response does not provide an atomic generation publish.

## Decision / replay

Do not adopt this staging implementation or ship a Wasm dependency for
it: no demonstrated process-memory advantage over native, slower median
DCL, and the separate existing multi-key publication gap remains. Next
test generation-level staging plus one committed generation pointer;
cover partial writes, quota, worker death, old tabs, mixed rollout,
and offline behavior before a production proposal. First useful rail
and station frame remains an independent gate.

Replay the local scripts against the old/new style roots from the linked
asset ledger. Set CHROMIUM to a Chrome for Testing executable or set
FIREFOX (with compatible Playwright/Xvfb if needed). Dependencies for the
local-only hash comparison, SHA-256s and license notes are unchanged
from the [09:40 evidence](https://github.com/c933103/openrailwaystyle/blob/86b8313b28261e90c68deb09bb3e6cde000f6635/verification/atlas-588/20261212-shell-digest-cost/README.md).
Example: `node memory-harness.mjs OLD_STYLES NEW_STYLES memory-clean-results.json`.
Run other harnesses individually, naming each output `<case>-results.json`
with case atomic, firefox, race, quota or quota-stock respectively.
`python summarize.py DIRECTORY` reconstructs summary.json from the
archived raw ledgers. No code, dependency, CI or deployment change.
