# Native Chromium actual manager wire controls (generation 166)
Diagnostic commit cd8ea6c698b659cf452ee34a1380d46a1117ad74, no styles/tests changed.
Local actual-app Canvas fail/recovery, external providers synthetic, first party
served over loopback. Compare catch-all browser routing with external-only routing.
Both produce exactly 75 DEM responses of 2,129 bytes, server SHA-256
36c5df5c75f6eac6b2ea43a3640dfc5d7dc93fdc40b2a8c0f04cab5a9899f871.
All mapped original Response.blob decoder inputs matched source via Blob.arrayBuffer,
FileReader and new Response(blob).arrayBuffer; independent Node hash of unique
transferred bytes verified. Three separately fetched main-thread and three
actual-worker response controls all matched in each routing mode. Derived
reencoded PNG hashes were recorded separately, not mistaken for origin mismatch.
Both actual maps showed 1,080 rail pixels / 4,911 contour pixels and identical
settled PNG SHA256 6e6cbc0e324430e8b5429bf69681898338e29efe4330c46f31097dcedb904701.
Actual numeric worker/shared-raster checks passed; no page errors.
Both used explicit Content-Length, unlike earlier chunked server; this is a
control, not evidence yet for WebKit. If both WebKit variants pass, preserve
the original chunked framing in a separate matched test.
Archive SHA-256 2d4f907da03676ecc6ba91594866d19430da2cc10268da86970ef78f98d097f4.
Hosted four-way run 52250276888 pending.
