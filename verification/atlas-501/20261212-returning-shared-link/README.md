# Railway Atlas #632/#633: returning-browser offline/cached delivery

Production run [48936831476 attempt 2](https://github.com/c933103/openrailwaystyle/actions/runs/48936831476/attempts/2) finished green. Fresh server app matches exact main #632 `cbe0f6776b70633ec9b8edca87ee0befb7f71384` but page token matches the old `4f2e4803469d08ae243ed7f8ce6a6d08403d1764` shell. With both generations using one token, the service worker deliberately serves the previously pinned file. #633 `e02b4bca53409e20e3727e6893c02fb927c8c46e` tests that returning Canvas/WebGL sessions get the new online bytes, have them offline, and old tabs retain old bytes. Required hosted checks and warm live use still pending. The local direct-site smoke below did not finish loading ordinary first-party scripts, so it is not an end-user result. Initial whole npm test locally was not green (disposable Git metadata, temp space, and one test worker exit); targeted re-run passed as recorded. No forced purge, no logic change apart from the asset key, and no new main deployment here.

```text
Production GET 07:00:11Z
17be505ae28d58b882bc74a356e7f61d771f7b32
2f470d7a3fc8c25884590eb1916365d09d24fdb3a0f9ea231a6b309485031506  app.mjs
d99a73b3ec482cd217d6a4179831898c91b2bc10649d93b1a5280019815cd3d0  index.html
app.mjs?v=20261211-canvas-station-copy-1
{"kind":"late","error":"TimeoutError: locator.waitFor: Timeout 20000ms exceeded.","pass":false}
{"kind":"no-webgl","error":"TimeoutError: locator.waitFor: Timeout 20000ms exceeded.","pass":false}
{"kind":"explicit","error":"TimeoutError: locator.waitFor: Timeout 20000ms exceeded.","pass":false}
11

Old focused tests:
✖ shared-map-link update reaches returning WebGL shells (136.792615ms)
✖ shared-map-link update reaches returning Canvas shells (50.455416ms)
ℹ tests 2
ℹ pass 0
ℹ fail 2
✖ shared-map-link update reaches returning WebGL shells (136.792615ms)
  AssertionError [ERR_ASSERTION]: a returning online visit must serve the new shared-link application bytes
✖ shared-map-link update reaches returning Canvas shells (50.455416ms)
  AssertionError [ERR_ASSERTION]: a returning online visit must serve the new shared-link application bytes

Candidate 99 worker tests:
ℹ tests 99
ℹ suites 0
ℹ pass 99
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 1808.805325

Candidate affected suites on repeat:
ℹ tests 276
ℹ suites 0
ℹ pass 275
ℹ fail 0
ℹ cancelled 0
ℹ skipped 1
ℹ todo 0
ℹ duration_ms 11084.921058

Candidate packaged browser:
PASS: packaged project URL recovers missing MapLibre CSS into usable Canvas and fails closed for missing PMTiles
```
