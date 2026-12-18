# Atlas #588: previous-shell retention after a cache-index write failure

Exact source: main dd5a90e7495e4dfb02e8e3633027799fc83e347f, styles/sw.js Git blob 075b9c0a6ea11fd0ffc519e11f4fdb55b0190a1e. Script is loopback-only with synthetic shell assets; the fixture injects one QuotaExceededError on the B generation's __versions write after its HTML and required assets are cached. The next navigation saves C; the origin is then hard-disconnected. An already-open B tab requests untouched feature-inspector.mjs?v=B through the real service worker. Stock keeps C and A and cannot serve B. The prototype reads the previous committed HTML generation before replacing the HTML, and uses it before the stale index when retaining versions. Both browsers preserve B and C under the injected failure and preserve the same result as stock without a failure. C can still reload offline in all cases.

Copy exact styles/sw.js to main-sw.js alongside index-retention.mjs, install Playwright, and run:
```sh
CHROMIUM_EXECUTABLE=/path/to/chromium node index-retention.mjs
ENGINE=firefox FIREFOX_EXECUTABLE=/path/to/firefox node index-retention.mjs
```

Chromium 156.0.8078.4 and Firefox 157.0. No upstream requests. No production occurrence, frequency, render FPS or deploy claim. This prototype does not address the earlier manifest-alias inconsistency, first-install/migration failures, a tab skipped by multiple intervening versions, or cache eviction. The fixture measures the lazy module response, not end-to-end feature inspector behavior.
