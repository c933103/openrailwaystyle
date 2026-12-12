# Returning PWA shell: digest-checked reuse (diagnostic only)

- Targets Railway Atlas #588 and the systematic Wasm decision in #631.
- Candidate package is the exact #633 deployment-source tree
  `3ce42815a0ec2bf3a5dee2e80605d4d749c8c9d8` (main merge
  `5cb553170cf3d93e9772dd5538682d3e872d26f1`). Worker SHA-256
  `daf6b42ff5bbb2ea034897adcf047283a688e240a5d621235f1858775349863e`.
- Mixed-history fixture: the prior token names tracked old files in the
  December 11 tree `4f2e4803469d`; missing packaged files are supplied by the exact
  new package. See asset-ledger.json and the loader. Those substitute files
  are not evidence that formerly deployed bytes were identical.
- Chrome headless shell 159.0.8154.59; loopback origins only. Real
  service-worker code and browser Cache Storage; no bulk upstream requests.
  Cache-Storage write counts record calls for app shell assets, not physical
  disk writes. GPU, content parity, first visible frames and real CDN transfer
  are not established by this experiment. Renderer labels indicate the initial
  preference, not a device/paint assertion.
- Run from a Node project with Playwright installed:
  `CHROMIUM=/path/to/chrome-headless-shell node harness.mjs /absolute/path/to/old /absolute/path/to/current results.json`.
  The old directory must have the old index/app/worker and tracked styles
  corresponding to the fixture. The current directory must contain the complete
  packaged styles tree. The `FIREFOX` environment variable selects a separate
  limited Canvas smoke arm if a compatible Playwright Firefox is available.

## Isolation and result

The baseline pins each version but fetches the complete new version after
a token advance. The probe reads one same-origin version-specific sidecar,
requires matching version and complete metadata, and reuses only an old
pinned body whose SHA-256 and content type match the new packaged asset.
Missing or mismatched copies are fetched. When a manifest is valid, fetched
bytes must also match it. Missing/stale manifest falls back to the stock
download behavior. New HTML and cache writes still wait for all required
asset reads, as in stock.

| Matched returning sweep | Versioned responses, including sidecar | Decoded body bytes | Actual gzip body bytes emitted on loopback |
|---|---:|---:|---:|
| Stock, WebGL preference / Canvas preference | 78 | 4,684,368 | 952,125 |
| Matching digest reuse (both preferences) | 17 | 449,765 | 155,225 |
| Reuse with one old CSS body corrupted | 18 | 472,421 | 157,943 |

That is 796,900 fewer gzip body bytes (83.7%), including the 3,926-byte gzip
sidecar. These are actual gzip response body lengths, not browser-reported
wire bytes with headers/TLS, nor GitHub Pages compression. Each successful
Chromium run verified the decoded SHA-256 and media type of all 78 required
Canvas-entry assets; optional MapLibre renderer files and warmup are outside
that count. Old-tab app bytes remain exact. Repeated and offline visits
show the new shell with zero versioned network reads. Both 503 and
unexpected HTTP-200 bytes on a required fetch leave no new pinned assets; clearing the fault allows success. Chromium recorded
zero shell asset put calls during these failures. Removing the
sidecar or serving the wrong manifest version forces the stock asset transfer.

A first variant retained all 62 synthetic reused responses but generated 124
asset Cache.put calls on a same-version online revisit: the existing alias
guard assumes a network response URL, while a reconstructed response has
none. The revised probe leaves zero asset writes in those same verified warm
and offline cases by explicitly marking exact checked version provenance.
This is a diagnostic header, not a shipping interface.

Firefox 144.0.2 with matching Playwright 1.57.0 and Xvfb independently
matched the Canvas preference byte rows (78 → 17), all 78 hashes, and
old-tab app bytes. Both arms did four unversioned puts to the same two icon
aliases on repeat; no versioned asset traffic. On wrong HTTP-200 bytes the
probe saved zero new pinned assets and retained the old token, while two
normal unversioned icon puts occurred. Origin socket drop served the new shell
from storage in all three Firefox profiles. Playwright's browser-level
offline mode separately returned NS_ERROR_OFFLINE on the **stock** baseline,
so origin socket drop is not a Firefox browser-offline-mode pass.

See `chromium-summary.json` for readable Chromium records;
`chromium-full.json.gz` and `firefox-full.json.gz` have complete path/phase
ledgers and measured Cache.put URLs.

## Stop conditions before considering production

- Bind the sidecar to the exact immutable HTML/build output and test mixed
  rollout, header semantics, MIME, optional renderer assets, interrupted body,
  redirects, and concurrent versions/old tabs. The test does not claim to
  make quota-failed or interrupted Cache Storage writes transactional.
- Measure resource bytes, digest/cache read time and peak memory together on
  constrained real devices; the prototype reads/hashes up to 62 cached
  resources concurrently. Use captured first useful frames and same-quality
  renderer acceptance. Do not use the single ordered navigation durations as
  evidence of latency.
- Only use synthetic or local fixture traffic for comparative tests. No Wasm
  kernel, production code, merge or deployment is included here.
