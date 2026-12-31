# External service inventory and conditions (issue #138)

The independent OSM reference pipeline for #181 uses dated Geofabrik PBF
exports and local Osmium filtering. Its acquisition policy, bounds,
attribution, failure states and exact-source acceptance are documented in
[mainline-reference.md](mainline-reference.md). It never fetches ORM tiles.

The coverage-gap measurement (`osm-gaps.yml`, manual, #330) reads two inputs:
- Geofabrik's region index, `https://download.geofabrik.de/index-v1.json`, one request;
- Natural Earth 1:10m land and minor islands from `raw.githubusercontent.com/nvkelso/natural-earth-vector`, the source `build-han-region.mjs` already uses.

Both requests identify the project in their User-Agent. They are logged per host by `scripts/overpass-meter.mjs`.

The OpenRailwayMap policy audit below is dated 2026-10-07. Runtime inventory
and CI boundaries were reconciled on 2026-10-19 against
[`dbdab03b024c92dd7bd3c2328d562e50e1a7653b`](https://github.com/c933103/openrailwaystyle/tree/dbdab03b024c92dd7bd3c2328d562e50e1a7653b).
That reconciliation inspected source only: no live provider calls or new
runtime measurements, and no re-verification of published service terms.
The ORM audit applies to the **public service at `openrailwaymap.app`**;
it is not a legal interpretation of every data source used by Railway Atlas.

## Atlas railway files

The app reads [Atlas railway data](rail-snapshot.md) first. The browser
loads `https://raw.githubusercontent.com/c933103/openrailwaystyle/rail-snapshot-data/current.json`
and requests only the immutable directories and packs it needs from that
repository. GitHub receives the client IP and file identifiers, which can
indicate the area viewed. Requests omit credentials and referrers. The
data branch provides the ODbL database and source dates. Nothing in this
selection infers freshness from network availability.

When an immutable file transfer is interrupted, the browser retries it
once within the same timeout, sharing the result across visible tiles.
That retry excludes HTTP errors, invalid data and cancelled requests.
The public vector service is used only for failed Atlas reads. The facility
search API remains a separate, optional input to searches submitted by the
user. A failure of the API does not prevent Atlas index results from appearing.
Browser CI supplies synthetic responses for both hosts and the Atlas archive.

## Upstream data register (#330, B6)

These are the services the data workflows download from, with their published terms. Terms were read on 2026-11-02 and are quoted from the linked pages. Re-read them every 6 months and note the date on #330. **Our budget** says what the code enforces today, and what the planned extract pipeline must enforce before its first real run.

| Upstream | Operator | Published terms and limits | Request identification | Licence | Our budget |
| --- | --- | --- | --- | --- | --- |
| [Geofabrik download server](https://download.geofabrik.de/technical.html) | Geofabrik GmbH, Karlsruhe | No download rate, quota or bulk limit stated; extracts are "available for free download". Diff files "are kept for 100 days and then deleted" | none stated | "Open Database License 1.0 … acknowledge OpenStreetMap as the data source" | **Today:** `mainline-reference.yml`, monthly: the eight continents (85.7 GB on 2026-10-23), checked by size and MD5. The cost plan uses 16 metadata lookups with at most two extra connection attempts in total for temporary DNS or unreachable host/network errors. `osm-extract.yml`, by hand only: the planned regions (77.6 GiB on 2026-11-01), at most 100 GiB a run, 2 jobs in parallel, no redirects, checked by size, MD5 and replication timestamp; 3 requests per region, or 2 (HEAD, MD5) when the file is the one its working copy was made from, which is not downloaded again. **Planned:** one world download per refresh shared by all datasets; ask Geofabrik before going weekly |
| [overpass-api.de](https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances) | FOSSGIS | Under 10,000 queries **and** 1 GB a day, processed in no more than 10 minutes in sum; "If you set something up that uses the Overpass API regularly, then divide those numbers by 100". "No parallel running of multiple scripts." On 429 or 406, "pause for 30 seconds". "Use extracts if you need a lot of data." The [manual](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html) names "Stiching bounding boxes to scrape the full data of the complete world" as problematic | a `User-Agent` or `Referer` "that uniquely identify your app" (every builder sends one) | data ODbL (OpenStreetMap) | **Today:** one dataset at a time (`osm-updates.yml`); per-run and 24-hour caps in the builders (for example 900 MB a day for branch lines, 100 MB for service routes). These caps are set against the one-off figure of 1 GB a day, not the regular-use figure of 10 MB; the `OVERPASS_USAGE` meter in every builder's log. `osm-extract.yml`, by hand only: the gap tiles (the plan's remainder, almost all sea), one request per tile, 10 s apart, at most 400 requests and 1 GB a run. **Planned:** full downloads replaced by extracts; only change updates and gap tiles on Overpass, within the regular-use figures |
| [overpass.private.coffee](https://overpass.private.coffee/) (read 2026-11-11) | Private.coffee – Verein zur Förderung von Privatsphäre und digitaler Souveränität, a non-profit association under Austrian law (ZVR 1758485319, Graz; [legal notice](https://private.coffee/legal.html)) | "free and unlimited access … without any rate limits"; the terms ask to optimise queries, "limit simultaneous requests", and to notify them in advance of operations over ten requests per second or ten at a time; no warfare or military use; provided as is, may end at any time | "Use a meaningful User-Agent header. It should include your project name and a means to contact you" (the gap acquirer's names the project and #330) | data ODbL (OpenStreetMap) | **Second instance for gap tiles only** (`scripts/acquire-gap-tiles.mjs`): asked only after overpass-api.de did not answer 2 tiles in a row, one request at a time, 10 s apart, within the same run budget (at most 400 requests and 1 GB a run; a run needs about 30). Far under the notification threshold. Not used by any other builder |
| [OSMF planet and mirrors](https://wiki.openstreetmap.org/wiki/Planet.osm) | OpenStreetMap Foundation; mirrors listed on the wiki | No quota stated. "Use command-line tools to download"; check the size first; prefer HTTPS on mirrors; mirrors are "no longer necessary" to conserve OSM bandwidth | none stated | ODbL 1.0 (files after 12 September 2012) | **Not used today.** Documented secondary extract source only, drill-tested at small scale |
| [NASA GIBS](https://nasa-gibs.github.io/gibs-api-docs/) | NASA ESDIS, United States | Public standards-based imagery service; published guidance promotes full/open sharing and requests acknowledgement | Project User-Agent for maintenance | [Blue Marble](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/) credit: NASA Earth Observatory; GIBS service acknowledgement | Optional polar builder: at most one 1024×1024 Blue Marble WMS image per missing cap, 60-second timeout and 8 MiB response cap, no retries; dimension-checked immutable composites cached indefinitely; the browser decoder checks compressed image data. NASA imagery outage retains cartographic fallback. Verified 2026-11-16 via capabilities, not tile probes. |
| [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/), via `raw.githubusercontent.com/nvkelso/natural-earth-vector` | Natural Earth authors and contributors | No limit stated | none stated | "public domain" | `osm-gaps.yml`, manual: 2 files (11.5 MB) per run; `build-han-region.mjs` when its data is rebuilt |
| [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) (where the site is published) | GitHub | "Published GitHub Pages sites may be no larger than 1 GB"; "soft bandwidth limit of 100 GB per month"; deployments time out after 10 minutes; not "a free web-hosting service to run your online business" | — | — | `check-site-size.mjs` fails above 900 MiB. Bandwidth is not measured: GitHub does not report Pages traffic in bytes |
| [GitHub release assets](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases) (where large data lives) | GitHub | "Up to 1000 release assets … Each file … must be under 2 GiB. There is no limit on the total size of a release, nor bandwidth usage" | — | — | One asset per working copy, for example the per-region extracts and `odbl-tables` |

The manual region extractor bounds each MD5 sidecar to 4,096 received bytes,
before decoding it. An oversized response is cancelled without consuming its
remaining body; a missing, interrupted or invalid sidecar stops that region
before any PBF download or unchanged-copy decision. Other regions and existing
working copies retain the normal independent-publication rules. This adds no
requests, retries, schedule changes or new upstreams. Cancellation is initiated
without awaiting cleanup, so a stalled cancellation cannot prevent the sidecar
limit from failing promptly. The reader is released and no PBF is requested.

The manual gap-tile extractor preserves a received `Retry-After` across
interrupted bodies, exhausted retries, later tiles and query-limit subdivisions.
It waits for the provider's minimum as well as its existing retry/spacing
schedule. Header dates use wall time only at receipt; elapsed time carries the
observed deadline through body reads and clock corrections. Early timer wakes
are rechecked, and HTTP retries consume rather than restart that pause while
retaining the existing extra ten-second spacing. A requested pause longer than 15 minutes stops further requests in
that run rather than shortening the pause; remaining tiles retain their working
copies or stay explicitly missing. This does not add retries, change queries,
expand budgets or establish a provider-wide daily budget. Its byte-limit or
body-read error likewise releases the reader without waiting for cancellation;
the complete consumed chunk still counts, and no over-budget retry is started.

The energy-supply facility builder likewise keeps the provider pause across
change requests, query-change fallback, interrupted bodies, full-download
retries and subdivisions. It records the deadline before reading the body,
then carries it on elapsed time independent of wall-clock corrections. Body
time consumes the pause; early timer wakes recheck provider and local floors. It
stops the run if the pause exceeds its 15-minute wait limit, preserving the
published snapshot and completed region caches. The existing retry count,
query identity, weekly cache refresh and acquisition schedule are unchanged.
This is not a shared daily-budget enforcement mechanism. Fetch and response-body
transport errors, including timeout or memory wording, retry the same full query
with the existing four-attempt backoff; they never create a spatial split
checkpoint. Previously recorded splits are not reclassified without evidence.

The shared conductor-rail/charging and manual electricity-signal acquisition
engine also measures run duration, provider pauses and local retry/quiet
intervals with elapsed time. Wall time remains only for interpreting HTTP dates,
cache age and publication timestamps. It captures the provider deadline before
body consumption and rechecks early timer wakes. Existing three-attempt,
five-minute provider-pause, request, byte and one-hour run limits remain binding;
complete-only publication and resumable checkpoints are unchanged. This does
not change queries, schedules, stored-way builds or the combined signal builder.

Lifecycle acquisition rechecks its existing 15-second initial region wait,
one-minute full-retry wait and five-second change-request spacing after early
timer wakes. These local floors use elapsed time. The three-attempt limit,
query-limit-only subdivision, region/delta caches, byte accounting, publication
and schedule remain unchanged. This is a local timing safeguard, not a new
provider-header policy or shared cross-process/provider-wide budget.

Street-running acquisition rechecks its existing two-minute full-retry and
HTTP-change fallback floor after early timer wakes, combining it with the
header-time provider deadline. Its three full attempts, six-minute change
window and 45-minute acquisition envelope are unchanged. No query, byte
accounting, snapshot publication or schedule changes are introduced.

The combined signal builder rechecks its existing ten-second request spacing
and thirty-second retry floor after early timer wakes, even when no provider
header extends the pause. Its monotonic provider deadline, five-minute pause
cap, three-attempt ceiling, query/cache identity and publication are unchanged.

The loading-gauge maintenance list keeps its existing three-attempt ceiling,
initial five-second pause and one-minute retry baseline. It also honors a
longer `Retry-After` captured at response headers, even if reading the body
then fails. The observed deadline uses elapsed time, so wall-clock corrections
cannot shorten or extend it; body time consumes the pause and early timer wakes
are rechecked before sending. A requested pause over 15 minutes stops further attempts and
uses the previous cached list, rather than shortening that pause. Permanent
4xx responses are not retried (406, 408 and 429 remain transient). A complete
successful response needs no further request and may still replace the cache.
These bounds do not change the query, source, schedule or shared daily budget.

Polar maintenance shares a provider-pause clock across its existing cap/sector
queries, separately for the Overpass and elevation origins. It retains the
four-attempt ceiling, 30/60/90-second retry waits and five-minute request timeout.
A longer `Retry-After` applies from response headers through body failure and
later calls. The observed deadline and normal retry baseline use elapsed time,
not the wall clock; body time consumes a pause and early timer wakes are rechecked. Pauses over 15 minutes stop that origin for the run; valid cached
copies remain available through the existing fallback and atomic publication.
Permanent 4xx responses are not retried (406, 408 and 429 remain transient).
A successful body can still update its validated cache, but cannot permit an
early later request. No query, cache lifetime, source, schedule or budget changes.

Level-crossing acquisition also keeps a `Retry-After` from a successful full
region, change response or affected-ID response for the next query. It captures
the deadline at headers and consumes it only before a later request. Elapsed
time carries that deadline across body reads, wall-clock corrections and early
timer wakeups; a failed body never reparses the header against a later clock. A pause
above 15 minutes stops further requests even after successful data; completed
checkpoint work and the existing last-good publication are retained. Query,
checkpoint identity, the five-attempt ceiling, byte budget, subdivision rules
and incremental-region staging are unchanged.

Historic-area acquisition shares a provider-pause deadline across change
queries, the existing full-download fallback, later regions and query-limit
subdivisions. It captures `Retry-After` before reading a body, so interrupted
or successfully parsed responses cannot erase the pause. Requests wait for
both the provider minimum and existing spacing/backoff using elapsed time after
header receipt. Body time consumes the pause; wall-clock corrections cannot
shorten or extend it and early timer wakes are rechecked. A pause over 15 minutes
stops further requests for the run, retaining previous publication and completed
region caches. A complete acquisition with no requests left may still publish.
The four-attempt ceiling, change-first/fallback behavior, query/cache identity,
schedule and 1.5 GB per-run budget are unchanged; this is not a shared daily cap.

A level-crossing body exceeding the existing byte limit initiates stream
cancellation without waiting for cleanup to settle. Even a hanging cancellation
cannot postpone the budget error or retain its reader lock. The consumed chunk
remains counted, no remainder is read, and no new request or retry is introduced.

Station snapshot (region, change and selection), railway-way store, service-route
and branch-line response readers likewise initiate cancellation and release the
reader without waiting for cleanup when a consumer stops at its existing byte
limit or throws. A hanging or rejected cancellation cannot prevent the existing
split/defer decision from reaching its checkpoint. Each consumed chunk still
counts in full, and existing limits, retries, queries and complete-only publication
rules are unchanged. This does not add a request deadline or a shared daily cap.

**Rules for adding an upstream:**
- Add it to this table, with the operator verified, before any workflow uses it.
- Instances run by operators in the PRC or Russia are not added.

Conveying and aerialway acquisitions retain a provider pause from every response,
including HTTP 200, before reading its body. A later change/selection request or
full retry waits for the remaining pause even if parsing, validation or body
reading failed. HTTP retries and change-to-full fallback consume the header-time
deadline rather than restarting a seconds value or reparsing a date after body
consumption. Local retry floors share the elapsed-time wait loop, so early timer
wakes cannot shorten them; wall-clock changes cannot extend an observed pause. A pause that cannot fit with the existing full request timeout
inside the 52-minute run budget defers the run without a further request. The
three-request ceiling, existing retry backoff, source/query, validation and
publication rules are unchanged. A final successful response does not sleep
when there is no further provider request.

The railway-ways collector shares that elapsed-time pause with the staged
branch/service fallbacks. A header received on success, an HTTP error or an
interrupted body stays binding across retries, change requests, later regions
and query-limit subdivision. The existing 15-second spacing and linear
one-to-four-minute retry waits are rechecked after early timer wakes. Each
request must fit its full five-minute timeout inside the existing acquisition
envelope; otherwise the unchanged pending queue and completed regional files
are saved, without another request. Wall time remains for cache age, publication
and interpreting HTTP dates only. There is no sleep after the final successful
response, and no source, query identity, five-attempt ceiling, byte budget,
schedule or complete-only publication change. This does not restore provider
availability or establish a provider-wide daily budget.

## Bounded maintenance diagnostics

Conveying/aerialway HTTP diagnostics stop at their existing 64 KiB bound and
retain the incomplete-diagnostic classification and `Retry-After` even if
cancellation hangs or fails. Service-status metadata checks likewise report
their original size/body error without waiting for cleanup; no failed read can
produce a rebuild decision. Both readers release their locks after early exit.
These cleanup bounds add no request, retry, dispatch or provider access and do
not change existing byte limits or acquisition deadlines.

## Primary policy and verified requirements

Source: [OpenRailwayMap-vector USAGE.md](https://github.com/hiddewie/OpenRailwayMap-vector/blob/master/USAGE.md)
(repository of the service operator). The published terms say:

| Access type | Published condition | Railway Atlas treatment |
| --- | --- | --- |
| Third-party, public map application | Tile use allowed without registration for an application open to the public without registration, provided attribution is **clear** | Atlas exposes `OpenRailwayMap` and `© OpenStreetMap contributors` as source attributions (`scripts/style/sources/railway.mjs`). The UI collapses these under the ⓘ control: **whether this is sufficiently clear remains unverified**. Do not label it fully compliant on that basis alone. |
| Automated map-tile retrieval | **Not permitted**, including automated or bulk tile downloads. Operator directs automated deployments to a **local OpenRailwayMap setup**. | Standard CI and deployed-site smoke tests use synthetic fixtures, never public tiles. Full geographic verification needs a local server. Caching a previous automated fetch does **not** authorize that fetch. |
| API usage | Allowed from applications **and automated processes**, with limited request counts | Do not interpret this as permission for CI to download map-tile bodies. Classification of TileJSON metadata/health probes is not explicit; see unresolved questions. |
| Request identification | Genuine `Referer` for browsers or `User-Agent` for automated clients; they must not be faked | Atlas does not set a fabricated provider Referer/User-Agent. `styles/index.html` declares `strict-origin-when-cross-origin`, so Chromium should send the site's true origin as Referer for HTTPS provider requests. The synthetic browser integration test intercepts **TileJSON and tile-body requests**, inspects the browser-supplied Referer and User-Agent, and fails if either is absent or Referer is not the site's origin—no public service request is sent by the test. This verifies the pinned test browser's headers, **not all possible production browsers or configurations**. A 403 for a scripted request missing Referer is **not** permission to run automated tile downloads after adding Referer. |
| Enforcement | Service access may be blocked without notice | Treat HTTP 403 and outages as provider conditions, not evidence of missing railway geometry. |

The policy's explicit scope is `openrailwaymap.app`. Do **not** assume it
automatically governs `api.openrailwaymap.org` (Atlas facility search API);
separate terms for that host have **not been verified**.

## Request inventory and observed risk

| Atlas request path | Endpoint / transport | Automation risk and disposition |
| --- | --- | --- |
| MapLibre railway layers: infrastructure, speed, control, gauge, loading gauge, owner, electrification, stations, signals, entrances, platforms, crossings | Logical `https://openrailwaymap.app/<dataset>` metadata in `rail-source-catalog.mjs`; recognized XYZ addresses select Atlas data first. On read failure, `railProviderTileURL` maps the logical source to the public composite endpoint. The actual outgoing URL may differ from the logical style URL. | Public *interactive* browser use is governed by public-app conditions. CI requests to live map tiles are prohibited; isolated with synthetic responses. |
| Language-dependent station tiles and label adapters | `atlasstation://`, `atlasrail://`, `atlastext://` and other protocols use local metadata and the Atlas-first tile reader (`styles/app.mjs`, `styles/tile-labels.mjs` and generated browser bundle) | A custom URL scheme does not change the classification of its underlying HTTP requests. Browser CI blocks requests to the public hostname at the network boundary. |
| Track-count expansion when users view z14+ (default option enabled) | The z14 counter uses 3x3 halos of track geometry, station areas and station points; requests share Atlas packs or, if unavailable, the alternate composite tile in the bounded pool. | The numbers in the historical measurement below predate composite-endpoint routing. In the current model, station areas and station points can share one composite tile fetch instead of two. A no-track halo still skips station dependencies. No numerical operator threshold is published, so fixture measurements are not a compliance verdict. |
| Major-stations placement/baseline audit | `scripts/check-major-stations-browser.mjs` used Playwright `route.fetch()` to fetch live `standard_railway_text_stations_low/med` responses for baseline comparison | **Confirmed risk**: direct automated tile downloads, even if deduplicated for comparison. Now explicitly requires `ATLAS_TEST_ORM_URL`; its `route.fetch` points to loopback data only. |
| Legacy browser response cache | `cacheOtherOrigins` in `scripts/browser.mjs` is retained for cache-format regression tests, but the harness and CI no longer install it | Historical caching did not authorize initial automated retrieval. The current guard blocks every unmocked third-party request, including a legacy cache miss through `route.continue()`; this is not an ORM-only exclusion. |
| Browser smoke and geographic tests | `check-map-browser.mjs`, `check-context-browser.mjs`, `check-planning-browser.mjs` requested many global regions; deployment also ran these after publishing | **Confirmed risk**: automated map-tile requests. Not part of public CI or post-deploy steps anymore. Early guard requires local provider if manually invoked. |
| Synthetic WebGL tests | `check-platform*`, `check-infrastructure-browser.mjs`, `check-signal-power-browser.mjs`, new `check-orm-fixture-browser.mjs` | Provider TileJSON/tiles replaced by generated/recorded local fixtures; no provider tile downloads required. |
| Facility search | `https://api.openrailwaymap.org/v2/facility` | Separate domain and unverified service policy. `check-search-api.mjs` remains a separately flagged non-blocking live check on non-PR site workflow events; PRs use synthetic fetch/CORS fixtures. Do not infer that `.app` tile conditions settle it. |
| Recovery probe in PR #145 | Shared, backoff-limited TileJSON health probe with MapLibre source reload | Recovery when a real user's provider is down is distinct from CI permission. **TileJSON is metadata, not a vector tile body**, but whether the operator classifies this particular endpoint as a limited automated API request is not established. Browser-generated genuine request identification still applies. |
| Offline and in-memory caching | `styles/sw.js` retains app shell/libs/selected fonts rather than public provider tiles. `styles/byte-cache.mjs` bounds in-memory raw byte caching | No prohibited automated/bulk request demonstrated **from these caches alone**; their presence is not independent permission for other automated tile retrieval. |

The service operator policy does not enumerate a quantitative API rate limit.
No particular number of calls, retry cadence or TileJSON polling allowance
has therefore been certified as compliant.

### Composite track-count request bounds

The composite-routing regression uses in-process MVT fixtures, with no public
provider traffic. A rail-bearing count tile retains all **27 logical inputs**:
nine railway, nine station-area and nine station-point tiles. Those inputs now
share **18 physical downloads** because both station datasets use the same
composite endpoint. A cold 2x2 viewport uses **32** physical downloads; an east
pan adds **8**. A definitely empty track halo still skips station inputs
(**16** cold and **4** additional). Per-origin transport concurrency stays at **4**.
Worker transfer ownership remains separate: all 27 inputs receive distinct
private buffers, while the cache retains the 18 physical originals. Each worker
input reads only its named MVT layer, including when other layers have colliding
feature IDs or plausible station geometry.

The real-MapLibre 1280x800 Infrastructure fixture enforces **45** cold requests
and **9** additional east-pan requests as ceilings, derived by collapsing the
historical station-area/station-point pairs below. It requires both railway and
station physical endpoints, composite routing and exact-URL deduplication.
This run observed **43** cold requests and **8** additional requests. Geometry
filtering, partial-outage recovery and genuine browser request headers remain
required. These synthetic measurements do not establish live availability or
operator-approved traffic limits.

### Historical track-count request amplification (before composite routing)

Measured on 2026-10-07 with deterministic in-process vector-tile fixtures; **no
public OpenRailwayMap tile traffic was sent**. These are historical physical
request counts **before** the 2026-10-23 adaptation to combined Martin endpoints,
not a forecast of present-day public traffic. The updated client deduplicates
station-areas and station-points dependencies against one composite URL; the
real-MapLibre synthetic fixture now asserts the composite limits above. Atlas computes
at z14 and overzooms those count tiles above z14.

- Cold rail-bearing single count tile: **27 distinct requests** (three 3x3
  dataset halos). Track geometry is fetched first; the two station datasets
  then run in parallel, so peak dependency concurrency is **18** rather than
  the previous all-at-once 27.
- Cold rail-bearing 2x2 viewport: **48 distinct requests**, not 108 logical
  candidates, because overlapping halos collapse to one 4x4 union per dataset.
- Pan that 2x2 viewport east by one count tile: **12 new requests**.
- Cold 2x2 viewport whose track-tile responses are all zero-length: **16
  distinct requests** (track geometry only); the same east pan adds **4**.
  Non-empty payloads retain the full dependency path even if malformed or
  otherwise undecodable, so this shortcut cannot silently broaden itself.
- A real MapLibre 1280×800 Infrastructure-view fixture at z14 requested **65
  distinct track-count dependencies** after in-flight/cache sharing: 25 track
  geometry, 20 station-area and 20 station-point tiles. Panning east by 512 px
  added **13** requests (5 + 4 + 4), for 78 total. The browser fixture verifies
  that the interaction actually issues track-count dependencies and at that time
  enforced 65/13 as regression ceilings, so a future reduction was allowed but an
  unnoticed increase is not. Symbol placement is deliberately not used as the
  completion gate because collision handling may legitimately hide every badge.

The three halo datasets and their geometries remain necessary for cross-tile
joining and station-boundary behavior, but **27 no longer means 27 HTTP
requests** after composite routing. Further reduction of geometry work requires
precomputed/self-hosted count data rather than silently truncating neighbours.

## Non-rail map providers and first-party assets

These are application request paths, not a fresh audit of provider policies.
No API key or custom identifying header is configured at these inspected
map/glyph/DEM call sites. That does not establish what a provider requires or
what headers every browser sends. Hosted-service limits, identification,
caching permission and availability remain unverified unless stated otherwise.

| Dependency | Runtime endpoint and transport | Current handling and limits |
| --- | --- | --- |
| En Liberté basemap | `https://tuiles.enliberte.fr/planet.pmtiles`; PMTiles HTTP `Range` reads wrapped in `atlasbase://`; also supplies the bathymetry water mask | Shared archive with a 20 s per-range abort timeout; the label wrapper evicts failed archives and retries twice after 0.5/2 s. OSM/En Liberté attribution is declared. These are application settings, not provider-approved budgets. Published conditions, read 2026-10-30 at [tuiles.enliberte.fr](https://tuiles.enliberte.fr/): free, without registration and anonymous; "the only obligation is to attribute the source to OpenStreetMap contributors"; no stated limit on automated access. The page makes no statement on the remote glyphs below. [Definitions][basemap-source], [initialization][map-initialization], [wrapper][basemap-wrapper]. |
| En Liberté remote glyphs | `https://tuiles.enliberte.fr/fonts/{fontstack}/{range}.pbf`, wrapped in `atlasglyph://`; local CJK families are removed from `fontstack` | Shared pool: 12 s deadline from dispatch, one retry after at least 1 s for retryable failures, concurrency 4 per origin / 6 total. `Retry-After` can extend the delay and origin cooldown. Remote glyph licence and hosted-service conditions have not been established by this inventory. [Fontstack filtering][glyph-filter], [adapter][glyph-adapter], [pool][request-pool]. |
| EOX Satellite/Hybrid | `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg`; raster tiles, source max zoom 14 | Source/help declare EOX, modified Copernicus Sentinel data 2025, and CC BY-NC-SA 4.0/non-commercial use. This records the application's licence notice, not a new verification of provider terms or service limits. [Source][basemap-source], [credits][licence-notices]. |
| Regional keyless orthophotos | At z15–19: USGS ImageryOnly for conservative conterminous-US interiors; SWISSIMAGE for Swiss interiors; IGN BD ORTHO for metropolitan France/Corsica interiors | Verified 2026-11-16 from [USGS service metadata](https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer), [Swiss EPSG:3857 capabilities](https://wmts.geo.admin.ch/EPSG/3857/1.0.0/WMTSCapabilities.xml?lang=en), and [IGN capabilities](https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetCapabilities). Correct IGN matrix: `PM_0_19`. Swiss order: z/x/y; USGS order: z/y/x. [USGS terms](https://www.usgs.gov/faqs/what-are-terms-uselicensing-map-services-and-data-national-map) permit public-domain use; [swisstopo OGD](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) requires source attribution and [FSDI fair use](https://www.geo.admin.ch/en/general-terms-of-use-fsdi) applies; [IGN open-data policy](https://www.ign.fr/espace-presse/le-site-de-reference-des-donnees-publiques-libres-et-gratuites-de-lign) covers BD ORTHO. Source attribution includes USDA/USGS, © swisstopo and © IGN. One browser request per eligible tile, no retries or service-worker tile cache. HTTP 429 and Retry-After pause that provider; 401/403 disables it for the page. Failed/non-image replies use EOX. |
| NASA Blue Marble southern fallback | `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_NextGeneration/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg`; native 256 px tiles at z0–8, enlarged above z8 | Verified 2026-11-16 against [GIBS capabilities](https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml), [access documentation](https://nasa-gibs.github.io/gibs-api-docs/access-basics/) and [data-use acknowledgement](https://nasa-gibs.github.io/gibs-api-docs/). Requested for tiles wholly south of 56° S when Esri is absent, cooling down or fails. The [NASA Earth Observatory product](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/) is a historical 2004 composite at 500 m, not current imagery or a detailed station survey. Source credit names NASA EOSDIS GIBS and NASA Earth Observatory. At most eight ancestor responses stay in page memory for child crops; shared requests have a 15-second deadline and each consumer can cancel its wait independently. None enters the service worker or repository. Failed/non-image responses fall back to EOX. No provider tile requests occur in tests. |
| Esri World Imagery (Satellite/Hybrid, when configured) | `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=…` through `atlasimagery://`, source max zoom 18; the key comes from the `ESRI_API_KEY` repository variable, written into `imagery-config.json` only by the production deploy | Requested only for tiles EOX cannot cover: finer than EOX's z14 at the equator (the limit falls with latitude, `z ≤ 14 + log2(cos φ)` at the tile edge nearest the equator, so z13 from 60° and z12 from 75.5°), or entirely outside Sentinel-2's 56° S–84° N acquisition band ([ESA][s2-coverage]; EOX documents no polar coverage). Small islands Sentinel-2 does not acquire are not detected and show EOX's ocean fill. ArcGIS Location Platform: 2M basemap tiles free, then billed or blocked; Esri removes the service privilege when the free tier ends. Esri's master agreement (E204, 2025-08-01, Data c) allows basemaps offline only through Esri Content Packages and otherwise forbids scraping, downloading or storing Data, so Esri tiles are never cached as a fallback. A 401/403/498/499 or non-image response switches the device to EOX for 6 hours (`localStorage`); other failed Esri tiles fall back to EOX individually, and above z14 the EOX z14 ancestor is cropped. Attribution: "Powered by Esri" plus Esri, Vantor, Earthstar Geographics, and the GIS User Community (World Imagery item credits). Tiles are not cached by the service worker or stored by the project. Esri's placeholder image for areas without deep imagery is not detected. The key is public in the browser and must be restricted to the site's referrer in the ArcGIS dashboard. Without the variable the imagery protocol still supplies EOX and the keyless southern NASA fallback below. |
| Indian Open Maps (Soviet topo) | Browser-direct Genshtab raster tiles from the [published releases](https://github.com/ramSeraph/russian_world_topo_maps/releases). Six native scales span 1:1,000,000 to 1:25,000 with differing footprints. | Loaded when the background is selected. Ordinary HTTP caching applies. The compact geographic index is generated from the publisher’s sheet bounds and mosaic metadata. Known later or undated footprints are masked; the underlying basemap and seabed remain visible in gaps. Source credits appear with the layer. |
| OSM Standard (Carto background) | `https://tile.openstreetmap.org/{z}/{x}/{y}.png`; raster tiles, source max zoom 19 | Ordinary browser caching; no offline/prefetch support. OSM attribution is declared and the help links the OSMF tile policy. Current header/policy/attribution acceptance remains unverified. [Endpoint][carto-source], [source][basemap-source], [help][source-notices]. |
| Mapzen Terrain Tiles / AWS | `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`; relief, contours, bathymetry, measure heights and elevation profiles, including coarser/finer repair reads | Relief/contour `DemSource` has a 20 s timeout and cache size 200. The separate elevation reader shares pending work and bounds each completed-tile cache to 64. Interpolation can use up to four adjacent same-zoom tiles at a corner. Neighbour reads share the original combined time budget. Main reads have a 20 s end-to-end deadline including body/decode; optional repair has a separate 5 s total budget. Missing main tiles stay unknown; failed optional repair retains usable fine heights. Worker repair references share active reads separately from their 32-entry successful cache and use a 5 s budget; failed/abandoned references are not cached. The existing outer DemSource 20 s deadline still applies to the whole worker request. [Endpoint][dem-source], [initialization][map-initialization], [elevation reader][elevation-source], [repair worker][dem-worker]. |

Elevation deadlines are application budgets, not provider-approved request
limits. Close, replacement and measurement edits cancel their subscriptions;
another consumer of the same tile keeps its request. The last departing
consumer aborts the transport, and a late non-cooperative response cannot
populate the cache or replace newer work. No automatic retry is added. Failed
main tiles can be retried by reopening a profile or using the existing Retry
heights control. Successful fine results retain the existing completed cache,
even if optional repair was unavailable. Worker reference failures are evicted,
so a later tile request can obtain recovered repair inputs.

The profile has at most two asynchronous phases: 20 s for its main reads and
5 s for optional repair. Repair timeout preserves the original fine tile; it
never manufactures a zero height. Partial main failures remain explicit chart
gaps and exclude unknown stretches from statistics. These bounds cover pending
asynchronous work while the JavaScript event loop runs; browser suspension and
synchronous decoding/repair CPU are not wall-clock execution guarantees.

`tests/terrain-deadlines.test.mjs` uses controlled never-settling headers,
bodies and decoders, cancellation, late settlement and cache recovery; existing
profile-gap and measurement-state tests retain their assertions. The guarded
`check-terrain-deadlines-browser.mjs` exercises the actual app and renderer with
real default 20 s deadlines, synthetic PNGs, partial-profile recovery, Close
and measurement retry. No provider traffic or current-service claim is needed.

MapLibre 5.24.0 with the Atlas attribution backport, PMTiles 4.2.1, the
contour/worker bundles, packaged Chinese Noto WOFF2 files and rare-Han slices
are **first-party runtime assets**. The jsDelivr URLs in current code identify
verified legacy-cache compatibility entries, not current startup downloads.
Installed-font fallback and optional packaged fonts are distinct from the
remote glyph endpoint above. npm installation and upstream font acquisition
are build/maintenance dependencies, not browser CDN dependencies. See the
[library loader][library-loader], [legacy-cache handling][legacy-libraries],
[browser build][browser-build] and [font provenance][font-provenance].

The [basemap wrapper][basemap-wrapper] retries every non-cancelled exception;
it does not classify permanent HTTP responses or honor `Retry-After` itself.
The separate [non-ORM metadata handler][metadata-retries] can reload a source
up to three times after 5/15/45 s and has no HTTP-status exclusion in its
condition. The combined budget has not been measured here. Non-rail error
bookkeeping is source-based (or `resource` for source-less errors), not a
verified per-provider/per-failed-tile recovery contract. Those runtime limits
remain follow-on work in #138; this documentation correction does not fix them.

[basemap-source]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/scripts/style/sources/basemap.mjs#L1-L19
[map-initialization]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/app.mjs#L1532-L1550
[basemap-wrapper]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/tile-labels.mjs#L300-L322
[glyph-filter]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/tile-labels.mjs#L18-L25
[glyph-adapter]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/tile-labels.mjs#L147-L159
[request-pool]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/request-pool.mjs#L7-L98
[licence-notices]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/index.html#L180-L188
[carto-source]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/map-model.mjs#L180-L183
[source-notices]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/index.html#L174-L188
[dem-source]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/map-model.mjs#L821
[elevation-source]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/elevation.mjs#L8-L87
[dem-worker]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/dem-worker.mjs#L12-L42
[library-loader]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/app.mjs#L110-L146
[legacy-libraries]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/sw.js#L20-L35
[browser-build]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/scripts/build-browser.mjs#L20-L46
[font-provenance]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/fonts/README.md
[metadata-retries]: https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/styles/app.mjs#L1773-L1823

## CI safeguards and geographic testing

1. [`scripts/browser.mjs`](../scripts/browser.mjs) installs the fail-closed
   [`browser-network-guard.mjs`](../scripts/browser-network-guard.mjs) on
   **every** Playwright context. All unmocked third-party requests are blocked
   before egress, including later handlers using `route.continue()` or
   `route.fetch()`. Only loopback HTTP and explicitly selected first-party
   deployment paths may be read. Redirects are rejected, WebSockets are
   blocked, and registered service workers are disabled because they can
   bypass route interception. Dedicated map workers run under the guard.
2. Individual deterministic tests intercept the real provider URL pattern
   with `page.route()`, fulfill it using in-process metadata and tile fixtures,
   and inspect browser-generated Referer/User-Agent headers without allowing
   a network download. The `check-orm-fixture-browser.mjs` test exercises
   the real Atlas page and MapLibre, including Wuhan at z6, z7 and z8, with
   synthetic railway vector tiles. Its railway geometry is **not evidence of
   real Wuhan OSM content**.
3. The legacy external disk cache is **not installed by the harness or CI**.
   Retained cache-format utilities are regression-test code, not a route to
   provider egress. Every external map provider needs an explicit fixture;
   this includes basemap, glyph, raster and terrain requests as well as ORM.
   See the [harness setup](https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/scripts/browser.mjs#L29-L53)
   and [legacy-cache scope](https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/scripts/browser.mjs#L100-L103).
4. The complete, real-geography checks (`check-map-browser.mjs`,
   `check-context-browser.mjs`, `check-planning-browser.mjs`, and
   `check-major-stations-browser.mjs`) are **local-only** until populated
   with independently licensed fixtures or tested against a locally hosted
   OpenRailwayMap dataset. They are not run as automated public-provider tests
   in PR CI or post-deploy CI.
5. This boundary describes the browser matrix, **not an offline deployment
   workflow**. Package installation, GitHub snapshot reads and first-party
   deployment verification remain real network work. Outside the matrix,
   [the site workflow](https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/.github/workflows/site.yml#L142-L158)
   runs the one-request station-search probe on non-PR events; PRs run its
   synthetic positive/negative fetch and CORS tests. The
   [live probe](https://github.com/c933103/openrailwaystyle/blob/dbdab03b024c92dd7bd3c2328d562e50e1a7653b/scripts/check-search-api.mjs#L1-L17)
   makes one fetch with a 20 s abort timeout, no retry, and redirects rejected
   before following them. See [development validation](development.md#validation)
   for the fixture and service-worker coverage limits.

To run the real-data geographic audits using your own locally installed
OpenRailwayMap service (with your own local tiles/data), set the local HTTP
base URL and run the desired test:

```sh
export ATLAS_TEST_ORM_URL=http://127.0.0.1:4174/
node scripts/check-map-browser.mjs
node scripts/check-major-stations-browser.mjs
```

`ATLAS_TEST_ORM_URL` only accepts `http://localhost`, `http://127.0.0.1`
or `http://[::1]` loopback endpoints; redirects from the local HTTP server
are not followed. **Do not set this to a hosted proxy that fetches public
OpenRailwayMap tiles on the test's behalf**. The local service needs compatible
TileJSON, vector tiles and enough geographic coverage for the assertions.
Other external basemap/glyph/terrain providers remain blocked in these
full-geography audits too: supply local fixture routes for any data they need.
No option re-enables public provider egress.

## Remaining issues (not resolved by this change)

- **Attribution visibility:** confirm with the operator whether attribution
  inside the collapsed ⓘ control qualifies as "clear"; consider making the
  provider name persistently readable if not.
- **TileJSON and health-probe classification:** confirm whether limited,
  backoff-controlled automated requests for metadata at `openrailwaymap.app`
  count as permitted API use, and whether any further request limits apply.
  PR #145's outage recovery must not be read as blanket permission.
- **Real-geometry coverage:** the offline z6/z7/z8 fixture proves rendering
  integration but does not establish that the published Wuhan/China railway
  network contains the correct lines. Run a self-hosted real-data audit with
  relevant OSM extracts or a separately permitted dataset.
- **Other third-party services:** terms/headers/availability for
  `api.openrailwaymap.org`, Transitous, Overpass, En Liberté,
  Mapzen/AWS terrain, EOX imagery, OSMF Standard and remote glyph sources
  remain separate #138 inventory items, not automatically permitted. Build-time
  package/font acquisition is separate from first-party runtime asset delivery.
- **Header verification:** a real Chromium session's `Referer`/user-agent
  should be inspected without spoofing, across redirects and nested tile
  requests. The October 5 reported 403 is an observed symptom, not a
  request-level authorization audit.

## Re:Earth Papers overview backbone (PR173)

The production `railBackbone` source reads
`https://papers.reearth.land/naturalearth_transport/tilejson.json`. Map initialization
can request that metadata; loading/panning at zooms 4–6 automatically requests the
view's transport tiles. Direct browser requests expose the requested tile areas,
the client's IP address and ordinary request headers to the hosting service.
The in-app Sources and Licences sections disclose this separately from the
detailed Atlas and optional OpenRailwayMap data. No retention policy or service-level
guarantee is inferred here.

The [official Re:Earth Papers README](https://github.com/reearth/reearth-papers)
lists `naturalearth_transport` as Natural Earth transport, MVT, public domain,
and documents the [provider attribution page](https://papers.reearth.land/attribution).
[Natural Earth's own terms](https://www.naturalearthdata.com/about/terms-of-use/)
confirm that its vector/raster data may be used and modified without permission.
These data rights do not themselves establish unlimited hosted-service usage
rights. No separate Papers-specific hosted-service policy was established in
this check. Automated Atlas checks continue to fixture this host with no provider
egress. The vectors are generalized context, not verified present-day operating
railways, and do not fill the separate worldwide station-point inventory gap.

## Permanent-response retry classification

The basemap wrapper and non-ORM metadata reload handler use the existing
request-pool/rail HTTP policy: **408, 429 and 500–599** are retryable; other
HTTP failure responses (including 400, 401, 403, 404, 410, 416, 422 and 451)
are not. Classification accepts explicit status fields and the pinned
PMTiles 4.2.1 `Bad response code:` / MapLibre `AJAXError:` messages. A known
permanent status takes precedence over generic network wording. Recognized
transport failures and `TimeoutError` remain retryable. Intentional aborts,
malformed archive/JSON errors and unknown exceptions do not trigger retries.
The basemap's 20-second range deadline now reports `TimeoutError`, distinct
from a consumer's cancellation.

Retry ownership and maximum budgets are explicit:

- **Basemap:** one initial protocol attempt plus two retries after 0.5 and
  2 seconds for transient failures. A failed shared archive is replaced only
  if another consumer has not already replaced it. Permanent failures keep
  their original error and do not cause archive replacement. Cancellation
  during backoff settles immediately and starts no further range requests.
- **PMTiles internals:** ordinary HTTP errors have no inner retry. The pinned
  client retains its one small-archive 416 range correction and one ETag
  repair for directory/tile reads. An exhausted ETag repair is not retried by
  Atlas. These protocol repairs are not a new general HTTP retry allowance.
- **Other metadata:** one initial source load plus at most three reloads
  after 5, 15 and 45 seconds. Duplicate error events share the pending timer;
  a permanent failure, actual metadata success, changed source/URL or map
  removal retires it. MapLibre marks metadata failures as loaded, so that
  flag alone cannot suppress recovery.
  A request-pool adapter can still make two transport attempts per source
  load (maximum eight across this existing metadata budget). Direct metadata
  sources make at most four transport attempts.
- **No nested basemap reloads:** `atlasbase://` owns its retries, so the app's
  metadata handler does not repeat its three-attempt budget. Previously a
  permanent basemap metadata response consumed three wrapper attempts. The
  outer handler could multiply that to twelve if the source reported unloaded
  after failure (the pinned MapLibre instead reports loaded). The new owner
  rule prevents multiplication in either case; the permanent header failure
  has one actual range request.

`tests/pmtiles-retry.test.mjs` exercises the actual pinned FetchSource,
Protocol and caches with synthetic header, leaf-directory, metadata and tile
ranges. It counts permanent/transient requests, shared-consumer work,
cancellation and the existing 416 repairs. `tests/provider-retry.test.mjs`
and the startup harness cover status serialization and metadata timer
ownership. `scripts/check-provider-retries-browser.mjs` checks real MapLibre
403/503 metadata events, successful transient recovery and the unrelated
permanent failure's retained status under the fail-closed fixture guard.

This is a bounded retry-classification correction, not a provider-policy or
availability verdict. The basemap range-source adapter now retains readable
`Retry-After` headers before consuming response bodies. Its origin pause survives
body failures, internal 416 correction and archive replacement; successful
responses also constrain later requests. Elapsed time consumes the pause,
early timer wakes are rechecked, and cancellation stops waiting without another
range request. The 20-second per-range deadline and existing retry counts remain
binding; long provider pauses can exhaust a request's budget while remaining
binding for a later attempt. Cross-origin headers must be exposed by the server
to be readable by browsers. The adapter preserves the pinned PMTiles ETag,
small-archive 416 and response-length contracts; it adds no retries. Fixture
coverage is in `tests/basemap-range-source.test.mjs` and the actual PMTiles
protocol regression. The glyph/request pool's pause handling, rail recovery,
terrain deadlines and source/data holds are unchanged.

### Partial map-source recovery

Map error presentation records each failed non-rail tile independently, tied to
its source instance. A loaded sibling or successful metadata response cannot
clear an unresolved tile; metadata failures require metadata success. Multiple
world copies remain independent. Source replacement retires obsolete evidence,
and renderer-cache retirement does not assert that a provider recovered. A known
failed cached tile restores its warning if reused without a fresh error event.
Hidden layers retain their unresolved evidence. This bookkeeping does not add
requests, retry budgets or cache invalidation, and does not change the dedicated
rail/station recovery mechanisms.

Source-less failures (including glyph errors without resource identity) cannot
be matched to a later source success and remain a generic warning until the map
is replaced/reloaded. A tile error with unusable identity likewise cannot be
cleared by an unrelated success. Provider-specific wording and source-less glyph
recovery remain separate work, as do the wider availability/coverage requirements
in #112. The earlier #138 comments describe residual work, but GitHub marks that
issue closed; this increment is tracked under #112 and does not close it.

`tests/source-failures.test.mjs` and startup tests cover exact resource recovery,
metadata/tile mixtures, world copies, replacement, cancellation and cached reuse.
The guarded provider browser check exercises actual MapLibre vector and raster
403 failures beside healthy tiles, then recovers the failed tiles individually.
All provider responses in these checks are synthetic; no current provider
availability, usage-policy compliance or worldwide coverage is inferred.
[s2-coverage]: https://sentinels.copernicus.eu/web/success-stories/-/sentinel-2-images-the-globe-every-5-days

### Regional imagery routing limits

The optional country mask is derived from public-domain Natural Earth 1:10m
outlines. Its immutable source URL and SHA-256 are recorded in
`styles/imagery-regions.mjs`. Douglas–Peucker tolerance is 0.01 degrees; every
tile corner must remain at least 0.03 degrees inside a selected country.
Small polygons below 0.02 square degrees and polygons outside the regional
bounds are omitted. Border/coastal strips and small islands retain global
imagery. This conservative mask prevents a broad rectangle from selecting
Canada, Mexico, Germany or Italy; it does not certify provider tile-level
completeness or image dates. The mask loads only when high-zoom imagery needs it.

USGS identifies conterminous-US NAIP orthoimagery and coarser 10 m SPOT
coverage for Alaska; this high-detail route therefore uses the conterminous
US. SWISSIMAGE's broader service includes neighboring-country SPOT images
from 2004–2005; the route selects Swiss interiors rather than presenting
that entire rectangle as modern Swiss aerial photography. IGN acquisition
dates vary by location. None of these is a live image or proof of current
rail infrastructure. An image-shaped no-data tile cannot be identified from
HTTP status alone; that remaining limitation is not treated as verified coverage.

### Imagery attribution lifecycle

Satellite attribution follows the successfully returned provider for each
rendered raster texture. Mixed regional/global views, fallback parent tiles and
cross-fades credit every represented provider. Panning back to a cached texture
restores its original credit; a failed request contributes none. NASA credit is
also included while a published polar composite is drawn. The integration uses
the pinned MapLibre 5.24 tile manager's renderable IDs and tile/load/texture identities;
its fixture checks must accompany renderer upgrades. A bounded 4096-entry
provider ledger holds no image bytes, and tile records use a WeakMap.
Unknown provenance retains the full provider credit union. These bookkeeping
updates add no provider requests, reloads, persisted data or cache invalidation.

At source zoom 19, native regional imagery takes precedence. Outside a usable
regional tile, configured Esri imagery crops the corresponding zoom-18 ancestor,
retaining its detail before global fallback. The crop has the same cancellation
and authentication backoff behavior as native Esri requests and adds no stored
Esri cache. Provider attribution continues to identify Esri for these crops.
