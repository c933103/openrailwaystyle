# Pinned Firefox follow-through

Firefox 157.0/Playwright 1555 with WebGL disabled. One paired repeated-drag native-loopback fixture comparison, same unchanged decoder budget, browser activity tracked only by socket lifecycle and paint counters. Old/new **54,396 → 16,454** return-phase geometry dispatches; equivalent **82,365** new bytes, closed held socket before release, and 80 matching pixels. Chromium results are separate. 

To reproduce, copy the attached .mjs to scripts/ in a built checkout of each exact revision from the parent README, set FIREFOX_EXECUTABLE and isolated HOME/TMPDIR/XDG_CONFIG_HOME/XDG_DATA_HOME/XDG_RUNTIME_DIR, plus ATLAS_PAN_RAPID=1 ATLAS_PAN_RENDERER=canvas ATLAS_FIXTURE_DENSITY=dense CANVAS_TEST_BUDGET=65536. Run as node scripts/check-dense-native-firefox-decode.mjs. Stock exact-app Canvas entry and vector checks pass; stock staged Firefox service-worker offline paint passes after constructing the real locked Google loader bundle (package 2.1.3), not after substituting a stub. Only loopback is used for this native provider stress fixture; no live tile benchmark. 

Raw archive SHA-256: 85b5318e4a6d1b82d6e3eba9fbd1e29b14da6f9ae267af78a8f90b324af114c8.