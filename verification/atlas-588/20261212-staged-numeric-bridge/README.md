# Native shell upgrade with legacy numeric-cache support

An install-only proof of concept for Atlas #588/#631, not a production
service worker, PR, Wasm port, or finding about normal map frame latency.

Use two built trees (same inputs as the earlier exact stock control):
`7d7b5fd50b0d53a0a9a7c6960329fda61084a077` (130) and
`21d8d90c81a824c79247cf891499bf95eff6bf18` (131). From a directory with
Playwright installed, set CHROMIUM_EXECUTABLE and run:

```sh
GZIP=1 node bridge-probe.mjs /built/130/styles /built/131/styles control.json
GZIP=1 STAGED=1 node bridge-probe.mjs /built/130/styles /built/131/styles serial-good.json
GZIP=1 STAGED=1 FAULT_COPY=1 node bridge-probe.mjs /built/130/styles /built/131/styles serial-copy.json
GZIP=1 STAGED=1 FAULT_BAD=1 node bridge-probe.mjs /built/130/styles /built/131/styles serial-bad.json
```

The stock 131 script handles the control. The prototype changes only
the installation stage of the same script. The test server generates
pins from the built release. Identical previous-version response bodies
are checked and reconstructed to avoid inheriting the old response URL;
decoded replays must not carry stale encoded length or encoding headers.
The test uses a distinct, attempt-owned cache namespace, prepares the
legacy numeric version pins and plain aliases, migrates the previous
generation, and places the root alias last. The old worker controls
until the new one reports activation. The old installer in rollback is
unmodified. Only loopback assets; no live or provider traffic.

Chromium 156.0.8078.4, local gzip for text/JSON. Warm upgrade saw 78 → 24
versioned asset responses and 959,067 → 455,594 gzip/identity body bytes
(ending before new-tab navigation), plus 7,125 → 11,967 worker-script
bytes. Together 966,192 → 467,561 bytes (51.6% less; HTTP headers and
unversioned root are not counted). The successful arm rebuilt fresh
offline Canvas, and both prior tabs loaded their byte-matched dedicated
track worker after upgrade and rollback, respectively. The faulted
copy made six numeric keys but left no root, kept 130 controlling, and
could reopen old Canvas offline. The synthetic body mismatch leaves
no numeric entry and also preserves the old page. Fault arms use an
explicit new worker revision for retry. This does not exercise real
quota, process death, a real concurrent installer, or total eviction.

A parallel gzip prototype attempt reached the new build but timed out
waiting for the rollback controller (18 seconds); a fresh serial clean
repeat succeeded. Cause unconfirmed. The retained serial results are
not proof of universal rollback or production readiness. Next: capture
registration/connection events during overlapping stock/prototype
transitions, coordinate activation and cleanup over both worker
versions, and measure first visible rail and stations on accelerated
hardware and Firefox/Safari without counting shell bytes as latency.
