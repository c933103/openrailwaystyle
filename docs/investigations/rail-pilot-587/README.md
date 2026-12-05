# Tokyo railway pilot browser evidence

These files record the exact candidate `eac652ad7aa852ef391da6dee3fd73186d541ba4`
for [PR #589](https://github.com/c933103/openrailwaystyle/pull/589).
The local site used the two archived composites and a real range-capable HTTP
server. Chromium used the existing guarded test harness. Public ORM traffic
was blocked, other map providers supplied local fixture responses, and mobile
runs used a 390×844 touch viewport. Desktop runs used 1024×768. The WebGL run
used SwiftShader. The Canvas run forced the normal no-WebGL application path.

[Fixture comparison and failure exercises](fixture.json) and
[geographic interaction measurements](geographic.json) give the cold and
full-interaction partial-response counts, body lengths, inspected OSM
identities and drawn station track counts for each renderer and viewport.
Fields named `flat` identify Canvas. Under `baseline`, the browser's existing
XYZ URL is served inside the test harness using the exact same synthetic tile
bytes. The `orm` field counts blocked or attempted unexpected public traffic.

Reproduce with `npm run build`, `node scripts/check-rail-pilot-browser.mjs`
and `node scripts/check-rail-pilot-browser.mjs --geographic --capture` after
staging the [candidate data](https://github.com/c933103/openrailwaystyle/tree/eac652ad7aa852ef391da6dee3fd73186d541ba4/pilot-data/tokyo).
The PNGs were recorded after the two More Detail button interactions. The
measurements use a separate cold run. The cold tally ends at the first rendered
count badge and excludes JSON, other app assets and protocol overhead.
The map can still have requests in flight when a context is closed after the
boundary pan. Full-interaction request totals can vary with timing.

[WebGL desktop](webgl-desktop.png) · [Canvas desktop](canvas-desktop.png) ·
[WebGL mobile](webgl-mobile.png) · [Canvas mobile](canvas-mobile.png).

Rail geography © OpenStreetMap contributors under ODbL 1.0. Attribution,
input hashes, builder commands and resource measurements are in the
[candidate documentation](https://github.com/c933103/openrailwaystyle/blob/eac652ad7aa852ef391da6dee3fd73186d541ba4/docs/rail-pilot.md).
