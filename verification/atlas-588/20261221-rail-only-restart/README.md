# #588: isolate an available shell from a failing rail provider

Dec 21, 07:40 UTC slot. Exact main `6de91b71beba7cce5240ed04e25cb4f5f73d5bc7`, app token `20261220-single-touch-pan`, MapLibre Atlas.14, graphical Firefox 144.0.2 with WebGL enabled and disabled in separate fresh profiles. Same synthetic visited rail line and named station, zoom 16, both renderers. All network is loopback; no public tile or glyph requests.

Both profiles painted the rail and VisitedStop online and on a warm repeat (zero tile-provider transfers). Then Firefox was closed and only the populated HTTP disk cache (`cache2`, 129 Canvas / 132 WebGL entries) removed. The service-worker Cache Storage inventory remained identical before and after restart (157 / 159 entries). Atlas data and glyph fixture endpoints remained available, but rail and station vector tile requests alone returned 503 with no-store.

| Result | Canvas | WebGL |
| --- | ---: | ---: |
| Worker-served same-build shell, HTTP 200 | yes | yes |
| Wire rail-provider 503s (unique URLs) before unblocking | 12 (8) | 12 (8) |
| Rail and station missing while provider alone returns 503 | both | both |
| Same-camera feature and station recovery after unblocking | 0.80 s | 1.22 s |
| Provider successes (unique URLs) in recovery capture | 41 (32) | 43 (34) |
| 290 × 220 crop pixels changed, unavailable to recovered | 1,982 | 2,014 |

Recovery needed neither a reload/camera change nor a browser online event. The observation time is poll-based, single-profile evidence, not a renderer speed ranking. No glyph 503 was served. Compared with the glyph-only replay, the rail-only 503 is sufficient to lose both rail and station while the shell is still available. Independent readback of the main worker shows why a valid shell cannot guarantee offline tiles: except for allowlisted legacy libraries, it bypasses cross-origin requests; visited synthetic vector bytes were only reusable from Firefox's ordinary disk cache. That is distinct from provider recovery, which passed here. This does not measure browser storage-pressure behaviour or prove installed-app recovery.

Follow-up: the wire trace shows nine repeated station-composite URLs even during healthy startup in both renderers, also during restored loading. This is not established as outage-specific retry churn. Trace the transport/cache keys and distinct callers under healthy and failed cases before optimizing or introducing another cache. Qualify bounded visited-area persistence separately, with version, quota, attribution/provider constraints and both renderer consumers; no blanket prefetch and no change to the separately owned #587 migration. Production unchanged; #588 remains open.

## Replay and restore

With the pinned application's own fixture dependencies, copy the adjacent script into `scripts/` and run with graphical Firefox and `ATLAS_CLEAR_HTTP_CACHE=1 node scripts/check-firefox-rail-only.mjs`. The optional `FIREFOX_EXECUTABLE` overrides Playwright's default binary. The fixture uses temporary Firefox profiles only. It writes six crops and a JSON trace. Decode `receipts.tar.xz.b64` with `base64 -d | tar -xJf -`; no credentials, browser profile or upstream data are included.
