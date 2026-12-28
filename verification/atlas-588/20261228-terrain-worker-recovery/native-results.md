# Terrain decode and retry qualification, 2026-12-28

Candidate source: diagnostic commit d0da1514179bc4a131596df798bdd8f1a6e568ac, parent exact PR 705 source 4b15ceca1534030fc95d56211d262fe8d8ec9376. Test-only revision 6e56a6a8429aa3e819a9e048dc5144f7b8bc6348. Native engine run: https://github.com/c933103/openrailwaystyle/actions/runs/52230004588. The attached archive contains all three original GitHub artifact ZIPs and their SHA-256 values, not recompressed image files.

All six Canvas cases: 1080 railway pixels before optional script, zero DEM requests before enable/release, 24 real loopback DEM requests after enable or 503 recovery. Chromium 4911, Firefox 5182, WebKit 3224 contour pixels after recovery; 65536 decoded elevations per case, zero numeric differences (393216 samples total); zero page errors after context close. 503: two actual network requests preserving asset pin; initial disabled: no script request. WebKit used 21 main-thread RPCs each; others zero. Outcome from original JSON and screenshots verified independently, no public data provider traffic. Local Chromium WebGL diagnostic separately produced 13603 contours in both scenarios, zero numeric differences.

Integration head 2e56e9d75a7862fd111e724ef5f91e845703a463 carries exact qualified fallback and retry, version string/cache bump and recurring cross-engine regression test. Exact new head requires fresh review/CI; no merge or live deployment claimed.

Parent: previous R baseline/first WebKit failure and direct DEM experiment. Issue https://github.com/c933103/openrailwaystyle/issues/588#issuecomment-8140116649.
