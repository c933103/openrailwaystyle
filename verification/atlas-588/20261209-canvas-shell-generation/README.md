# A returning Canvas page was still getting the old renderer
The Canvas retention implementation (#624) changed the packaged renderer but carried the previous app-shell version. In a first-party online controlled navigation, the existing worker intentionally returns the immutable cached bytes of a version it already knows. It does not revalidate the bundle in that case. Coherent whole-shell versioning is necessary; clearing user caches or changing the worker to mix versions would break the offline contract.

| Input | Exact value |
|---|---|
| Before retention SHA | 411aa6980763c8e6c7e43b7482050b28d07af191 |
| With retention SHA | f4c32aafb92863ee1146a2b14b2dfeec7d3f48ae |
| Exact worker SHA-256 in both | ff7c0d46edaecc54c87f335f9741fac429cbd874218cf0f155277bdfc39e98fa |
| Before bundle SHA-256 | 32aa7c21e8ca090a86c993ffed1c14f7b8fd05988cee9172df0c69e7b53fc21c |
| With retention bundle SHA-256 | 3b7f99a6417e9fa132044fec9b2ee30ce4f75f1980165e87ed3d27f5c69e58c6 |

[native-shell-result.json](native-shell-result.json) uses the exact service worker and both real esbuild outputs, but serves a minimal HTML shell and inert auxiliary assets on loopback. Same token: returning controlled Firefox received the old bundle even online, with no network request for that bundle. Fresh token: the returning controlled Firefox got the new bundle in one fetch and retained it offline; the still-open older page retained the old bundle offline. This is a controlled native worker test, not a claim of deployed install acceptance.

Reproduce with the repo's lockfile, Node and Playwright Firefox. In a disposable copy of the with-retention tree, bundle styles/flat-browser.mjs via esbuild (browser, ESM, es2022, minify, legal comments eof), using the installed package versions. Save the result as merged-flat.js at the repo root. For the control replace only styles/flat-frame.mjs and styles/flat-vector.mjs temporarily with the corresponding files from the before SHA, bundle again to prior-flat.js, restore both files, and verify both digests above. Keep the unmodified styles/sw.js at its normal path. Execute EXACT_FIREFOX=/path/to/pinned/firefox node verification/atlas-588/20261209-canvas-shell-generation/native-shell-proof.mjs from the repo root. The harness creates and destroys two separate browser contexts, and does not use public tiles or an account.
