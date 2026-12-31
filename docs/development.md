# Development and deployment

[Documentation index](README.md) · [Project overview](../README.md)

## Prerequisites

Use npm, Git, Python 3 and pip with a supported Node.js release. CI tracks the
latest patched Node.js 26 release and rejects anything below 26.12.1. Use that
line to reproduce CI. Local development also supports Node.js 22.23.4 or newer
in 22.x, Node.js 24.22.1 or newer in 24.x, and Node.js 26.12.1 or newer, as
specified by `package.json`. A newer major accepted by the package engine range
is not a claim that CI has tested that major.

The package engine range and `engine-strict=true` in `.npmrc` reject unsupported
runtimes during installation. Keep lifecycle scripts disabled with
`npm ci --ignore-scripts`, as in CI. The commands below use a POSIX shell.
The map works in WebGL or Canvas 2D; remote tiles are not bundled for offline use.

## Build the application

```sh
git clone https://github.com/c933103/openrailwaystyle.git
cd openrailwaystyle
npm ci --ignore-scripts
npm run build
npm test
```

Run the remaining commands from the repository root. The build generates the
style and browser bundle; load the published data before starting the map.

## Load published map data

These steps mirror the assembly in [site.yml](../.github/workflows/site.yml).
They use published snapshots and do not run a new Overpass extraction. Snapshot
branches must already exist in the source repository; the commands below use
this project's published data even when developing a new fork.

```sh
snapshot_dir=$(mktemp -d)
git clone --depth 1 --single-branch --branch rail-data https://github.com/c933103/openrailwaystyle.git "$snapshot_dir/rail-data"
git clone --depth 1 --single-branch --branch street-data https://github.com/c933103/openrailwaystyle.git "$snapshot_dir/street-data"
git clone --depth 1 --single-branch --branch crossing-data https://github.com/c933103/openrailwaystyle.git "$snapshot_dir/crossing-data"

mkdir -p styles/data
cp "$snapshot_dir/rail-data/manifest.json" styles/data/
cat "$snapshot_dir"/rail-data/lifecycle.pmtiles.part-* > "$snapshot_dir/lifecycle.pmtiles"
python3 -m venv "$snapshot_dir/venv"
"$snapshot_dir/venv/bin/pip" install pmtiles==3.8.1
"$snapshot_dir/venv/bin/python" scripts/unpack-snapshot.py "$snapshot_dir/lifecycle.pmtiles"
node scripts/build-overview-tiles.mjs

if [ -f "$snapshot_dir/rail-data/loading-gauge.json" ]; then
  cp "$snapshot_dir/rail-data/loading-gauge.json" styles/data/
fi
if [ -d "$snapshot_dir/rail-data/speed-tags" ]; then
  cp -R "$snapshot_dir/rail-data/speed-tags" styles/data/
fi
node scripts/build-shared-speeds.mjs styles/data
if [ -d "$snapshot_dir/rail-data/stage-gauges" ]; then
  cp -R "$snapshot_dir/rail-data/stage-gauges" styles/data/
fi
if [ -d "$snapshot_dir/rail-data/control-tags" ]; then
  cp -R "$snapshot_dir/rail-data/control-tags" styles/data/
fi
if [ -d "$snapshot_dir/rail-data/polar" ]; then
  cp -R "$snapshot_dir/rail-data/polar" styles/data/
fi

# Optional axle-load lookup; no new extraction is needed.
if git ls-remote --exit-code --heads https://github.com/c933103/openrailwaystyle.git axle-data; then
  git clone --depth 1 --single-branch --branch axle-data https://github.com/c933103/openrailwaystyle.git "$snapshot_dir/axle-data"
  cp "$snapshot_dir/axle-data/axle-load.json" styles/data/
fi

mkdir -p styles/data/street-running
cp -R "$snapshot_dir/street-data/12" "$snapshot_dir/street-data/index.json" "$snapshot_dir/street-data/manifest.json" "$snapshot_dir/street-data/street-running.geojson.gz" styles/data/street-running/

mkdir -p styles/data/level-crossings
cp -R "$snapshot_dir/crossing-data/5" "$snapshot_dir/crossing-data/9" "$snapshot_dir/crossing-data/index.json" "$snapshot_dir/crossing-data/manifest.json" styles/data/level-crossings/

# Optional historic areas; without them the planning context shows none.
mkdir -p styles/data/heritage
if git ls-remote --exit-code --heads https://github.com/c933103/openrailwaystyle.git heritage-data; then
  git clone --depth 1 --single-branch --branch heritage-data https://github.com/c933103/openrailwaystyle.git "$snapshot_dir/heritage-data"
  cp -R "$snapshot_dir"/heritage-data/* styles/data/heritage/
else
  echo '{"tiles":[]}' > styles/data/heritage/index.json
fi
```

For the facility overlays, load the validated `traction-data` snapshot as well:

```sh
git clone --depth 1 --single-branch --branch traction-data https://github.com/c933103/openrailwaystyle.git "$snapshot_dir/traction-data"
mkdir -p styles/data/traction
cp -R "$snapshot_dir/traction-data/power" "$snapshot_dir/traction-data/signals" styles/data/traction/
```

The temporary directory holds downloaded archives and a Python virtual environment;
keep it until assembly finishes. Published data and generated vendor files are
not source changes to commit. For extraction, refresh and publication details,
see [data maintenance](data-maintenance.md).

## Preview locally

```sh
node scripts/serve.mjs
```

Open [http://localhost:4173](http://localhost:4173). The local server serves
`styles/` on loopback only; production remains a static site without an application
backend. Directory URLs ending in `/` use `index.html`. Missing/unreadable files
and non-file paths return 404. If a file read fails after a response starts, that
response is closed and the preview remains available for subsequent requests.
Byte-range responses for archive assets remain supported.

After `npm run build`, use `node scripts/serve.mjs --packaged` to test the
startup files used by Pages. Restart the server after editing them. It bundles
the application, removes whitespace from the style JSON and marks the HTML
in memory. The ordinary preview keeps native modules for debugging.

The site workflow runs `scripts/package-startup.mjs` after checking the
generated style and staging search data. It copies only `app.mjs`,
`world.style.json` and `index.html` into the site artifact. Keep the source
version pins in sync, including the preload URLs. The worker uses the HTML
marker to cache the bundle and the lazy imagery regions module. Unmarked
pages still require the full native module list for offline startup.

On a return visit, the service worker allows 20 seconds to read the page
and the required files for an update. If a read stalls, the worker stops
the outstanding requests and serves the last complete version when available.
Initial installation and background WebGL caching each allow 60 seconds
for downloads. An interrupted update cannot publish late responses. The
worker tests simulate stalled headers, partial bodies and cancelled visits.

## Source layout and generated files

| Path | Purpose |
| --- | --- |
| `styles/index.html`, `styles/app.mjs`, `styles/app.css` | Application page, controls and presentation |
| `styles/map-model.mjs` | Map semantics and shared display rules |
| `styles/legend-ui.mjs`, `styles/status-ui.mjs`, `styles/feature-inspector.mjs` | Legend rendering, source-status diagnostics and feature-category inspector rendering; application state is supplied explicitly |
| `scripts/build-style.mjs`, `scripts/style/compose-style.mjs` | Generates station data and composes the atlas-owned rendering stack |
| `scripts/style/sources/`, `scripts/style/layers/` | Provider definitions and cartographic modules |
| `scripts/style/source-contract.mjs`, `styles/layer-semantics.mjs` | Consumed source schema and semantic visibility/localization controls |
| `styles/world.style.json`, `styles/major-stations.geojson` | Generated style and curated station labels, committed and checked for reproducibility |
| `styles/tile-labels.mjs`, `styles/han-region.mjs` | Label selection and geographic name rules |
| `styles/track-count.mjs`, `styles/track-tiles.mjs` | Track grouping and tile loading |
| `scripts/` | Build tools, data preparation, preview server and browser-check entrypoints |
| `scripts/diagnostics/`, `scripts/checks/` | Internal diagnostic and acceptance helpers; original top-level paths re-export their public functions |
| `scripts/extract/` | Extract parsing and selection libraries; stable top-level re-exports preserve builder imports |
| `scripts/overpass/` | Augmented-diff conversion, error classification and provider-pause libraries; top-level imports stay compatible and scheduler triggers cover both paths |
| `tests/` | Automated tests |
| `.github/workflows/` | Validation, Pages deployment and snapshot maintenance |

For worldwide style changes, edit the relevant layer/source modules and the explicit composition, run
`npm run build`, and commit the resulting `styles/world.style.json` with the
source changes. The build also creates the browser localization bundle and
copies the pinned contour library with its licence into `styles/vendor/`;
generated vendor files are not committed.

## Validation

For application changes, the main local checks are:

```sh
npm run build
git diff --exit-code -- styles/world.style.json
npm test
node --check styles/app.mjs
```

The reproducibility check expects an up-to-date committed style; while developing
a style change, inspect and include the generated diff before expecting it to pass.

For rendering changes, run fixture-safe browser checks against the
locally served site. CI uses synthetic responses for every external map
provider and the real MapLibre renderer. The shared browser harness blocks
unmocked network requests before egress, including later fixture handlers
that try `route.continue()` or `route.fetch()`. Service workers and WebSockets
are blocked; HTTP redirects are rejected rather than followed. Only loopback
HTTP and the explicitly selected first-party deployment path may be fetched.
Bodyless loopback GET/HEAD reads retry one exact transport reset after 250 ms,
with both attempts recorded in the check output. Exhaustion still fails the
request; HTTP errors, redirects, timeouts, closed contexts and deployment reads
are never retried. Every successful read still supplies actual server bytes.
The old external tile cache is not used by the harness or CI:

```sh
npx playwright install --with-deps chromium
node scripts/check-orm-fixture-browser.mjs
node scripts/check-rail-snapshot-browser.mjs
node scripts/check-rail-reference-browser.mjs
node scripts/check-platform-browser.mjs
node scripts/check-platform-stations-browser.mjs
node scripts/check-infrastructure-browser.mjs
node scripts/check-signal-power-browser.mjs
node scripts/check-globe-browser.mjs
node scripts/check-polar-browser.mjs
node scripts/check-polar-parity-browser.mjs
node scripts/check-terrain-deadlines-browser.mjs
```

The rail snapshot check serves a synthetic Atlas release and blocks the
public railway provider. Both mobile renderers must draw and inspect a
station and track, with zero public tile requests. A separate WebGL run
starts with both sources unavailable and restores only Atlas. The localized
station, tracks and complete count must return without panning or reloading.
The ORM fixture checks the alternate path when Atlas data cannot be loaded.

The signal and power fixture checks the startup selector, then waits for
MapLibre to stop moving and report both the style and viewport tiles loaded.
It repeats that readiness check after a mode change or camera jump, under the
existing page deadline of 60 seconds. A responsive page can still be loading a
new zoom's sources. Once settled, each required layer still has 20 seconds
to return rendered features. A stalled renderer, a settled but empty layer,
a paint mismatch or a browser error fails the check. The 60-minute CI group
limit, fixture isolation and desktop and mobile assertions all apply.

The fixture test verifies city-centred Infrastructure railway-line rendering near
Wuhan at zoom levels 6, 7 and 8 with **synthetic**, provider-shaped vector tiles,
including a negative control with decoded geometry filtered out of the active layer.
The same diagnostic runs in the self-hosted geographic audit and distinguishes
missing provider geometry from loaded lines that fail to render. Platform,
signal and power tests also use generated geometry. Bathymetry uses a generated
PMTiles ocean/island mask and a Terrarium shallow-shelf/deep-basin PNG, exercising
the real archive client, DEM worker and depth worker. Latin labels use a local
DejaVu fixture; the packaged CJK fonts are still tested as real first-party bytes.
World-frequency tests retain the assembled OSM service data and only replace
external providers, so the Hong Kong positive rendering assertion remains intact. Post-deployment Chromium
checks use the same synthetic railway fixture against the published page. They
test rendering integration, **not real-world railway geometry or live tile
availability**, which must be assessed separately.

The [Paris Service geometry acceptance](service-paris-acceptance.md) runs two
fixture-only gates against the current production renderer and line layer. They
preserve pinned OSM positives and reject both synthetic and authentic archived
Normandy timetable geometry across all 28 profiles. The original archives and
source dates stay unchanged; publication metadata uses the current safe URL and
lineage projection. These gates do not certify live geographic coverage.

Service-worker installation/upgrade tests in `tests/sw-install.test.mjs` and
`tests/startup*.test.mjs` execute the actual old/new worker sources with synthetic
fetch/cache implementations. The browser matrix has always blocked registered
service workers; its Cache Storage/Web Crypto upgrade checks and PWA guidance
checks retain that scope. Dedicated map workers run normally under the guarded
browser context, with an explicit worker-egress regression. This is not a claim
of native browser service-worker network-interception coverage.

The matrix's Node preparation reads local snapshots/fixtures. Playwright's
Node-side route fetches share the same pre-request guard. Outside that matrix,
the single live station-search probe runs only on production events. Pull
requests execute the actual checker with synthetic positive and negative
fetch/CORS fixtures instead. The live probe and actual deployed-byte
verification reject redirects before following them. Package installation,
GitHub snapshot reads and first-party deployment reads remain real network work;
the whole deployment workflow is not an offline sandbox.

When Pages builds station search packs from a matched worldwide sidecar, it
stages one bounded generation descriptor in the same HTML that loads the app.
There is still no search-data fetch at startup. A submitted positive query can
read the generation-specific directory and range directly, without fetching
the manifest first. Legacy shells without a descriptor still use the manifest.
An expired generation or cached index miss revalidates the manifest once within
the original query deadline; malformed or misranged content is still rejected.
The station list starts with eight railway results. More pages reuse matches
already returned by that query, without fetching another range or provider
response. The client retains up to 32 ranked Atlas matches, in addition to
provider matches, and asks for a narrower query when further local matches
were left out.

Station search joins only the current typed OSM object and version.
The build reads [current names](https://wiki.openstreetmap.org/wiki/Names)
from `name`, `alt_name`, `official_name`, `short_name`, `loc_name`, `reg_name`,
`nat_name` and `int_name` and their supported language variants. Only the
alternative fields are split into [semicolon lists](https://wiki.openstreetmap.org/wiki/Semi-colon_value_separator).
These matches do not supply identity evidence or override map labels.
An older sidecar can supply fewer spellings until rebuilt.

Full names outrank partial matches. Within each group the main names
come first, with literal spelling ahead of plain Latin fallback within
each class. Keep all preceding primary and accent postings when a common
prefix is too large for the single 96 KiB range. Where possible, a full
alternative spelling then uses one narrower range with all matching
original rows. A broad prefix with no ordinary range can still offer
exact names, including two- and three-code-point names. Both cases
retain the incomplete-coverage warning and the original decoding limits.

Canvas overview station labels give curated hubs first placement. Only a
current-language curated name with a placed text box suppresses provider
overview labels for the same typed OSM ID or a declared typed alias in the same
wrapped world copy. An unavailable name, pending font, clipped label or blocked
placement cannot suppress provider text. Station markers and nonstation labels
are unchanged.

The broader geographic regression tests previously run in CI (Japan–Korea
lines, worldwide layer and station density, real context features and
infrastructure) are still available, but now require independently hosted
OpenRailwayMap-compatible data. Set
`ATLAS_TEST_ORM_URL=http://127.0.0.1:4174/` (your own server) before
invoking `check-map-browser.mjs`, `check-major-stations-browser.mjs`,
`check-context-browser.mjs` or `check-planning-browser.mjs`. They are
**not** a substitute for the fixture-safe public CI checks. Other external
providers remain blocked in these audits too; supply local fixture routes for
any additional data they need. No option re-enables public provider egress. Screenshots are
written to `browser-review/`. For the published provider conditions and
remaining uncertainties see [external services](external-services.md).

`tests/context.test.mjs` covers category distinctions, area coverage, rail
placement priority, proximity/deduplication and settings. The separate
`node scripts/check-search-api.mjs` probes the public station-search API and CORS;
CI treats its external-service failure as non-blocking.

The self-hosted station-density audit shares successful responses between its
before/after maps so both compare byte-identical inputs. Its in-memory replay
cache coalesces concurrent requests by validated local target, retaining only
HTTP 200, 204 and 206 responses. HTTP failures and fetch/body rejections are
removed before the next application attempt, allowing a recovered local server
to answer. Every cache miss still uses the loopback-only, no-redirect transport;
TileJSON validation and all density/readiness assertions remain unchanged. No
synthetic empty tile replaces a failure. Before each paired density measurement,
both pages reset their station sources through MapLibre's public source setters.
If either side encounters a failed station response or source/protocol error,
including page-local errors after a successful transport, both counts are
discarded and logged in the separate density-invalidated JSON artifact, both pages reset
again, and the pair is measured once more. Each reset must confirm source-data
invalidation; a no-op or failed setter cannot reuse retained tiles. A second
failed attempt fails the audit rather than accepting unequal inputs. Recovery
never erases evidence that the other page saw a missing tile. Each viewport gets
a fresh cache, so changed fixtures are reread on the next comparison. The legacy
disk cache is still unused. `tests/browser-response-cache.test.mjs` covers
recovery, replay and the current local-only boundary with controlled responses.
`tests/station-density-comparison.test.mjs` covers paired invalidation and the
pinned MapLibre source/tile-manager reset path without WebGL or geographic data.

For documentation-only changes, check relative links, heading anchors, command
accuracy and `git diff --check`; no new application tests are needed.

## GitHub Pages

The workflow [site.yml](../.github/workflows/site.yml) builds and validates the
style before publishing `styles/`. In a new fork:

1. Enable Actions if GitHub has disabled inherited workflows.
2. Set **Settings → Pages → Build and deployment → Source → GitHub Actions**.
3. Ensure complete `rail-data` and `street-data` snapshots have been published in
   the fork; see the [data workflows](data-maintenance.md). The site workflow
   waits for these branches and fails if they remain unavailable.
4. Run **Validate and deploy world railway map** if the initial push occurred
   before Pages was enabled.

Before saving the site, `scripts/check-site-size.mjs` measures `styles/` and
writes its size, with a row per `data/<dataset>` directory, to the step
summary. GitHub Pages publishes at most 1 GB, so the check warns above 750 MiB
and fails above 900 MiB, leaving room for what the deploy job adds. A failure
means a dataset must move out of the site (for example to a release asset)
or shrink; the levels are not raised.

Deployment runs from `main` after validation, not from pull requests. URLs are
relative so the repository subpath works. The workflow uploads a reviewable site
artifact and browser screenshots, verifies deployed vector-tile bytes, and runs
browser checks against the published map.

### Custom domain

The canonical Railway Atlas URL is [https://10671435.xyz/](https://10671435.xyz/).
The GitHub Pages custom domain has been configured as `10671435.xyz`
in this repository's Pages settings (owner-confirmed 2026-11-13).
The Pages artifact contains the contents of `styles/`, so
`styles/index.html` is served at the domain root. Keep application
assets, the manifest and service worker relative; no `/styles/`
redirect or repository-path prefix is needed.

The repository setting alone does not verify public DNS, a valid TLS
certificate, HTTP-to-HTTPS redirection, or that the deployed HTML belongs
to Railway Atlas. Check those separately before merging changes that
publish canonical URLs. See GitHub's
[custom-domain instructions](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site)
and [HTTPS guidance](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https).
The workflow uses the Pages deployment's reported URL for published tile
and browser checks.

An Actions deployment uses the repository's Pages custom-domain setting;
a `CNAME` file in the artifact does not configure it. The station-search
probe sends the origin of `MAP_BASE_URL` and checks that the search API
permits it. The default is `https://10671435.xyz/`; override
`MAP_BASE_URL` for a fork or preview deployment.

## Controls painter diagnostic sampling

The fixture-only painter A/B diagnostic retains its single natural transition,
60-second settlement/capture bound, 12-minute experiment deadline, and seven
nonempty exact RGBA comparisons. It does not retry a failed transition. Its raw
natural per-frame trace and final dispatch sequence remain in the artifact.

Terrain textures are cached per tile in the pinned MapLibre renderer. A cached
tile is composited without calling the layer painter again, so the last natural
frame's physical layer-call count is not a comparable input across fresh browser
processes. The offline actual-source regression reproduces 360 versus 144 layer
calls with the guard disabled in both arms and identical ordered tile composites.
This establishes a cache-state confound, not the historical cause of any particular
failure. An existing failed artifact remains a failed measurement.

The independent terrain pixel case now schedules a renderer frame only after
all source tiles requested by the preceding frame have completed loading and
worker decoding. Pending callbacks are recorded and deferred until a normal
source-data event schedules another frame. This isolated fixture barrier changes
arrival/render interleaving; it does not change the original application controls
transition, source responses, worker concurrency, cache entries, fingerprints or
the renderer. No polling timer, redraw, retry or cache invalidation is added.

The [PR232 arrival analysis](https://github.com/c933103/openrailwaystyle/blob/74a135663a96c07397adaaaa9e1eb6b98e2e77c0/docs/investigations/controls-terrain-arrivals-20261016.md)
replays the actual failed artifact's newly visible DEM IDs through the pinned
terrain manager and painter. They reproduce the exact 360/234 dispatch and
zero/seven retained-cache identities with either guard setting. This supplies
a concrete confound for that artifact; it does not make its failed gate pass.
The new source-batched experiment is a separately identified measurement.

Every actual terrain frame must receive identical complete source batches in
both arms. The comparison additionally requires equal per-frame terrain
preparation inputs, cache populations, ordered layer/coordinate dispatch and
resulting cache state. Deferred callback counts and partial arrival order are
retained as diagnostics; they are not renderer invocations. Missing, failed or
truncated batch evidence fails. A guard-caused cache eviction or equal-count
coordinate substitution still fails, even if the final image is unchanged.

After natural terrain settlement, the checker records two explicit samples:
one synchronous public `map.redraw()` with all currently renderable terrain
texture slots invalidated, then one warm redraw with every slot verified cached.
It requires one complete frame each, unchanged settled tile/source/layer identity,
all ordered fixture layers for every cold tile, and no repeated layer work warm.
The original natural ordered-dispatch equality remains mandatory. The probe also
records each terrain frame's pre/post preparation and post-render cache population,
source/tile/layer identities and coordinate-bearing dispatch records. The final
natural frame's prepared and resulting cache populations, identities and detailed
dispatch must match across arms; missing/truncated evidence fails. A legitimate
timing-dependent mismatch remains an explicit failure for investigation, never
an automatically accepted explanation. Cold/warm redraws cannot waive it.

Natural, cold and warm pixels must be byte-identical within each arm. Both arms
must also have exactly equal cold and warm identities, dispatch sequences and pixels;
there is no deduplication, tolerance, skipped case, or relaxed output equality.
The cache operations occur only in the synthetic pixel diagnostic, never the app.

`tests/controls-painter-terrain.test.mjs` executes the actual pinned painter,
render-to-texture, pool, terrain-composition and public redraw methods with
synthetic GPU resources. It covers cache histories, missing/reordered layers,
missing tiles, visible-mask defects and failed sampling boundaries. This is CPU
control-flow/coverage evidence, not a WebGL pixel or timing claim. The hosted
fixture-only diagnostic remains required for the final patch.

## Served code version

Expand the map's bottom-right information button to see the executing asset build and a link to its source commit. The compact attribution control preserves the user's open/closed preference, including on Carto; it does not force that background's attribution open. See the [current control implementation](https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/app.mjs#L704-L711) and [unresolved attribution requirements](external-services.md#remaining-issues-not-resolved-by-this-change). The commit and its repository URL are embedded into the existing cached label-code bundle by `scripts/build-browser.mjs` from CI's `GITHUB_SHA`, `GITHUB_REPOSITORY` and `GITHUB_SERVER_URL`; they are not fetched from the latest branch head. Fork builds link to their own repository. An older cached page therefore reports its own build. A mixed cached bundle reports both asset versions. Local builds without `GITHUB_SHA` say “Development build”; a commit supplied without a repository is shown without a link.

## MapLibre runtime maintenance

The version-5 runtime includes a reproducible upstream attribution fix. See the
[backport provenance, hashes and offline recovery contract](maplibre-backport.md)
before changing its dependency or browser asset pins.

## Independent mainline browser-check deadlines

The mainline geometry check retains every profile, projection, zoom, exact chain,
painted-pixel, camera and live-outage assertion. Browser evaluations have a
30-second **Node-side** deadline, including the render-event/pixel wait, so a
stalled renderer cannot prevent its own timeout. Diagnostics and screenshots are
bounded to five seconds; unavailable diagnostics are recorded, never accepted as
rendering proof. Failure records include the current profile/view/phase.

Cleanup closes the context (also for shared browsers) and then the browser without
waiting for map JavaScript. Each close gets five seconds, and a stuck close exits
nonzero after both have been attempted. A 30-minute whole-check watchdog covers
setup and transport stalls; the published-geometry workflow step has a 35-minute
backstop. For scale, the successful [deployed geometry check on November 1](https://github.com/c933103/openrailwaystyle/actions/runs/41361234299/job/125020458123)
ran from 23:53:16 to 23:58:11 UTC (4m55s); the whole-check limit leaves over six
times that observed complete-coverage duration. These limits fail closed, do not
retry or omit cases, and do not turn a
canceled or skipped acceptance check into a pass. The historical six-hour stall's
specific blocked statement and cancellation cause have not been established.


### Startup fixture process bounds

Run the complete startup suite with
`node --experimental-vm-modules --test tests/startup*.test.mjs`.
At the process-boundary refactor, the three files retained all 157 top-level
registrations and 169 cases including subtests. The normal `npm test` glob runs
every file. For a targeted name filter,
apply it to the same `tests/startup*.test.mjs` glob, not only `startup.test.mjs`.

Evaluated VM modules retain closed fixture contexts on the measured Node 24
runtime. Keep startup cases in bounded sibling test files, with shared fixture
support in `tests/startup-harness.mjs`, rather than merging them into one growing
process. No normal test uses forced GC, a reduced heap, skipped cases or a
name-based shard filter. See [the original case audit and memory evidence](https://github.com/c933103/openrailwaystyle/blob/74a135663a96c07397adaaaa9e1eb6b98e2e77c0/docs/investigations/startup-isolation-20261106/README.md).

### Internal script organization

| Directory | Internal helpers | Stable interfaces |
| --- | --- | --- |
| `scripts/extract/` | Element parsing, extract filters, and Overpass-compatible centre calculation | Existing top-level named exports |
| `scripts/overpass/` | Augmented diffs, error classification, provider pauses, and staged acquisition | Existing top-level named exports and scheduled dataset dependency paths |
| `scripts/checks/` | Browser fixtures, readiness, polling, deadlines, click controls, network policy, response cache, and outage assertions | Existing top-level imports and browser-check entrypoints |
| `scripts/diagnostics/` | CPU profiles, settlement traces, browser timing, painter probe, fixtures, and offline terrain replay | Existing top-level imports and loopback probe route |

Build, acquire, assemble, plan, check, and diagnose commands retain their public
paths. `browser.mjs` remains the browser harness; `overpass-meter.mjs` and the
service geometry clock/framing modules retain their preload paths. The Paris
service geometry fixture remains a top-level executable because it also exposes
a command-line assembly entrypoint. `browser-libraries.mjs` is shared with the
browser build and stays beside that builder. World-grid, response-stream, retry,
and dataset-specific libraries remain shared acquisition inputs in `scripts/`.

Compatibility re-exports are part of the dependency graph: browser CI follows
them to the implementation files. The Overpass scheduler explicitly includes
both paths. Module-relative fixtures resolve to the same repository files after
relocation. Painter browser routes serve the implementation directly, and
diagnostic manifests hash both the compatibility modules and actual probe and
fixture implementations. Acquired-data fingerprints retain their existing
definitions; checker changes produce new acceptance evidence when required.

### Optional work while moving the map

Track-count halos, optional worker DEM repair and uncached bathymetry tiles wait while the camera is moving
or zooming, rechecking at 120 ms intervals. Cancelling an intermediate-view tile
before settlement starts no dependency download or worker work. Primary map tile
protocols remain immediate, and completed track/depth caches remain reusable.
The track counter retains every neighbor needed for cross-tile joins. The depth
worker is created only for a surviving request. This reduces discarded work;
it is not a measured frame-rate or live-provider traffic claim.

On a theme change, decoded tile managers are cleared only when every referring
layer has explicit theme membership excluding the new view and is already hidden.
Shared basemap and raw protocol caches are preserved. The current renderer calls
these managers `tileManagers`; a missing or replaced manager is left alone.

## Administrator Google Maps provider

The supplied Google Maps integration is built and published even with no API
key or authentication backend. In that configuration the existing Settings
administrator button remains locked; ordinary visitors retain all five existing
public backgrounds and do not contact GitHub OAuth or Google Maps.

When a separate OAuth backend is ready, set the repository variable
`AUTH_BACKEND_ORIGIN` to its HTTPS origin. The supplied optional Node
`server.ts` implements the OAuth and Map Tiles routes; its private deployment
configuration is documented in `.env.example`. Set the backend's `APP_URL`
to its own origin and register `APP_URL/auth/callback` with GitHub. The
frontend origin remains `https://10671435.xyz`; authorization verifies the
numeric GitHub account ID against the repository owner's ID. No provider tile
is needed to sign in. The administrator may switch between the existing
provider and Google roadmap, terrain or satellite after authentication.
Google raster tiles are read through the shared protocol by both WebGL and
Canvas. The JavaScript API fallback is available only in WebGL's flat 2D
mode with an explicitly configured separate browser key.

The Pages workflow does not copy the backend's Google Maps API key, OAuth
secret or session signing secret. The optional
`GOOGLE_MAPS_BROWSER_API_KEY` repository variable is intentionally public;
do not put a server key there. It must be restricted to the intended API and
website. Leaving all credentials blank is supported. No backend is provisioned
by GitHub Pages itself. Deploy the optional server independently, or implement
the same authenticated routes on a different backend.

### Optional admin dependencies

The reference-data generator retains its original root `package.json` and lock. The optional supplied Google/Auth server has its own pinned lock under `admin-backend/`. The normal browser build installs the pinned production dependencies when required and bundles the Google JS loader even when no credentials are present. For direct server use from the repository root: `npm ci --prefix admin-backend --omit=dev --ignore-scripts` and `node server.ts`. No actual OAuth or Google credentials are needed for fixture tests.

When updating the optional dependency lock, include the corresponding loader/build entry change under `scripts/` so the existing reference acceptance workflow runs for the new browser provenance. The optional lock changes browser acceptance, not generator provenance.
