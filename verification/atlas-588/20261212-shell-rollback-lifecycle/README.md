# Atlas shell rollback: separate script-delivery liveness from install cost

Evidence for #588 and #631 only. Neither production worker nor application code was changed. Inputs are built stock 130 `7d7b5fd50b0d53a0a9a7c6960329fda61084a077` and 131 `21d8d90c81a824c79247cf891499bf95eff6bf18`. The staged arm applies the preceding install-only proof of concept. Chromium 156.0.8078.4, isolated browser profiles, loopback gzip/identity. Compare the result to the preceding uncontrolled 18 s timeout, not to p95 pan or first map paint.

The HTTP fixture is trustworthy to Chromium on loopback, but these exact releases only *automatically register* their worker when the scheme is HTTPS. A local HTTPS repeat records three app registration calls per successful run. A matched HTTPS arm suppresses only those calls, leaving explicit update and cache acceptance intact. The unperturbed HTTP and HTTPS controls passed; suppressing app registration also passed. Ordinary app registration was not shown to cause the earlier HTTP timeout.

For controlled overlap, request the already-current script first, hold its response at the server, set the fixture server to serve rollback, explicitly request rollback from the current page, then release the first response after 200 ms. The response retains the bytes chosen when the request began. The first update Promise resolves with no installer. Only a later script request (received 1.46–1.53 s after rollback started in the HTTPS samples) returns generation 130 and installs it. CDP and page witnesses show all three worker versions and both controller changes. No redirects, user credentials, provider traffic or storage reset between the two versions.

| Loopback HTTPS | Attempts | Initial rollback-related update resolved with no installer | Rollback to activated controller, median |
|---|---:|---:|---:|
| Stock, forced overlap | 3 | 3 | 3.383 s |
| Staged, forced overlap | 4 | 4 | 3.379 s |
| Unperturbed stock, staged, and staged with app auto-register suppressed; one each | 3 | 0 | 2.191 s, descriptive only |

All 14 HTTP/HTTPS runs in the receipt reached offline Canvas after rollback, and both tabs kept their respective byte-matched responding track worker across rotation; the single earlier uncontrolled failure was not reproduced. The initial false completion is proven possible in both stock and prototype. It does not explain the entire prior 18 s timeout. Wall-clock fixture timing includes browser scheduling and large local cache writes; it is not a browser frame comparison or an improvement estimate.

Reproduce from a directory with Playwright and local build inputs:
```sh
# Optional HTTPS: use an ephemeral local cert for localhost/127.0.0.1.
# LOCAL_CERT and LOCAL_KEY contain the PEM strings; LOCAL_SPKI is the base64
# SHA-256 of its DER public key. Chromium trusts only that supplied test SPKI.
GZIP=1 FIXTURE_TLS=1 STAGED=1 HOLD_CHECK=1 \
  node bridge-probe.mjs /built/130/styles /built/131/styles tls-held.json
# STAGED=0 is unmodified 131; HOLD_CHECK=0 is control; NO_AUTO=1 is the suppression control.
python3 summarize.py
```

`summary.json` lists all executed arms. The compressed traces contain the native/CDP lifecycle, script decisions and body digests, plus exact Canvas/offline assertions. Public fixture code and traces exclude ephemeral TLS materials. Keep gates for controller+cache/feature validation, actual quota/death, Firefox/Safari and user-visible startup. Do not port this lifecycle path to Wasm: the measured wait here was before the new worker had started its install, and it reproduced on both code paths.
