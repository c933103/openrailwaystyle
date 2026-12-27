# Railway Atlas #588: network retry attribution and HTTP outage recovery

The old worker is the exact `styles/sw.js` from `16c7ce78f7f275050b87efe0bd931ba2eefecf76`. Its Git blob is `075b9c0a6ea11fd0ffc519e11f4fdb55b0190a1e`. No public tile requests; only a local HTTPS fixture in Firefox 144.0.2 with real service workers and Cache Storage.

## Request count, separate from renderer demand

For each of three independent sequential fetches per cell:

| Request | Socket destroyed before response | HTTP 503 |
|---|---:|---:|
| Warm unversioned synthetic `.mjs` path inside the worker's shell pattern | 10 origin attempts, saved bytes returned | 1 origin attempt, 503 |
| Same already-saved release-addressed `.mjs?v=` path | 0 origin attempts, saved bytes returned | 0 origin attempts, saved bytes returned |
| Synthetic `.pbf` path outside shell routing | 10 origin attempts, fetch rejected | 1 origin attempt, 503 |

The same per-call ID survives every repeated request at the origin; the page issues one fetch per ID. Retries on the non-shell path do not come from the Atlas worker. Earlier combined Canvas/WebGL process-stop logs had 90 reset-origin attempts to a single shared fixture URL in all six runs. These controls explain the matching ten-attempt amplification pattern, **not** the original renderer request count: those historical requests were not tagged. The artificial `.mjs` tile route is not an offline guarantee for public rail tiles. No production timing or workload estimate.

## Separate user-visible defect

The stock worker falls back when `fetch()` rejects; a completed HTTP 503 or 502 instead delivers the origin's error page even on an already installed browser. These are not transport exceptions. The patch returns the existing root shell on navigation for 500, 502, 503, or 504 when that shell is already saved. Cold requests still surface the origin error; revocation/not-found/overload decisions (401/403/404/410/429), non-navigation requests, and tile/data behavior are unchanged. The worker still watches the origin and applies a valid newer update.

- Node: **16 expected failures / 16 controls passing** on the exact old worker; **32/32 passing** with the candidate.
- Real Firefox: **20 navigation checks** across old/candidate and root/nested paths. The old worker showed error HTML for 503 and 502 at both paths. The candidate showed the exact old fixture shell and version-pinned module after a single origin response. Both workers let 410 through, fell back on a transport reset, and loaded the new shell with its new module after recovery.
- These fixtures prove the shell and module boundary. They do not show full production Atlas rails or station paint, provider data availability, other browser engines, or the full #588 release migration. This does not implement a change to tile retry policy.

## Reproduce

Use Node, Playwright Firefox 144.0.2 and an isolated test profile. In an empty working directory copy the driver scripts. Save the old worker to `stock.js` and `baseline/styles/sw.js`, and the candidate to `candidate/styles/sw.js`. Generate a throwaway localhost TLS key/certificate as `key.pem` and `cert.pem` locally; do not store the keys. Set `REAL_FIREFOX` and (when not installed locally) `PLAYWRIGHT_PATH` to your Firefox executable and Playwright module. Use a normal display or an isolated Xvfb. The drivers listen on loopback only.

Run `node attribute-retries.mjs` and `node compare-navigation.mjs`. The latter accepts `WORKERS_DIR` to locate both source trees. Run `node --test tests/sw-navigation-http-outage.test.mjs` in the candidate checkout; copy the test into an isolated old checkout to reproduce the 16 failures.
