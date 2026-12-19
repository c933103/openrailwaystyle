# Polar satellite retry — regression evidence

Code under test: f79665a0fc111b118cf71726599daf99c03f1625 (PR #650, part of #588). Parent: e9e90069b800ddc75d7ff80c47a35fb4a0bd045e. Node v24.24.0.

* `old-check.log`: apply only the new test to the unmodified parent. Eight regression cases fail and five terminal-fallback controls pass.
* `expanded-rerun.log`: `node --test tests/polar-{base-retry,satellite,satellite-retry,depth,projection}.test.mjs tests/polar.test.mjs` with the candidate, 52 pass. This is not WebGL pixel proof.
* `verify-satellite-recovery.mjs`: separate development replay against old/new bundles, not counted as passed. This host had no usable Chromium executable; Firefox 144 timed out at launch. The hosted browser script is part of the PR and is the tested integration path.

Original public/synthetic fixture backup: 3512385e7aff21ee7ef09f677bdd9a951e3e0193. Images in the independent replay are synthetic; do not target live imagery servers with failure injections.
