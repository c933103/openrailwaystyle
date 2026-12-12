# Does Wasm help the returning Atlas shell verifier?

Dec 12 09:40 UTC lane, Railway Atlas #588 and #631. Isolated diagnostic only.
Same packaged shell tree as the previous returning-browser trials:
`3ce42815a0ec2bf3a5dee2e80605d4d749c8c9d8`, main
`5cb553170cf3d93e9772dd5538682d3e872d26f1`, Chrome 159 on loopback,
Canvas preference, no third-party traffic. The old fixture uses tracked
`4f2e4803469d` files where available, current packaged dependencies otherwise.
See the [fixture inventory](https://github.com/c933103/openrailwaystyle/blob/e165dc22cd144cb920eb8e127021a2d33b2a50a4/verification/atlas-588/20261212-pwa-digest-reuse/asset-ledger.json).
The unchanged `world.style.json` is 2,218,977 bytes,
SHA-256 `5b471a86659f980be18ba4ea15e8f2984194905e19b9daf22ae8f6f013cdbff1`.

**Diagnostic boundary:** peak bytes are the maximum sum of application-held
backings between old-cache read and hash handoff in the actual service worker.
They exclude discarded buffers awaiting GC, the body tee retained for exact
publication, synthetic Response storage, Wasm heap, browser processes, and
network-read buffers. This is neither total application memory nor a process
RSS measurement. `wasmMs` in the raw instrumented schema denotes the elapsed
stream step, including read/implementation startup, for _either_ streaming
engine; not pure digest CPU. Navigation duration is one loopback browser's
DOM content loaded, not time to a useful rail-and-station frame.

| Arm | Peak concurrent read slots | Peak counted cache digest backing | Versioned gzip bytes |
|---|---:|---:|---:|
| WebCrypto, uncapped / 8 / 4 | 78 / 8 / 4 | 2,218,977 B across all | 155,225 |
| Wasm streaming of only the largest file at cap 4 | 4 | 405,636 B | 155,225 |
| JavaScript streaming of only the largest file at cap 4 | 4 | 405,636 B | 155,225 |

Matched JS/Wasm/native pairs had two successful clean profiles each in
mirrored order. JS stream step 40.1–50.5 ms; Wasm 16.7–18.6 ms. Whole
loopback upgrade 453–470 ms JS, 290–308 ms Wasm, 251–265 ms native. The
separate prior control overlap is recorded in the raw results. These are
not device-level timing estimates. Both streams process the exact 2,218,977
bytes with at most a 65,536-byte per-chunk backing, and both leave the next
whole-read asset (405,636 bytes) as the measured peak. Streamed digest
matches the target, old tab keeps exact bytes; corrupting the old large
asset with a same-size mismatch causes re-download, not reuse. A wrong
HTTP-200 required network payload leaves old HTML and no new pins; retry
succeeds. All 78 required cached assets have their expected hash/type.
Warm/offline Chromium delivered no new versioned responses.
Baseline stock transfer is 952,125 gzip bytes without reuse.
The two diagnostic engine payloads alone gzip to ~7,113 B (Wasm wrapper
plus module bytes) and ~2,357 B (JavaScript bundle), not measured as part
of the versioned asset sweep. No new production dependency.

**Decision:** the measured memory-accounting improvement comes from
streaming, not from Wasm. The Wasm prototype beats the JavaScript stream
on this step alone but is not yet a useful upgrade-speed win against native
WebCrypto and is not a renderer migration. First establish whether reducing
the application digest buffer helps process memory on constrained hardware:
a tee's unread half can retain the full payload. Consider a bounded atomic
staging path or a verified content-addressed package design, then prove
provenance, concurrent/late/failed updates and first-useful-frame budgets
on target devices. This probe does not justify relaxing CSP or shipping either
dependency. No main, CI configuration or deployment change.

Replay from an isolated Node workspace with Playwright installed and a local
Chrome executable. Set CHROMIUM and run `node harness.mjs OLD_STYLES NEW_STYLES result.json`.
For the streaming comparator, obtain these reproducible test-only dependencies,
verify tarball integrity before extracting, and preserve their MIT licenses:

- [hash-wasm 4.12.0](https://registry.npmjs.org/hash-wasm/4.12.0), tarball SHA-256
  `1db32a125fb46177932ec8ac438d3cd8214ebdfaccb5d6611b657d88eb586f92`;
  extract to `vendor/package/dist/sha256.umd.min.js`, file SHA-256
  `ed7f5896b41aba98909ab143264c5b2ae5c81abf2e47f08dd2d1c0d02ce623de`.
- [@noble/hashes 2.0.1](https://registry.npmjs.org/@noble%2fhashes/2.0.1),
  tarball SHA-256 `638ffb3053a7e7478c9e54a6e297f3601299ee570a41112e501af7050d086a0a`;
  extract into `vendor/noble/package`, copy `noble-entry.mjs` to
  `vendor/noble/entry.mjs` then esbuild 0.28.2:
  `esbuild vendor/noble/entry.mjs --bundle --format=iife --platform=browser --target=es2022 --minify --legal-comments=eof --outfile=vendor/noble/sha256-probe.js`;
  bundle SHA-256 `3816b3df3a2a88613064980686a0dc9ce2785700579c3b738f75a76b333f6497`.
- `INCLUDE_JS=1 node streaming-harness.mjs OLD_STYLES NEW_STYLES matched.json`.
  Without INCLUDE_JS the earlier native/Wasm streaming scenarios replay.
