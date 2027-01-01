# Energy overlay camera budget acceptance

`node scripts/check-energy-viewport-browser.mjs` measures cold energy-data
response bodies requested by the pinned MapLibre renderer. It uses the production
energy sources, layers, mode-visibility rules and `createEnergyNetworkProtocol`.
All other providers are replaced by fixtures. This is an isolated overlay demand
check, not a full-app frame-rate, terrain-mesh or worldwide coverage measurement.

Each sample creates a fresh browser context, renderer and protocol cache. Desktop
1365×900/DPR 1 and phone 412×915/DPR 2.625 views exercise zooms 5, 7.75, 8, 11.75,
12, 14, 16, 19.75 and 20, covering tier boundaries, zoom 14 overscaling and
the start of the equipment source. Each zoom
has north-up, rotated, pitched Mercator and pitched globe cases, including 60°
and 80° pitch. The latter applies the application's high-pitch LOD constants;
the cached-tile limit also matches the app. Camera centres cycle through the
Equator, Nuuk latitude and the dateline. Two additional cold non-Power controls
must issue no energy protocol or HTTP requests.

The default data is a synthetic point-and-area fixture encoded by the real tile
and bundle builders. Each tier spans two minimum-zoom tiles around its camera
centres, including near-field ground requested at high pitch when the centre
would require a tile below that source tier’s minimum zoom. Each active fixture sample must draw red electricity pixels in the actual
WebGL framebuffer, read during a render event; inactive fixtures must draw none.
Feature-query counts remain diagnostic because high-pitch picking can return
zero even when geometry is visibly drawn.
The renderer's requested protocol coordinates and every delivered energy HTTP
body are retained in `browser-review/energy-viewport-budget.json`. Metadata is
included, compressed bundle bodies are counted in full, and repeated responses
are counted again. HTTP headers, fonts and other map datasets are outside this
energy-overlay budget. A missing file, failed response, renderer error, absent
request evidence, changed camera or total of **350,000 bytes or greater** fails.
No feature is discarded to satisfy the threshold.

The prior `measure-energy-network.mjs` report computes a conservative north-up
flat window from unique bundle sizes. At zoom 20 it also charges the worst
detail window and its full index, counting the shared manifest once. Those
two maxima might occur at different locations. This is an upper bound on
the specified flat window, including both sources. It cannot establish rotated/pitched/globe
request counts, nor repeated reads after the protocol's 24-bundle cache evicts
an entry. The browser report records those requests directly instead of treating
a per-file limit or an index of unique files as a viewport total.

For an already-built local candidate, run the same guarded check with
`ENERGY_NETWORK_CANDIDATE=/absolute/path/to/candidate`. Its manifest, index and
bundle structure are validated first; requested bodies come only from that
local directory. Each populated tier also adds six camera views centred on an
actual tile from its largest compressed bundle. The north-up hotspot must fetch
that bundle, so empty geographic samples cannot certify metadata alone. Their
SHA-256 identities remain in the report. Sparse candidate
views may legitimately have no rendered features, but must still supply cold
manifest/index request evidence. This option neither acquires data nor publishes
it. Run the existing complete-source and current-selection-filter gates as well.

A passing fixture report verifies the harness and protocol; a passing local
candidate report verifies only these sampled cameras and their recorded bytes.
Both explicitly retain `worldwideBudgetVerified: false`. Fresh complete world
data, geographic coverage and additional worst-case views remain necessary
before the project's worldwide 350 KB viewport goal can be claimed.

## Optional local civil grid reader

The global bundle index alone can exceed a cold view's budget. The offline
builder writes a sparse directory, compact drawing tiles and the original tiles
to a seekable file. It takes a validated schema 4 energy candidate with current
selection filters. It leaves that directory and its GeoJSON export intact.
The hosting decision in [#265](https://github.com/c933103/openrailwaystyle/issues/265)
remains open. This experiment has no public endpoint or production switch.

Run the builder from the repository root. Omit the second argument to measure
without keeping the output. To exercise the browser, use a new prefix outside
the app and the existing local preview server.

```sh
node scripts/energy-views/build.mjs /absolute/candidate /absolute/scratch/grid
ENERGY_NETWORK_CANDIDATE=/absolute/candidate \
  ENERGY_VIEW_PACK=/absolute/scratch/grid \
  node scripts/check-energy-viewport-browser.mjs
```

The files are `grid.json` and `grid.pack`. A failed build can leave a partial
file. The local browser check verifies the source manifest, ordered stream of
tile coordinates and uncompressed bytes, pack length and SHA-256 before
serving any ranges. It uses the existing Power style and cameras with the
staged reader, and writes `browser-review/energy-views-budget.json`.
The ordinary candidate and synthetic checks retain their own protocol.

* Each tile lookup reads only its directory path. A page covers two zoom
  steps and costs at most 706 bytes. The first 8,192 bytes of a block
  authenticate every following range. Only complete verified ranges enter
  the bounded cache, so repeating a tile request after corruption can reuse
  the unaffected ranges.
* The builder sweeps every north-up 8 by 6 window, including date line
  wraps. It adds a full allowance for directory pages, the manifest and
  one whole response retry. The equipment estimate also includes the
  worst detail window. A total of 350,000 bytes fails. The browser counts
  actual response bodies, including repeats. Additional failures, larger
  windows and other camera paths need their own observations.
* Painting keeps every feature and style value. Overview and context
  geometry use display precision. Detail and equipment keep full tile
  coordinates. An `atlas_energy_view` property identifies a drawing record
  by manifest digest, tile coordinate and row. Call `reader.inspect` with
  that value for its original geometry and attributes. A stale generation
  must fail. This extra read follows selection and is measured separately.
* Approval still requires coverage, inspection, renderer and hosting checks.
  Neither report changes `worldwideBudgetVerified` or the release policy.
