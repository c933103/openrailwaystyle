# Native WebKit Blob transport discriminator
Exact diagnostic commit c2325223d5e1b3ae3dc138daaeb58d0d96c4cacf,
tree 902bcbe2b05187848ec2d8ec3891efa254bfe1ad;
[run 52259129711](https://github.com/c933103/openrailwaystyle/actions/runs/52259129711).
No production styles or tests changed. The candidate transform applies only
to the exact packaged Atlas terrain transport boundary in the test server:
read Response.arrayBuffer then construct an ordinary byte-backed Blob.
The clean case installs **no Playwright routes**, uses same-origin-only
CSP and the actual loopback server with no external responses.

Both WebKit clean baseline Response.blob and transformed byte-backed variant
passed two Canvas cases, 98 raw bitmap attempts each, exact 2129-byte
source PNG through all three Blob readers, full numeric values and
identical recovered frame SHA per case (6461 contour, 1080 rail pixels).
The independent loopback Chromium baseline and byte-backed candidate were
also pixel-identical (4911 contour, 1080 rail).

In routed WebKit, the same tagged synthetic unrelated metadata body was
again returned by all three read APIs from **new byte-backed** Blobs:
163 failed raw bitmap attempts, 154-byte tagged JSON SHA256 86b13f77...
rather than the 2129-byte PNG SHA256 36c5df5c..., despite direct response
arrayBuffer being exact. The existing fallback recovered some contours
(3224 pixels), not the clean full native result. Therefore neither
Response.blob alone nor the candidate transport substitution is causal.
Do not ship a byte-backed workaround to the actual product.

Hosted Chromium also qualified all four byte-backed Canvas/WebGL cases;
Firefox Canvas returned correct numeric/bitmap data in the two cases
observed, but the overall job failed waiting for the WebGL canvas,
before any WebGL terrain acceptance. Do not claim Firefox WebGL passed.
No routes install / no external responses proven only in qualified clean
arms. Browser matrix, artifact IDs, SHA256s and replay outcomes in
hosted-summary.json and replay.py. This is synthetic-only and does not
prove physical Safari or ordinary network contention behavior across all
providers. Follow-up: independent minimal browser-only six routing
controls, then real HTTP synthetic provider traffic without interception.
