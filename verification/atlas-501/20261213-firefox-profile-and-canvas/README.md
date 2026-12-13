# Railway Atlas #501: Firefox profile startup and no-WebGL check

Source: `791e42819759bd9a99d35e5b1b27a492ba202f03`, tree `630dd6d7ca3a79fe25c269416397a54be4bbc3d7`, asset token `20261212-canvas-station-script-2`. Linux Firefox 157.0 (Playwright revision 1555), Node 24.24.0. Use the locked repo dependencies, the pinned Firefox, and rebuild the site from the source commit. The checks run on a loopback origin with fixture data, not the public deployment or provider tiles.

## Environment correction

A blank Playwright startup failed before loading any site with Firefox’s “Could not find profile folder.” The already-writable explicit Playwright profile was insufficient. A writable `TMPDIR` or `HOME` alone did not repair it. Pointing both `XDG_CONFIG_HOME` and `XDG_CACHE_HOME` to fresh writable directories let the same Firefox binary connect to Playwright and report version 157.0. Omit either from a working isolated environment and the original launch error returns. The correction does not relax sandbox or browser settings, modify the site, or use an existing personal profile. The underlying denied directory operation was not traced.

## Reproduce

From the named Atlas checkout after installing locked dependencies, build with:

```sh
GITHUB_SHA=791e42819759bd9a99d35e5b1b27a492ba202f03 GITHUB_REPOSITORY=c933103/openrailwaystyle npm run build
```

Set `PLAYWRIGHT_BROWSERS_PATH` to the installation parent of the pinned Firefox if needed. Use the evidence folder’s wrapper from the checkout root:

```sh
bash /path/to/firefox-writable-xdg.sh scripts/check-flat-entry-firefox.mjs
bash /path/to/firefox-writable-xdg.sh scripts/check-flat-entry-firefox.mjs --startup-fallback
bash /path/to/firefox-writable-xdg.sh scripts/check-flat-entry-firefox.mjs --canvas-desktop-parity
bash /path/to/firefox-writable-xdg.sh scripts/check-flat-basemaps-firefox-browser.mjs
bash /path/to/firefox-writable-xdg.sh scripts/check-flat-offline-firefox.mjs
```

`exact-*.log` are results of those commands on freshly generated deployment assets. The startup fixture deliberately emits two generic Error lines when injecting the two renderer asset faults; the gate’s terminal assertion and exit code distinguish that expected signal from a test failure.

These tests cover observable Canvas output and interactions, the visible preference, an actual service-worker offline reload after disabling the origin, and injected startup failures. Historical mapping uses a synthetic response, so test success says nothing about the operator’s present coverage, licences, or service. This is not Firefox/Safari acceptance across all devices, a field evaluation with real providers, or a new production deployment. Keep #501 open for the remainder of the parity matrix.
