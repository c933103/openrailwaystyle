# Railway Atlas #588: distinguish browser HTTP cache and in-app retention

Same exact current application and build as the adjacent native-input archive. Chromium 140, test-only loopback MVT, named empty unrelated layers, a single known rail feature, no provider egress. The browser uses no Playwright route handlers (routing disables native browser HTTP cache), no service worker and no bfcache restoration. It has an exact local origin with a restrictive CSP and an offline host resolver for all other hosts. Synthetic provider URLs are redirected to the local HTTP fixture before calling real Fetch. Temporary harness does not modify production.
 
Four fresh browser contexts: WebGL/Canvas × public,max-age=3600 / no-store. The first visit requested 36 tile URLs in every case. After normal navigation to a new document, both cacheable cases produced zero provider requests, a 149-byte decoded fixture rail input and Resource Timing transferSize 0, with CDP fromDiskCache true and fromServiceWorker false; both no-store cases produced another 36 real provider requests with fresh rail paint. These are same-browser new-document results, not cold process/offline findings.
 
A further no-store run per renderer uses four real pointer drags: two away, to where the initial rail is no longer drawn, then two returning to the original origin. Both return to the source rail and paint without any provider requests in the return phase (24 previously unseen requests happened on the away leg); the following new-document navigation again needs 36 provider reads. This separates combined app/renderer retention from HTTP cache. It does not attribute reuse to a particular internal renderer/pool object, identify the provider's deployed HTTP cache policy, or qualify the path after forced eviction.
 
Restore: copy check-unrouted-cache.mjs into scripts/ of the pinned checkout (the browser bundles must exist as in the previous receipt). Run separately:
 
    CHROMIUM_EXECUTABLE=/path/to/chromium CACHE_MODE=public RENDERER=webgl RECEIPT=webgl-public.json node scripts/check-unrouted-cache.mjs
    CHROMIUM_EXECUTABLE=/path/to/chromium CACHE_MODE=no-store RENDERER=webgl RECEIPT=webgl-no-store.json node scripts/check-unrouted-cache.mjs
    CHROMIUM_EXECUTABLE=/path/to/chromium IN_APP=1 CACHE_MODE=no-store RENDERER=webgl RECEIPT=webgl-inapp.json node scripts/check-unrouted-cache.mjs
 
Repeat the three cases for RENDERER=canvas. Raw CDP/resource/wire receipts are in cache-receipts.tar.gz. Test no real-provider timing, HTTP/3, renderer parity of production data or production device frame pacing.
