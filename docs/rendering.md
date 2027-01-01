# Map rendering and data interpretation

[Documentation index](README.md) · [Project overview](../README.md)

For loading gauge view, see the [dimension reference and sources](loading-gauges.md).

## Style and source architecture

Railway Atlas owns the MapLibre style; data providers supply geometry and attributes. `scripts/build-style.mjs` prepares curated station data and calls `scripts/style/compose-style.mjs`. The composition declares the complete bottom-to-top rendering order, including label placement priority, without copying or editing an upstream style.

| Component | Definition | Role |
| --- | --- | --- |
| Basemap | `scripts/style/sources/basemap.mjs` | En Liberté OpenMapTiles-compatible vector geometry and glyphs |
| Railway detail | `scripts/style/sources/railway.mjs` | Atlas tiles and transformed source variants, with ORM available for failed reads |
| Atlas data | `scripts/style/sources/atlas.mjs` | Published snapshots, curated stations and derived annotations |
| Terrain and imagery | `scripts/style/sources/terrain.mjs` | DEM, contours, satellite and Carto providers |
| Cartography | `scripts/style/layers/` | Atlas-owned land, water, boundaries, terrain, rail views, stations and infrastructure |
| Composition | `scripts/style/compose-style.mjs` | Ordered stack, initial defaults and source-contract enforcement |

`source-contract.mjs` declares the vector source layers and attribute names consumed by the style after adapters enrich them. The build rejects undeclared dependencies. Attributes may be absent on individual features, and this static check does not establish provider availability or completeness. Changing to another OpenMapTiles-compatible provider requires confirming the actual schema and coverage as well as updating its URL and attribution.

Layer metadata declares groups, view restrictions, setting requirements, background suppression and whether text can be localized. The application reads those declarations; a compatibility adapter handles previously cached styles without metadata. Separate owner, axle-load and loading-gauge sources retain their independent loading and shared byte-cache behavior.

At z0–6, `loadingLow` and `axleLow` use the same
`track_railway_line_low` URL and layer as `gaugeLow`. Loading gauge
uses the stored attribute. The axle adapter interprets shared fields on
a copy. A group identifier cannot address a way lookup. During a style
transition the old standard overview can still render unknown lines.
The composition test pins both new URLs and source layers, then restores
exactly those previous names to compare with the historical digests.
The generated atlas category follows the new layer. Both categories
are checked separately along with the existing G2 paint guard.

The migration regression manifest in `tests/fixtures/style-composition-baseline.json` records ordered layer hashes, source hashes and root rendering settings. Changes to paint, filters, zoom limits, label placement, embedded station data or ordering require deliberate review and baseline updates; `atlas:*` metadata and the project description are excluded. Browser checks complement this definition-level comparison with actual rendering. The initial refactor preserves the reviewed Infrastructure integration's cartography.

## Map startup

The page starts the application, style, label code, PMTiles and contours in
parallel. The HTML starts one style request and hands the response to the
entry module when their full URLs agree. This avoids a second download in
WebKit while preserving early discovery. If the entry never claims it, the
page abandons the read after 20 seconds. A late or differently versioned
entry reads its own URL. The browser checks WebGL availability before
requesting a renderer.
When Canvas is selected it can download while the style is still arriving.
The style has a 20-second deadline. A lost connection gets one fresh read
within that deadline if the browser is online. HTTP errors and invalid JSON
reach the map status immediately. Timers cover the response body and clear
on completion. Opening the map does not require `AbortSignal.timeout`.

`node scripts/check-startup-preloads-browser.mjs` checks that the style,
labels, contours and PMTiles start before the application entry finishes.
In Chromium and WebKit the Canvas check holds back the style response while
the renderer downloads, then requires one request for the pinned style.

If the entry module stalls for 20 seconds, the page shows a reload message
and can still recover when the file arrives. Once the entry starts, required
scripts and the selected renderer files each have a 20-second deadline.
A missing or stalled WebGL library or stylesheet starts Canvas without
changing the saved renderer preference. A stalled shared dependency or
Canvas module reports a loading error and cannot mount a late second map.

WebGL includes the empty drawing and measuring sources and their layers
in the first style. This avoids a full style copy for each tool layer.
Saved drawings and unfinished work populate those sources once the style
is ready. Contour sources reload only if the selected units have changed
since the style was prepared.

The contour worker starts independently of the map. If its initialization
request fails or times out during navigation, Atlas logs a warning and keeps
the railway map available. Individual terrain tile failures still reach
their callers.

Canvas compiles just the layers enabled by the current settings, across
all zoom ranges. Drawing, hit testing and platform measurements share
each layer's geometry expressions. A style replacement builds a fresh set
so changed filters, paint and newly enabled layers take effect together.
The full layer list remains available to the feature inspector.

In Canvas, an area containing the click has zero distance everywhere
inside it. A visible circle painted over that area can still be selected.
Within the same feature and station priority, the nearest painted marker
above the fill wins. A hollow marker only takes precedence on its stroke.
The seven-pixel search margin helps locate nearby features without
giving them this precedence. This keeps equipment inside a substation
and points inside a mapped platform separately inspectable.

The polar overlay loads on the first globe view. The 3D worker starts on
the first mesh request. Service mode shares one timetable manifest request
with a 15-second deadline and tries again on re-entry after a failure.
Branch lines and axle loads share their snapshot index. Cancelling one
tile releases its wait while other tiles can finish reading the same data.
Pending bundles stay shared even when the decoded cache fills. A stalled
index or bundle is released after 20 seconds so a later view can try again.

## 2D mode without WebGL

The map uses Canvas 2D automatically when WebGL cannot start. Use **Settings → Disable WebGL** to choose it on a browser that supports WebGL; the preference stays on that browser. Clearing it retries WebGL where available. In 2D mode the globe and pitched terrain mesh are unavailable; flat hillshade and contours still work. The installed app can reopen its saved interface and edit local drawings without the network, but that does not cache all remote maps or data for offline use.

**More detail** evaluates layer visibility at ground zoom plus the chosen detail
level in both renderers. In Canvas 2D, source selection, drawing and picking
share that layer zoom, while projection, measurements and CSS stroke sizes
retain the ground camera. Returning to normal detail hides and no longer
requests layers below their thresholds.

For the 2D map, the Terrain setting paints a map-anchored
approximation of the existing hillshade in the same layer order. It computes
uphill and downhill illumination from the shared repaired elevations rather
than downloading a new relief dataset or reading the color of the basemap.
The Canvas tile queue handles its lifetime; the contour path shares the
same elevation cache. Shading is bounded at 128×128 pixels per canonical tile and uses one-sided
differences at tile boundaries; it does not request neighbors just to shade
an edge. The original elevation resolution is available to contours and
profiles. The output is flat relief, not a pitched terrain mesh.

The 2D map supports fixed-camera recovery for already visible
failed tiles and metadata. A first transport failure can retry on the browser's
reconnect signal. Otherwise transient failures retry with bounded delays and
respect any provider Retry-After. Healthy and already in-flight data are
left alone. The failure stays visible until the retry succeeds or the tile or
source leaves the current view. An isolated bathymetry failure warns only
about incomplete seabed shading.

## 3D land and seabed terrain

The map's native MapLibre raster-DEM terrain mesh activates when the camera is
tilted (including the 3D map button), provided **Terrain, seabed and contours**
is enabled. An overhead view does not request the additional mesh tiles.
The map control uses a vector mountain/bathymetry glyph (with a native
pressed state and accessible label). At continental/globe scales, true 1x
heights are smaller than the screen can resolve. A deliberate press of that
control focuses the *current map centre* at zoom 12.3 (plus More detail's zoom
offset), without jumping to a different location; a closer existing zoom is
left unchanged. This makes 3D hills and sea-floor slopes distinguishable
rather than just changing perspective over an effectively flat world.
The 3D button retains its **60° initial pitch** and touch/keyboard gestures can move
the camera to **85°** (down toward the horizon), rather than limiting it to
MapLibre's default 60°. Greater-than-60° pitch is experimental in MapLibre
5.24 and can reveal renderer defects. The pitch limit is **not** used as a
network-load throttle: at pitches above 65°, Atlas uses MapLibre's native
source-tile level-of-detail algorithm to progressively request *coarser* tiles
toward the horizon. MapLibre's LOD configuration uses a maximum span of 11 on-screen
zoom levels and a 2.0× high-pitch to overhead tile-count ratio target;
the terrain source uses a steeper 12-level span and 1.5× ratio. A **larger**
span tells MapLibre to reduce zoom level faster as distance increases. The original 9.314/3.0 MapLibre LOD parameters are
restored below this pitch and when returning overhead. MapLibre also bounds
each source's completed tile cache to 96 entries; this **does not hard-cap
active tiles**, but prevents indefinite offscreen cache growth. These are LOD
and memory budgets, not geographic cutoffs: distant data stays available
at lower resolution, without intentionally creating blank tiles or false
zero-height elevations. A style/source replacement reinstalls this policy.
Returning overhead leaves the focused zoom in place. The 3D button can enable terrain after that setting has been turned off;
returning overhead or disabling terrain removes the mesh. Pitched camera
settings persist through the existing view/session restore. Map, satellite and
hybrid textures and the existing signed above/below-sea contours drape over the
mesh. The settings panel discloses a **3× vertical scale by default** so regional
views (including Himalayan terrain at zoom 7–8) show meaningful elevation.
1× restores actual proportions; 2× and 5× provide milder and stronger
presentation. The selection is validated against those four values, saved
with display settings, and can be shared in the URL. It changes MapLibre's
mesh exaggeration, never source DEM bytes, feature positions, contour numbers,
or independently sampled profile/measurement heights. MapLibre's own
`queryTerrainElevation` reports *exaggerated* values by definition and must
not be used for physical measurements when the scale is not 1×. Switching
scales while the map is tilted updates the existing terrain source without
changing the camera or the base/rail style layers. An overhead view requests
no additional 3D mesh tiles.

`terrain3d` is separate from the existing `relief` hillshade DEM and the two
seabed contour sources. `styles/terrain-3d.mjs` exposes a bounded, abortable,
cached `atlas-terrain://` tile protocol. `styles/terrain-3d-worker.mjs` performs
the Terrarium PNG composition off the UI thread, falling back to local canvas
rendering if the worker fails. Both paths reuse the repaired Mapzen DEM.
At zoom 10 or below the DEM retains ETOPO1 seabed heights; above that its
high-resolution ocean cells are zero. The mesh keeps fine land heights but
replaces sea cells with bilinear z10 samples **only within** independently
mapped `water.class=ocean` vector polygons, including island holes. Below-sea
inland locations must never be flooded or treated as ocean. The coarse seabed
is informative relief, not survey-grade soundings; missing or impossible
heights fail explicitly instead of becoming artificial sea-level flats.

The 3D composition boundary accepts square 256- or 512-pixel height rasters
with pixel-centred samples spanning the same XYZ tile bounds, in metres. It
bilinearly samples them onto the existing 256-pixel mesh; native source caches
remain unchanged. This normalization is neither extra surveyed resolution nor
a datum conversion. Positive-weight invalid samples fail, rather than being
averaged into plausible terrain. Ocean classification remains the independent
256-pixel polygon mask; signed land and sharp inland steps remain intact.
`installTerrain3D` accepts an optional `seabedDem` reader so future land-provider
changes can retain independently identified bathymetry. Its default is the
current repaired DEM, and its recovery policy remains Mapzen's z10/zero-ocean
contract. A new provider still needs a verified datum, validity and recovery
policy before activation; no replacement endpoint or shoreline smoothing is
selected by this change.

Source availability and render compatibility have separate checks:
`tests/terrain-3d.test.mjs` verifies signed-height blending, mask boundaries,
source selection and pitch/relief activation; `tests/startup*.test.mjs` checks
lifecycle integration. Rendering beyond Web Mercator at the extreme poles
remains the separate custom polar renderer, not this raster mesh.

## Hidden-layer tile clipping

The pinned MapLibre 5.24.0 painter prepares clipping masks before its layer
dispatcher checks visibility. Atlas installs an instance-local guard from
`styles/map-controls.mjs` immediately after constructing the map. It uses the
same `layer.isHidden(transform.zoom)` predicate before any stencil mutation;
visible calls retain their original receiver, arguments and return value.
Every call rechecks current zoom/layout, including after style replacement.
MapLibre creates a fresh painter after WebGL context restoration; the same
guard is reinstalled on its synchronous public `webglcontextrestored` event
before the next scheduled frame. Normal context recovery is left intact.
The immutable vendor bytes and shared painter prototype remain unchanged.

This relies on a pinned private renderer boundary. A missing method or transform
fails explicitly during startup and requires compatibility review when upgrading
MapLibre. The guard is idempotent on the same painter. Its already-precached
module and all versioned shell imports advance together; existing workers fetch
the new complete shell on navigation while older tabs retain their own version.

Decision regressions execute the actual pinned painter with synthetic GPU
submission and compare visible dispatch and abstract stencil coverage. The
fixture-only painter check selects the original method or the actual production
installer for one measured transition and seven exact nonempty pixel comparisons,
including visibility/zoom, source switches, stencil resets, globe and terrain.
Both arms prepare with the current app. This is bounded compatibility evidence,
not a historical schedule replay or a statistical performance claim. The normal
controls check retains its real-idle predicate and 60-second deadline.

## Completed worldwide OSM station-marker source

The website uses the [selected station release](data-maintenance.md) from
`station-points-extract-data` or `station-points-data`. It requires a verified
complete topology with at least 32 regions, a matching z3 bundle index and
a nonzero inventory. It never imports partial work from `station-points-work`.

Both renderers read a coverage bit for each z3–7 tile. An empty tile needs
no request. A populated tile costs one gzip file at the requested zoom.
Crossing tile boundaries can mean more requests than fetching a whole z3
bundle, but avoids downloading four unused zoom levels. Up to six transfers
can run at once. Readers share each transfer until the last reader cancels.
The cache holds at most 64 decoded tiles and 16 MiB. Each station file has
a 20-second deadline, including the body. A tile's deadline also covers the
queue and any fallback.

An older index or invalid optional coverage uses the complete bundles.
If a tab outlives the published generation (HTTP 404 or 410), it can still
read the requested tile from a bundle. A missing expected tile, malformed
response or transport error follows normal station recovery. Only confirmed
absence in the snapshot returns an empty tile.

Matching a marker to a departure board is separate from choosing the
name to draw. The worldwide station build retains complete, single-valued
`official_name` and `uic_name` tags up to 256 characters when distinct
from the primary name. Punctuation alone, a seven-digit UIC number or
an exact repeat of a UIC or railway reference, operator or network cannot
provide a supplementary match. It also keeps an assigned two-letter `addr:country`
when `is_in:country_code` is absent or agrees. For the additional evidence,
require the complete timetable spelling and corresponding rail, tram,
metro or funicular mode. A country suffix on the primary name or an alias
can match only the recorded code in parentheses. No code comes from a
station reference, language or neighbouring station. The usual primary
matches rank first. The same 400 m radius, two-stop limit and nearby-only
status apply. Changes to these labels invalidate both in-tab caches.

The z3 station grid has 4,096 units across 45 degrees. Rounding can
move the drawn centre more than the 400 m departure search radius.
To centre stop lookups and coordinate-based journey links, station
tiles include `location_e6`. The longitude and latitude in millionths
of a degree are each reduced modulo 12,000. Multiply the first
remainder by 12,000 and add the second. Read the copy nearest the
selected point on each axis. The period exceeds the largest grid
step at every station zoom and divides 360 degrees exactly. The result
preserves a mapped point to within half a microdegree per axis. Older
tiles and invalid values keep the old position.

These tiles retain the numeric MVT feature ID, `osm_type` and the
promoted `id` such as `node-123`. The redundant string copy `osm_id` is
absent in new tiles. Use the typed identity, since a node and a way can
share a number. The build rejects inconsistent IDs. The marker geometry
and the independent full station records keep their original roles.

Before that release exists, all original curated/provider/basemap station
marker layers remain active. Once verified, `stationWorld` supplies independent
circle markers for every station in that OSM source from zoom 3 through 11,
including overzooming the published z7 tiles. Collision-selected station
**names** remain in the existing provider/curated layers. The new markers
paint above level crossings, but below accepted place-name paint, as required
by the station/crossing ordering contract. The old low-zoom dots and
error-fallback circles are then suppressed to avoid duplicate markers; detailed
provider dots remain from zoom 12.

Across all nine views, station locations use subdued neutral hollow rings.
Their outer diameter, including the outline, equals the standard single-line
width at the current zoom: fill radius is 40% of that width and the outline is
10%, so `2 × (radius + outline) = line width`. Former stations retain their muted
brown outline. This applies to curated, provider, worldwide and fallback points.
No locations are thinned or tied to name collisions; tap tolerance is unchanged.

The line builder and marker sizing share the existing overview and mainline
width stops. Numeric zoom updates preserve the exact overview/detail handoff
at zoom 7 without changing the railway widths. For example, ordinary markers
are 1.71 CSS px across at zoom 6.6, 1.84 at 7.8 and 2.41 at 9.7. Service uses
the ordinary single-service stroke from zoom 7 (2.24 px at 7.8); parallel route
bundles do not enlarge its stations. Station records lack per-track siding,
dual-gauge and timetable-frequency width attributes, so those individual
variants are not inferred from station names or proximity.

Service route colours additionally paint above the station rings, while
accepted place names remain above both. Source selection, name placement and
station settings do not change. The shared marker rule applies before the first
frame, during zoom and view changes, and after language reload or source recovery.

If the independent tile source fails, the application restores the previous
markers rather than inventing a completed geographic result. All points in
this source are mapped features, not verified operating services. Extreme polar
locations beyond Web Mercator need their own native rendering before an
exhaustive source can claim completion.

## Station, crossing and place-label priority

Station circles paint above crossing dots and × marks. Accepted city,
settlement and state labels still paint above those circles, while crossings
retain their former symbol-collision priority over place labels.

Inspector links to OpenStreetMap objects, locations and service relations,
the two journey links, and the GitHub links in the controls draw their
external-link arrow as a CSS shape in the link colour. Its generated
content is empty, so the accessible name and copied text use the label
alone. Without polygon clipping support only the text appears. A station
location link keeps its focus and indicator if the station tiles later
identify its OpenStreetMap object.

Map clicks use a seven-pixel search radius along each axis. When two
non-station points share the highest inspection priority, a direct hit
on a marker or its label wins over a hit in the surrounding padding.
Among direct hits (or among nearby points if there are no direct hits)
the nearest projected anchor in the clicked world copy wins. Exact
ties keep the renderer's order. Station circles still take precedence
over neighbouring station labels.

For parallel lines in the same WebGL layer at equal priority, direct
hits take precedence over padding. Among these candidates the closest
projected segment wins. Multipart lines are measured part by part,
including clipped endpoints. Offset and translated strokes retain their
render order, with side-by-side services measured using their own offsets.
Identified tracks also compete across layers as described below.

The pinned MapLibre 5.24 renderer separates these requirements through
identical-layout place-label twins. A zero-opacity placement representative
comes before crossings; the original visible label comes after station dots.
[Layout grouping](https://github.com/maplibre/maplibre-style-spec/blob/v24.10.0/src/group_by_layout.ts)
shares one symbol bucket, and
[placement](https://github.com/maplibre/maplibre-gl-js/blob/v5.24.0/src/symbol/placement.ts)
uses its first layer. Both twins share accepted/rejected placement, so the
later paint layer does not revive a label rejected by a crossing. Opacity zero
suppresses drawing, not placement. Source, zoom, filter and every layout field
must remain identical; localization, font fallback and background visibility
apply to both twins. Atlas's initial load and existing language reload use full
style replacement (`diff:false`), preserving family insertion order. This is
required: the pinned [style differ](https://github.com/maplibre/maplibre-style-spec/blob/v24.10.0/src/diff.ts)
adds layers backwards, while the [worker layer index](https://github.com/maplibre/maplibre-gl-js/blob/v5.24.0/src/style/style_layer_index.ts)
groups them in insertion order. A diffed replacement can therefore make the
visible twin the placement representative despite identical final paint order.
The unit regression resolves style-spec from MapLibre's own locked dependency
(currently 24.10.0), not the separate 23.1.0 validator. Atlas ships MapLibre's
hash-pinned prebuilt distribution rather than rebundling that dependency, so
the browser also reproduces the default-diff failure in the exact shipped
renderer and verifies full-replacement recovery and repeated reloads. Any future change to diff-based
application reloads needs a new placement contract and renderer coverage.
No collision-overlap override or extra source request is used.

This is a pinned-runtime contract, checked with production layers and local
MapLibre fixtures: crossing/station pixels at z11–16, crossing/place collision
reversal, and city/village/state glyphs over station circles with paint-order
reversal and restoration. Renderer upgrades must retain these checks.

## Source availability and z7 handoff

Atlas first reads its [worldwide railway publication](rail-snapshot.md).
Both renderers and their derived layers go through the same railway reader.
The ORM address in the style identifies the logical dataset and XYZ cell.
A normal read resolves it to Atlas files without contacting ORM. Only a
failed Atlas read may use the corresponding public vector service.
A cancelled view or a verified empty cell ends the read.

Main lines use the thematic overview below zoom 7 and `railway_line_high`
from zoom 7. The branch-line snapshot instead supplies
branch lines at zooms 4–6 and subway lines at zooms 7–9. A separate, coarsely
generalized Natural Earth railway underlay appears at zooms 4–6 underneath the
thematic strokes. Its thin neutral dashed lines are geographic reference only,
not verified operating status, speed, gauge, electrification or service. The
underlay cannot replace complete mainline data or disguise tile errors; a
visible branch cannot establish mainline coverage.

If both detailed sources fail, rails can be missing even while the
basemap, regional station symbols and Atlas snapshot layers remain visible.
A loaded source is not proof it contains track geometry. The browser map check
inspects actual Wuhan `speed-tracks` rendered features at zoom 7, not just
`isSourceLoaded`.

Known OpenRailwayMap XYZ source metadata is resolved locally, so hidden views
no longer need their own external TileJSON request. Actual tile errors are not
converted to empty success. Each source has a separate request pool so a stalled provider cannot occupy Atlas slots. Each pool limits transfers to six
concurrent requests overall and four per origin, shares same-URL work, cancels
obsolete queued tiles and gives visible geometry priority over derived counts.
Timeouts apply to the transport, starting only when it gets a network slot;
late readers cannot keep a stalled transport running indefinitely. Error-body
cleanup is best-effort and cannot delay or replace the HTTP status, including
terminal access errors and shared-origin provider cooldowns. Provider calendar
dates use the shared maintenance parser: malformed dates cannot invent a
cooldown, and obsolete HTTP dates use UTC and the rolling 50-year century rule.
Existing fractional delay-seconds handling is unchanged. Underzoom
station children load concurrently through the same bounds. See
[loading investigation](https://github.com/c933103/openrailwaystyle/blob/74a135663a96c07397adaaaa9e1eb6b98e2e77c0/docs/investigations/rail-loading-20261007.md).

Failed visible tiles are retried at their own coordinates with capped backoff
(5, 15, 45, 120, then 300 seconds), without discarding healthy tiles or polling
a separate metadata endpoint. A settled source is not proof of success:
recovery requires the particular tile to load. Hidden/offline tabs pause,
and obsolete source/view failures are discarded. Genuine metadata failures
still reload their source metadata. Access errors such as HTTP 403/404 are
not treated as transient outages.

An in-flight expired tile can leave the viewport, enter the renderer cache and
fail there. Returning to that cached tile emits no new error or request. Atlas
keeps weak evidence tied to the exact tile and source instance, so its scoped
station fallback, outage status and eligible retries resume when it is active
again. Offscreen failures do not cause retries or displayed warnings. Successful,
aborted or unloaded tiles and replaced sources cannot inherit stale evidence;
healthy neighboring tiles remain unchanged. Idle reconciliation covers cache
reactivation that happens after the movement event.

Major railway strokes remain a full CSS pixel at the world scale, including
negative camera zoom. The renderer already clamps negative camera zoom to
zoom-0 tiles; the regression checks actual geometry at -0.1, 0 and 0.1 in
both projections and every rail view. These changes neither remove More
detail nor supply an independent worldwide fallback during a provider outage.

## Independent geometry at detailed zooms

From zoom 8, `rail-basemap-reference` draws neutral dashed railway geometry
from the existing OpenMapTiles `transportation` source beneath all detailed
railway strokes. This closes the gap after the Atlas-owned overview ends at
zoom 8: an empty or failed detailed provider must not erase the basemap's
already-loaded rail geometry while stations and crossings remain visible.
Rail and narrow-gauge/funicular/preserved subclasses and the explicitly mapped
metro/light-rail/monorail/tram subclasses are eligible; roads, ferries, aerialways,
platforms and explicit inactive subclasses are excluded. Geometry alone carries
no verified operating status, speed, gauge, power, owner or timetable data.

The reference appears in every rail view on Map, Carto and Hybrid backgrounds;
Satellite-only still hides overlays. It reuses the existing basemap provider
and its viewport tile requests; Carto and Hybrid also load that geometry when
the reference is visible. When the detailed source has settled with no thematic
tracks in the viewport, the status identifies missing detailed coverage only if
a visible reference railway type is eligible for the selected track layer at
the current zoom. The style builder and status share the type thresholds; the
status also respects that layer's zoom bounds and visibility. Light rail,
monorail, tram and funicular references at zooms 8–9 therefore keep the normal
exploration status. At zoom 10 they become eligible for a missing-detail warning.
Actual tile errors retain priority and the existing warning and recovery behavior.
Neither source readiness nor visible station symbols certify railway coverage.

`scripts/check-rail-reference-browser.mjs` uses the real renderer and synthetic
Shanghai rail/metro geometry at zoom 10.9 in a 360×760 viewport. It checks empty,
healthy and failed detailed-source responses separately, plus urban-only views
at zooms 8, 9 and 10 across all nine thematic modes. These cases reproduce
the dependency gap; they do not identify the response served to the reporting
user or establish live Shanghai provider coverage.

## Speed and units

Maximum-speed colouring uses eight bands plus an explicit unknown category.

Atlas stores `maxspeed` in km/h. In generated mainline, branch and metro tiles, resolve `maxspeed:forward` and `maxspeed:backward` separately. A missing tag inherits `maxspeed`. An explicit non-numeric override such as `signals` leaves that side without a numeric value. For former or planned track, resolve the lifecycle-prefixed limits together before considering the unprefixed group. A value on one side of a planned way cannot fill a gap in its former state.

A way with a nonempty `highway` is different. Select the railway
before applying the direction rule. Atlas builders exclude `maxspeed`,
`maxspeed:forward` and `maxspeed:backward` from the railway calculation
on these shared ways. This also applies to a current road or path on a
former or proposed railway alignment. A road crossing a railway on a
separate way has no effect.

- Accept `railway:maxspeed`, `maxspeed:railway` and `maxspeed:<mode>`
  for the exact recorded track mode. Within that set a forward or backward
  override inherits only a common railway limit on the missing side. If
  two keys for the same slot disagree, withhold the numeric result.
- Stage-specific railway keys come first. A plain stage speed such as
  `abandoned:maxspeed` is usable only if the road does not share that
  stage. An unstaged railway limit cannot select between distinct railway
  stages. Conditional, class and switch-route values do not fill gaps.
- The tile fields `speed_highway`, `speed_unscoped` and `speed_scoped`
  preserve the road type, excluded limits and considered rail or stage
  values where present. Mainline chains retain that distinction.
  Keep geometry and state even if no numeric speed survives.

Site assembly also reads every partition of the same versioned way tags
used for inspection. It checks the generation, dates and totals, then
builds `data/shared-speeds.json.gz` for shared tracks and tracks with
independent lifecycle evidence. Its digest
covers the concatenated gzip partitions in numeric order. This includes
ways with no speed tag, since even on these a provider can supply a speed
from another date. Legacy releases without partitions omit this file.

The optional lifecycle list contains versioned positive stage flags and
`stage:railway` values, including on ways without a highway or a speed
tag. Show these separately from the present line's status. Prefixes alone
can refer to an earlier alignment. They do not remove the speed. A positive
flag withholds the present speed and label even if several flags disagree,
versions differ or the mode conflicts. Leave the supplied geometry, state
and other attributes intact. The lookup reports conflicting evidence without
choosing a stage. A retained tile may have been drawn before this check
succeeded. Its number remains labelled as a tile value in the inspector.
If the raw Max speed lookup later finds a positive flag, qualify the number
and operating status even when the compressed list was old or unavailable.
That selection cannot repaint a retained tile.
A missing match cannot establish operation. Earlier files can omit prefixes
or the entire lifecycle list.

On `railway_line_high`, use this observation for a current individual
way in the standard, owner and axle protocols. Keep grouped lines, other
stages, non-way records and ambiguous IDs separate. A different explicit
version, conflicting railway type or uncertain operating status withholds
the number and label. The [provider import](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/import/openrailwaymap.lua#L102-L104)
also uses the rail feature class for preserved and narrow-gauge lines.
For these shared ways use only `railway:preferred_direction`, since the
[provider fallback](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/import/osm2pgsql-openrailwaymap.lua#L934-L942)
can use a road's one-way direction. Provider versions are often unknown. The inspector
identifies the snapshot for a matched way. Missing matches, unavailable
data, grouped lines and older tiles may still show general limits.
If the check fails, preserve the provider tile and its colour. Label a
speed or speed label on an identifiable current detailed track as tile
evidence in all themes. The Max speed headline marks the railway speed
unverified. A successful retry can reveal that an older cached feature
still lacks a shared track correction. Warn on that feature too.
After the 30-second cooldown, a still-visible detailed tile with cached
geometry can recheck the shared list once. Canvas and WebGL keep drawing
the tile during the read. The railway, owner and axle protocols share the
same request. Only a tile with an applicable correction needs repainting.
The recovery check consults the bounded provider cache. It skips evicted
geometry, unrelated tiles and a second failed read. If a panel is still
open, check the rendered line at the original click. Update it only when
the source, way, lifecycle state, version and speed evidence agree with
the recovered observation. This includes a limit or label removed from
the map. When the list calls for no change, it can resolve the warning
without a tile repaint. If a replacement is still missing, keep the
qualification. Closing or changing the selection prevents a late update
to that panel. An absent way cannot establish whether it shares a road
at another date.

Colour uses the numeric limit for `railway:preferred_direction` when available, otherwise the highest numeric limit. Compare converted values before rounding and preserve the selected unit. With no usable number the line stays grey. The `highspeed` classification cannot supply a speed. Directional labels keep the original OSM way orientation through chain assembly. The detailed railway provider supplies its own `maxspeed` and `speed_label` fields.

In source labels, bare numbers mean km/h and `mph` and `knots` are explicit. `A / B` means OSM-way forward/backward, `A (B)` means preferred/opposite and `-` indicates no usable numeric label on that side. These are mapped infrastructure limits. Atlas does not evaluate conditional restrictions or infer timetable or train operating speeds. Old static rows that lost a directional tag require a source refresh. A staged rebuild retains the existing rows until their region is available.

The settings switch between metric and imperial units: imperial colours speeds by round mph bands (< 25 … ≥ 185), keeps both sides of a directional speed label, draws contours at foot intervals and switches the scale bar and detail values.

For example, the published provider rules applied to [way 3510929 v33](https://www.openstreetmap.org/way/3510929/history/33)
produce `300 (270)`. In imperial mode the track reads `186 mph (168 mph)`.
Where a numeric limit exists, convert canonical bare numbers in these pairs
individually and preserve explicit units, placeholders and unrecognised text.
A single speed uses the supplied numeric limit. Existing mph labels and
speed lists retain their source values. In the absence of a numeric limit,
keep the source label. The inspector distinguishes a bare km/h side from
an explicit mph side, as in [way 4081249 v28](https://www.openstreetmap.org/way/4081249/history/28).
For a mixed label without a unit field it only shows an additional conversion
when the chosen number identifies a single source unit within the precision
of the stored speed.

In Max speed the inspector can also show the verbatim speed tags from a
versioned way in the independent extract snapshot. Compare only unambiguous
single-way IDs on present track. A chain, feature number, nearby way or
station cannot identify that track. This comparison does not change colour
or labels. Coverage of the indexed ways cannot establish whether the line
provider drew all of them or uses the same date.

Include every `railway` way tagged rail, narrow_gauge, light_rail, subway,
tram, monorail, funicular, miniature or preserved, even without a numeric limit or with
an explicit lifecycle flag. Keep every tag with a colon-delimited component
equal to `maxspeed` and show the exact key, including notes, vehicle classes,
directions, alternative namespaces, conditions and lifecycle prefixes.
Display the recorded highway, preferred direction and positive lifecycle
flags alongside them. A road limit or proposed value must not be inferred
to apply to a train. Do not evaluate conditions, convert free text, derive
operating speeds or use a way with no match as evidence of absent tags.
State when a partition is unavailable, coverage is partial, a known version
differs, or the matched version has no speed key.

## Station hierarchy

For station tiles a feature keeps the translation returned on that feature.
Another language response can supply a missing name only when the same ID
identifies one feature in each response within the same source layer.
Provider IDs retain their type and cluster suffix. Numeric vector feature IDs
are a separate fallback for features without a provider ID. At zoom 6, copies
from neighbouring zoom 7 tiles share a label when their IDs and positions
agree. Points without usable IDs keep their own names and positions.

The provider’s station size is based on OSM route importance, not passenger numbers. Major stations have first choice of label placement: each importance tier is its own map layer — heavy rail (large, normal, small, then halts), metro, light rail, people movers, monorail, funicular and tram, then former and planned stations from zoom 12 — because MapLibre orders labels by sort key only within a tile, but places layers top-down across all tiles; less complete route mapping can understate station importance. Marker diameter follows the shared line-width rule above rather than station importance.

Zooms 3–6 give reviewed station candidates in `styles/data-src/major-stations.json` priority, with eligibility based on passenger-network role and regional coverage. Zoom 3 preserves its 550 km globe separation and 14-pixel label padding. Regional bands use minimum Mercator separations of 78, 68 and 56 pixels at zooms 4, 5 and 6, and padding of 14, 12 and 10 pixels. Provider stations fill remaining space from zoom 4, so the curated list never caps the worldwide regional inventory. The selection wraps the date line and clamps the poles; globe collision placement still applies. Only one principal station per metro/country enters zooms 3–4. Earlier selections persist, and regional round-robin selection prevents the first region in the file taking all the available space. Additional terminals such as Shinjuku and Grand Central remain deferred when they are too close to Tokyo or New York Penn.

Each generated tier is a separate layer above provider fill at zooms 4–6. Provider duplicates are matched by OSM identity, including aliases and the current cluster-ID suffix, only once the curated replacement reaches its selected tier; stations deferred beyond zoom 6 remain available from the provider. The filter releases at zoom 7 when the curated layers end. Curated names use all recorded OSM translations, `chooseName`/`labelExpression`, and the existing Han-region glyph helpers. The generated GeoJSON is also bundled in the versioned style, so the previous installed worker can cache matching stations before it knows the new standalone file. The app holds that copy outside MapLibre and attaches it only while these labels are relevant, reusing it for language changes. The new worker also caches the standalone file. Curated selection is separate from the provider's mapped `station_size`; panels show its source/basis rather than claiming a ridership measurement. A verified mapped station building can represent a hub whose heavy-rail station point is absent, such as Taipei; its original mapped feature and CC0 point provenance remain recorded in the list.

From zoom 7, regional stations use the provider’s spaced selection without discarding stations classified as small; closer views add more stations with collision spacing. Halts appear from zoom 11, tram stops from zoom 10.

For provider names, metro stations appear from zoom 8 (the first station tiles that carry them), light rail, monorails, people movers, trams, funiculars and tram stops from 10, so a tram stop's name never shows before a metro station's. The provider's size counts routes, so a busy people mover can be "large" and most metro stations "small"; names are therefore sized by mode too: heavy rail and metro by station size, light rail and people movers a step smaller than any metro station, trams, funiculars and monorails smaller still. The independent worldwide location overlay has its own complete point inventory and does not inherit these name thresholds.

Metro tracks are drawn from zoom 7 where data exists (the provider's tiles hold them only from zoom 10); light rail, monorail, tram, funicular and miniature tracks from zoom 10.

Markers and station names are separate at all zooms, so collision and name
selection only affect text. Curated worldwide marker points start at zoom 3,
two zooms ahead of level crossings (zoom 5). The provider contributes station
dots from zoom 4, additional points from zoom 6, and detailed stations from
zoom 8. Every station *actually present in the loaded source tiles* can retain
its point even when its name is deferred or collides. Below zoom 8 the provider
station tiles are selective; rendering every station worldwide at zoom 3 still
requires a prebuilt nationwide/worldwide station-point dataset, not a burst of
on-demand detailed tile requests. From zoom 12 the detailed provider's station
selection and draw priority continue, with the same shared line-width sizing.
Worldwide coverage means global source coverage, not a guarantee that every railway, station or speed is mapped.

The browser has an additional independent station fallback, inserted after the checked-in style is loaded and before localization. From zoom 8 it uses only already-requested En Liberté `openmaptiles/poi` features explicitly classed as railway stations, halts, tram stops or subway stations. Fallback dots paint above level crossings but beneath the ordinary ORM station dots. Both fallback dots and collision-managed fallback names remain hidden while the relevant ORM station source is healthy; they are enabled only inside that source's failed canonical tile areas, avoiding double-rendering nearby but differently positioned station objects in healthy neighboring tiles. Only a metadata failure enables source-wide fallback. A successful tile clears its own failure mask; unloaded tiles, source replacement and language URL changes retire stale masks. Nonretryable station failures retain the same spatial boundary without initiating retries. Names are enabled only from zoom 8. Vetted major-station GeoJSON dots also remain eligible beyond zoom 7 without causing extra ORM name-tile lookups, but draw only on the corresponding station-source failure. All fallback layers respect the station toggle and remain visible in Carto/Hybrid, but not Satellite-only. The basemap can omit POIs at some zooms and regions; curated hubs are selective. **Neither fallback establishes complete worldwide station coverage or operating status.** Issue #175's independently extracted station-point generation remains incomplete and unintegrated until validated for publication. Fallback POIs have only the basemap-provided identity and may link to coordinates rather than a verified OSM object.

### Station tiles changing resolution in Canvas

Canvas can still paint already-seen station points in the portion of the
current view whose replacement tiles are pending. The painter takes the last
complete station snapshot for that source and generation from features it
already decoded. It groups station points by replacement tile, not by name or
the old screen position. A loaded replacement, including a valid empty tile,
takes over that area. A terminal failure retires the old points and invokes the
existing fallback policy; a different source generation cannot inherit them.
No old network requests are kept alive. Distinct world copies are independent
when painted but share the terminal status of their canonical request. The
bounded snapshot declines oversized inputs rather than showing an arbitrary
partial station set. This is a temporary continuity rule, not validation that
a station's source coordinate is on its serving track.

Point-label style resolution is memoized only for identical immutable decoded
provider features, canonical tiles, camera zoom and filter zoom. Feature state
and additional global inputs bypass reuse. Projection, collision and native
font measurement continue to run on the current frame; cache entries follow
feature reachability rather than retaining old decoded tiles.

## Branch lines at overview zooms

Below zoom 7 the provider's tiles hold main lines only. From zoom 4 the atlas adds operating branch lines from its own [branch-line snapshot](data-maintenance.md#branch-line-snapshot), drawn under the main lines in the same colours, so a line such as the Ban'etsu West Line no longer disappears when zooming out. The snapshot is filled region by region (Japan first); regions not yet fetched show main lines only below zoom 7. Metro lines (`railway=subway`) come from the same snapshot at zooms 7–9, drawn like the detailed tracks in every view (bridges, tunnels and dual gauge included), since the provider's tiles hold them only from zoom 10; regions not yet fetched show metro lines from zoom 10. Train protection on these lines is read from both `railway:<system>` and `railway:train_protection` tags. In refreshed snapshots the first three distinct, uncontested systems occupy adjacent colour bands, matching the provider's three-slot limit. Additional list values and conflicts remain available in the infobox. Earlier snapshots require a regional refresh to gain the additional fields.

## Selecting overlapping track segments

A click or tap can hit a crossing above a track or a signal beside a
platform. Use **Objects here** to switch between the visible records.
A list of tracks alone uses **Track segments here**. Services alone use
**Service segments here**. Each list is a native select that also works
with the keyboard. The chosen record supplies its own details and links.
A symbol reached only by the WebGL search margin cannot hide a direct
track hit. Canvas tests symbols against their painted bounds.

Both renderers rank track hits within their slots, keeping point and
service priorities. Direct hits come first, then the nearest projected
segment in the clicked world copy. Distances rounded to 1/64 of a CSS
pixel break ties by current state, stable identity and source. Repeated
tile fragments and system strokes share one entry per way and state.
Grouped lines remain separate from individual ways. A repeated service
group can still have different segment or frequency evidence.

Changing language or units keeps the chosen record. On a renderer change
the map looks for the same identity at the saved location and reads fresh
details from visible features. A neighbouring way or a different state of
the same way cannot take its place. The available choices describe the
current map and zoom. They cannot measure the number of physical tracks
or reveal geometry missing from that view.

## Train control levels in Atlas tiles

In Train control, selecting a detailed track, an individual branch or an
individual regional lifecycle line can also read a separate OSM observation.
The ID must identify one way. A grouped line cannot borrow its first
member's tags. The lookup preserves the key and value, including direction,
source and stage qualifications. For example, a construction-stage ETCS tag
can be visible alongside a negative on today's line. Neither changes the
colour of the selected line. Check the dates, version and stage before
comparing the two sources.

The keys include [SOP](https://wiki.openstreetmap.org/wiki/Key:railway:sop)
protection, automatic train operation and working methods such as
[staff and ticket](https://www.artc.com.au/uploads/ANSY-506.pdf).
A [radio network](https://wiki.openstreetmap.org/wiki/Key:railway:radio)
can support several uses. Its presence alone cannot identify a protection
system. Unprefixed tags and local codes are shown as recorded.

A partial snapshot, a missing way, an unavailable file and a matching way
without recognized keys are distinct outcomes. None proves absence of
protection. Only the selected way's partition is requested. Further
selections can reuse it. Late responses cannot replace a newer selection.

The control bands group protection systems by family and transmission
method. Two levels can share a colour. For example, ETCS levels 2 and 3
share the radio-based shade. Atlas keeps ETCS 1–3 and CTCS 0–3 distinct
when a level is specified in the system tag or in the level accompanying a
listed system. Repeating the system in both forms uses a single slot.
An unspecified ETCS or CTCS level does not identify a transmission method.

The [provider's code table](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/features/train_protection.yaml)
also distinguishes KTCS-1, [KTCS-2](https://english.kr.or.kr/sub/info.do?m=0305)
and KTCS-M for metro lines. The provider encodes both `2` and `1;2` as
`ktcs_2`. The original level list cannot be reconstructed from that code.
Atlas-built tiles use one KTCS band and retain multiple variants separately
in `ktcs_variants`. Construction and other stages stay separate.
[Kavach](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2313758)
is an Indian automatic train protection system. Its code covers multiple
versions. The KTCS and Kavach colours identify the variant or system.
They do not specify a level of supervision, a safety rating or compatibility.

A negative for an individual system applies only to that system. A
case-insensitive `no`, `none` or `no train protection` in the list applies
to the way. If direct and listed evidence disagree, or one system has
both positive and negative values, the inspector identifies the disputed
code under **Conflicting protection tags**. The bands omit disputed systems
and keep the remaining ones. A list containing only `yes` records protection
with the system unspecified. Alongside named systems it adds no extra band.
Absence of tags leaves protection unknown. Older snapshots and provider
tiles may already have discarded the individual tags needed to detect a
conflict. The map cannot establish which systems are operational.

In the provider's grouped and detailed railway tiles, a lone `none` can
result from a negative for just one system such as `railway:etcs=no`.
The [provider importer](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/import/tags.lua.mjs#L29-L37)
can produce this code even where a separate list names another system.
The tile alone cannot distinguish those cases. Show the code in details
and leave the overall status unknown. Treat the construction code
independently. Atlas-built lines retain their explicit list declarations.

Track circuit block (TCB) and track warrant control (TWC) describe
operating methods. Either can be recorded alongside protection such
as I-ETMS. Their colours are independent of the protection scale.
The inspector separates operating methods from protection, including
equipment being installed. Atlas-built tiles accept an explicit `yes`
on `railway:tcb` or `railway:twc` and the corresponding list values.
An explicit denial of one method applies only to that method. A list
that separately denies protection can still name an operating method.
Older tiles may have lost one of these statements.

Multiple explicit levels on one system appear together in its details.
They do not establish which equipment is in use. Unrecognized codes remain
separate. The map can draw up to three bands and the inspector can show
additional codes when supplied. Provider tiles and older snapshots may
have grouped or omitted levels that the reader cannot reconstruct.

### Protection at other stages

An operating track can carry equipment at several stages. For example,
`railway:etcs=no` together with `construction:railway:etcs=2` records
ETCS level 2 under construction. It supplies no current ETCS band. Atlas
branch, metro and mainline tiles retain direct system tags, the protection
list and its qualifications under each of `construction:`, `planned:`,
`proposed:`, `disused:`, `abandoned:`, `removed:`, `razed:` and
`demolished:`. The inspector groups them under the corresponding heading
and shows their original values with the common prefix removed. Conflicts
are checked within each group. A negative alone adds no installation.
These tags describe the equipment independently of the track's status.

Adjacent mainline segments with different recorded stages stay separate.
Existing tiles without these details still work. The detailed provider can
give a construction code without the original tags. A missing row after
changing zoom does not establish that equipment is absent or work is over.

## Railway overview identities

The provider's [overview view](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/import/sql/railway_line.sql#L181-L244)
collects and merges lines with the same displayed attributes. Its minimum
member ID can appear on several different lines. The Infrastructure,
Service, Max speed, Train control, Power, Gauge, Loading gauge, Axle load
and Owner overviews use those IDs only as group identifiers for selection
and rendering. Opening a grouped line cannot identify a single source
way or fetch that way's speed or loading qualifications. The track selector
keeps an overlapping individual way separate even when the IDs coincide.
Atlas branch and metro features can identify individual ways in the same
view. The source and layer identify the distinction at any displayed zoom.

## Track gauge in generated overview tiles

Numeric widths are in millimetres. Standard gauge means 1,435 mm. The
descriptions `narrow` and `broad` cover multiple widths, so the overview
retains the description for inspection and leaves the width unknown. Each
gauge of a dual-gauge way is interpreted independently.

The [OSM gauge tag](https://wiki.openstreetmap.org/wiki/Key:gauge)
uses millimetres without a suffix. The [detailed provider's numeric
conversion](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/import/sql/tile_functions.sql#L1-L11)
only fills the numeric field for whole numbers. Where the text survives,
Atlas also reads a positive decimal width, an explicit mm suffix or
`standard`. The text takes precedence over a conflicting derived width.
Descriptions such as `narrow` and `broad` have no colour for a specific
width. A label with a known width on one side keeps any description on
the other, for example `1435 mm / narrow`. Two descriptions alone have
no numeric label. A tile that only supplies a positive numeric width
can still show that width in the legend and details.

For a longer list, the map draws the first two entries in source order.
The track details show every entry supplied by the tile. Atlas keeps the full
semicolon-separated list in `gauges` so adjacent ways that differ only in
later entries remain separate when building mainline chains. Detailed tiles
may supply a comma-separated list or individual slots. The detailed
[provider view](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/import/sql/tile_views.sql#L48-L54)
also includes the first three entries separately. When those fields match
the list, Atlas preserves punctuation inside each entry. For example,
`610,1067` in one field stays verbatim. The panel cannot establish two
measured widths from that punctuation. Separate entries appear with
semicolons in this case. For a comma-separated list without matching
fields, the original boundaries may be ambiguous. A tile with missing
entries cannot recover them without a source refresh.

## Railway structures and track counts

Bridge outlines and tunnel dashes from zoom 7 (the upstream zoom 0–6 overview tiles carry no bridge or tunnel data), or with the track itself for light rail, tram and other urban kinds (zoom 10); click a railway for recorded speed, voltage, frequency, gauge and operator.

Atlas counts parallel tracks from mapped geometry in the browser (`styles/track-count.mjs` and `styles/track-tiles.mjs`). Several tracks may share one mapped centreline. The counter uses the mapped lines and does not infer a number from a `tracks` tag. From zoom 14 the Infrastructure view puts a boxed number on the middle track of each group of running tracks that keep alongside each other (each within 30 m of the next; between two tunnel tracks 12 m, or 35 m for tracks of the same named line). Sidings, yards, spurs and crossovers are not counted; the count is the most common one over about 300 m along the line; counts use a zoom-14 railway tile and its available neighbours (a separate `atlastracks` source), so they are the same at every zoom; inside the provider's station areas (areas holding only subway stations leave surface tracks labelled) running tracks are not labelled. Tracks in tunnels count with those beside them on the surface or on viaducts (a line quadrupled with one pair underground, like Keiō's or Odakyū's, or the Ueno–Tokyo Line above the Shinkansen, is one group); a group wholly in tunnels has a grey-blue badge. Light rail and trams are grouped only among themselves (a light rail pair beside a main-line viaduct, as north of Choy Yee Bridge in Tuen Mun, is two pairs). Two ways of a line drawn on the same plan line for more than one probe are two tracks (tunnels stacked one above the other, as south of Austin), while ways meeting end to end are one.

Atlas also samples running tracks that cross the tile without a mapped vertex inside. A straight line can enter and leave between two points in the tile buffer. Each piece is checked separately. A badge on a tile boundary belongs to the tile on its right or below it.

A question mark after a count means a railway or station input to that tile was unavailable. The number can change as well as the distinction between running and station tracks. Both renderers use the same label expression. The partial flag applies to all counts on the affected tile because a missing input can alter joins and station areas across it. Complete inputs remove the flag on the next successful count. A complete tile can still omit tracks in the real world. A missing badge can result from placement, zoom, missing data or the counting rules.

Stations get their own amber badge: every track across the station's area (or within 100 m of a station with no area), including sidings because platform and passing tracks are often mapped that way. A yard, spur or crossover designation excludes a track from station counts even if the same service list also says siding. The counter checks complete semicolon-separated roles, ignoring case and outer spaces. The number is the most tracks one cross-section meets, smoothed over three sections 20 m apart. Tracks on every level count, underground platforms included. One badge per station and kind of railway it serves (an area shared by a light rail stop and a main-line station, like Ho Tin and Tuen Mun, has one for each, counting only that kind's tracks; tram stops have none), written by the tile holding its point and placed inside that tile (on its edge if the widest place lies beyond); it is always drawn, even over a station name. The provider draws one area for a whole stop area group, so differently named stations can share it (Shinjuku and Seibu-Shinjuku, whose area takes in the JR tracks beside it; Nagoya, Kintetsu-Nagoya and Meitetsu-Nagoya). There each surface station of a kind has its own badge, counting its own lines:

- A line goes by its operator, using the provider's operator colour, or by its name where it has no operator. A way with neither (a siding, mostly) takes the operator of the track it leaves.
- An operator's tracks go to the station of that operator in the area. Without one, they go to the station nearest most of their length there.
- Subway stations in such an area count with the surface stations, as the tiles do not say which subway line serves which station.

Station areas and points are read from the same nine tiles as the tracks, so an area reaching into a neighbouring tile is seen whole.

Ways mapped as plain track that are not tracks of their own are recognised from the geometry before counting, since such ways are often left without a `service` tag worldwide. A connector is a way whose ends both leave other tracks at turnouts and which moves across the parallel tracks beside it between its two ends: a single or scissors crossover up to 800 m long, longer than any real one, as a crossover is two turnouts end to end (Tuen Mun's TX32 legs, about 170 m long, were counted as two extra station tracks). It counts neither on the open line nor at a station, as `service=crossover` does. A longer way that ends up on the other side of a track, such as a flyover's approach or a third track, stays a track. A way that runs beside another for half its length or more stays a track, such as a loop or a siding between two tracks. A stub is a way without a `service` tag, shorter than 1.5 km, that leaves a track at a turnout and ends in nothing: a siding or spur. It does not count as a running track on the open line, but still counts at a station (a terminus's platform tracks). Ends at the edge of the tiles read are left alone. Tagging such ways in OpenStreetMap (`service=crossover`, `siding`, `spur`) remains the better fix.

Checked against known track counts in Tokyo, Ōmiya, Takasaki, Nagoya, Hong Kong, Hualien, Berlin, Paris, London, New York, Zürich and on single-track lines; results follow how completely and consistently tracks are tagged in OpenStreetMap.

## Railway lifecycle

The [OpenStreetMap rail mapping guide](https://wiki.openstreetmap.org/wiki/Open_Rail_Map#Tag_life-cycle)
documents a former alignment as `historic:railway=narrow_gauge` on a path.
[Demolished railways](https://wiki.openstreetmap.org/wiki/Demolished_railways)
also describes overlapping usage of `railway=dismantled` and `railway=historic`.
The regional layer groups these observations as **former**. That category
does not say when a line closed or how much of it survives. A mapped plan
uses the proposal pattern without implying authorization. Select a line to
see the source spelling. A plain **railway** type means that this observation
did not identify a more specific mode. A road limit on the same way cannot
establish the railway's speed. Coverage depends on source date, and the
detail provider can make a different selection at zoom 12.

A lifecycle field can itself contain a status. For example, a mapped
siding with `abandoned:railway=disused` is evidence of a former alignment.
Those words alone do not identify how much track remains. The inspector
retains both words and shows a more specific mode only if that chain
identifies one, such as a linked `disused=narrow_gauge`.

The lifecycle colours describe alignments. Station footprints, platform
edges, turntable rings, building and bridge outlines and mapped land areas
are not inferred to be running lines. A closed rail loop or a line across
a bridge can still be an alignment.

The general name on a way can be the name of a road, trail or bridge sharing
the railway alignment. For an inactive track with a distinct `name:railway`
or `name:railroad`, Atlas labels the railway with that recorded name in every
language. Translations of the general name can describe a different feature.
If the two railway keys agree with the general name, the normal language
selection still applies. If they disagree with each other, the panel shows
both and the ordinary name or reference remains the label. This depends on
which fields a source supplies at each zoom.

The upstream railway tiles exclude planned/construction lines at zoom 7 and former infrastructure until still higher zooms. A **published worldwide lifecycle snapshot** fills that gap without sending viewer requests to Overpass. Railways under construction appear at every zoom, proposed railways from zoom 5, and former lines from zoom 7. Metro lines in any state start at zoom 7. Light rail, monorail, tram, funicular and miniature lines start at zoom 10. A preserved railway without its own lifecycle evidence does not indicate a closure. Earlier snapshots can lack miniature and preserved ways. The snapshot tiles start at zoom 5; `scripts/build-overview-tiles.mjs` derives zoom 0–4 tiles holding only construction from them during the site build. The snapshot continues unchanged through zoom 11, and the ordinary detail tiles take over at zoom 12. Full way geometries cross viewport and extraction boundaries without clipping gaps.

Very short portions of an inactive railway can be smaller than a pixel.
At zooms 10 and 11 newer snapshots use [finer coordinates](data-maintenance.md#railway-lifecycle-snapshot)
for paths that would otherwise round to one point. Some still round to a
point on both grids. A short dash may also be hard to see. The source
download retains the mapped line in these cases.

Lifecycle patterns are shared between style and SVG legend: construction uses long blocks; proposed uses spaced round dots; disused uses dash-dot; abandoned / removed uses sparse paired dashes. The same patterns apply to regional and detailed data, including the speed view.


See [snapshot maintenance](data-maintenance.md#railway-lifecycle-snapshot) for extraction and publication.

## Satellite and hybrid backgrounds

Satellite shows [EOxCloudless](https://cloudless.eox.at) imagery alone (Sentinel-2, 2025 edition, 10 m per pixel; EOX IT Services GmbH, CC BY-NC-SA 4.0, free for non-commercial use with attribution). Hybrid draws the railways, stations, track counts and level crossings of the chosen view over the imagery; the drawn base map (land use, roads, places, terrain and planning context) is hidden in both. The imagery source stops at zoom 14, close to its own resolution, and is enlarged beyond; EOX's free service applies rate limiting under heavy load.

## Terrain and boundaries

Station symbols use orange markers and bold names with halos, while retaining collision spacing. Regional boundaries use OSM admin levels 3 and 4 where the basemap supplies them.

On the drawn map, **Protected areas, heritage & jurisdictions** also
controls finer administrative lines. Thin grey dashes follow the detail
in the [OpenMapTiles boundary views](https://github.com/openmaptiles/openmaptiles/blob/2926ede4962a867088218c10f7c00ad1537b259b/layers/boundary/boundary.sql#L522-L621).
Levels 5 and 6 enter from zoom 7, levels 7 and 8 from zoom 11, and levels
9 and 10 from zoom 12. Subdivision conventions differ between countries.
Local boundaries marked as maritime, disputed or claimed are omitted.
Missing flags cannot establish legal status. Indigenous territories have
a separate representation. Local lines stay under the railway and do
not intercept clicks. Country and regional outlines remain on the base map.

Land and seabed shading comes from [Mapzen Terrain Tiles hosted by AWS](https://registry.opendata.aws/terrain-tiles/), including NOAA ETOPO1 bathymetry. See [terrain credits](../styles/terrain-credits.html) for source credits.

The sea also has a continuous depth palette: pale turquoise near sea level,
then progressively bluer at 20, 200, 1,000, 3,000, 6,000 and 11,500 m below
sea level. It reveals shallow reef platforms and atolls where the elevation
data resolves them, including around the Marshall and Spratly Islands, without
requiring OSM reef tags. Existing hillshade and labelled contours remain above
the colours; fine/deep-water lines are fainter so they do not obscure the depth
surface, while shallow and index contours retain more weight. All three follow
the Terrain, seabed and contours setting; satellite
and hybrid retain their imagery.

The measurement and profile reader interpolates between pixel centres on
the native Terrarium grid. A sample within half a pixel of a tile boundary
draws on the adjoining tile and, at a corner, up to four tiles. Longitude
wraps at the date line. Only the northernmost and southernmost rows have an
outer edge. Missing neighbours or incompatible grid sizes leave a gap. All
samples in one request share the same tile work. Additional reads discovered
after decode share the original time limit for reading and repairing the DEM.

The reader checks each contributing Terrarium pixel
before interpolation, including when the optional repair times out. A fully
transparent pixel or a height outside −11,500 to 9,000 m leaves a gap. A
neighbour with zero weight cannot create a gap. Land can be below sea level.
The ocean mask selects the coarser depth source and a final positive ocean
height is unavailable.

Depth tiles reuse the existing repaired DEM cache and stop at source zoom 10,
because finer Mapzen tiles lose the seabed values. The basemap's ocean polygons
mask the colour through zoom 14, keeping island holes, lakes and dry land clear.
Only the ocean layer is decoded for this mask, and an inland tile adds no DEM
request. Decoding, colouring, masking and PNG encoding run in a background
worker (`depth-worker.mjs`), so the page's main thread stays free for panning
and zooming; browsers without workers or OffscreenCanvas draw them on the page.
Up to 32 encoded colour tiles are retained. Concurrent basemap/mask
requests share one archive read, with independent cancellation and byte buffers;
no additional raw-vector cache is retained. The mask uses the existing
PMTiles archive; there is no new tile provider or Overpass extraction.

This displays the available depth surface, not a newly surveyed reef outline:
ETOPO1 is approximately one arc-minute (about 1.85 km north–south), so narrow
reef crests and small lagoon details cannot be reconstructed reliably. Mixed
land/sea elevation samples are clamped to sea level inside the ocean mask.
Missing or impossible depths stay transparent. Beyond the Web Mercator limit,
the separately prepared polar caps retain their existing relief and contours.

The DEM repair's opposing-shoulder test measures its search reach at the tile's
centre latitude, accounting for the smaller ground width of Mercator pixels
near the poles. A cosine floor of 0.18 and a radius of 2–64 pixels in the
256-pixel tile grid bound the search; these limits mean it does not maintain
constant ground reach at every zoom and latitude. The existing height thresholds
remain in force. A depression corroborated by the coarse source is protected
from detections introduced by the enlarged radius; the original narrower-radius
checks retain their shared-source fault handling. New wider-radius detections
require finite contradictory coarse evidence; a failed or missing reference
leaves those ambiguous features unchanged.
A negative height alone is not an error, and coastlines are not smoothed or
sign-clamped. Synthetic tests at Nuuk and McMurdo latitudes cover this scale
correction; they are not surveys or proof that those places' source data is
correct. Existing tests retain real-basin, cliff and seabed cases.

Witness repair already requests at most four neighboring tiles: four children
at the next finer zoom, or a parent plus its edge neighbors at the finest zoom.
A missing witness leaves the affected height unchanged; the four-tile bound
never truncates the evidence used to decide a repair.

Contours are calculated in the browser using the pinned maplibre-contour library, reusing the DEM cache with hillshade. Brown lines show land elevation and blue lines show negative seabed elevation, labelled in signed metres. Fine / index intervals are 200 / 1,000 m at zoom 7, 100 / 500 m at 9, 50 / 250 m at 11, 20 / 100 m at 13, and 10 / 50 m at 15.

At overview zooms 7–8, coarse negative contours remain visible below the shelf
range. In metric mode the overview starts at −200 m while shelf contours are
strictly above −200 m; in imperial mode the first overview level is −500 ft
while the shelf filter is strictly above −200 ft. Their generated negative
levels are therefore disjoint, even though the overview filter alone accepts
other negative numbers. The negative overview also preserves depressions on
land; these signed sources do not classify an elevation's sign as ocean.

The [terrain source assessment](terrain-source-assessment.md) records provider
coverage, licence evidence, repair limits and the remaining source-switch checks.

Ocean bathymetry is generally much coarser than land elevation; extra zoom does not create survey detail.

Beyond 85.05° N and S, where the terrain tiles end, the globe's relief, contours and **sea-depth colours** come from NOAA ETOPO 2022's 60 arc-second surface data (sampled onto a 1.5 km polar grid), prepared in advance rather than in the browser. This is not a navigation chart. In the Atlas Map background the polar depth texture retains numeric depths and the renderer applies the exact seven `DEPTH_COLOURS` stops shared with the ordinary map, interpolating depths before colours. Non-ocean/positive elevations and missing values are transparent; the ordinary water and ice layers retain their existing order. Satellite and Hybrid also use these prepared depths in their cartographic polar fallback.

The polar texture is an optional, format-validated asset (`north-depth.png`/`south-depth.png`) published alongside the existing contour/relief snapshots. Earlier snapshots lack the depth image and keep their flat polar fill without requesting a nonexistent asset; depth image load or shader failure is isolated from the rest of the map. Polar depth uses **ETOPO 2022**, while the ordinary Mercator seabed raster uses a different ETOPO-derived terrain source; the palette is identical but source resolution/depth samples may differ near 85.05° rather than providing artificial continuity. The colour texture is separate from the 3D terrain geometry; full 3D relief remains unavailable within the polar cap.

### Polar rendering and custom style consistency

Web Mercator sources end at 85.05°; the north and south globe caps are
separate prepared meshes, not ordinary basemap tiles. When using the Atlas
**Map** background, the cap now reads its colours, fill opacity, contour
width/opacity, hillshade settings, waterway styling, building footprint
styling and airport runway paint from the live MapLibre style, including
subsequent style changes. Prepared ground-zoom contour bands are shared by
Map and Carto, clamped to the bands present in older static snapshots. Map
paint, layer ranges, layout visibility and contour filters use the ordinary
camera zoom.
Unsupported paint/filter operators retain reviewed fallbacks; an unsupported
contour filter is distinct from an evaluated false match and does not hide all contours.
Legacy stop sampling supports numeric exponential camera functions; property,
interval/categorical/identity and explicit-default variants use reviewed fallbacks.
Building outlines omit synthetic edges introduced by the prepared tile/cap
clipping mask. Older assets cannot distinguish original edges exactly coincident
with that mask; those coincident segments are conservatively omitted.

The already-published polar OSM detail tiles (historically named `carto`
in their index/filenames) are shared by Map, Carto and Hybrid. In Map, camera-zoom ranges and layout visibility control mapped waterways,
subdued buildings and outlines; airport aprons/taxiways/runways also follow
the Transport toggle. Removed style layers stay hidden, and overlapping
seabed layer ranges draw each visible layer in style order. Polar roads and
paths record their OpenMapTiles transportation class (derived from the OSM
`highway` tag as the basemap does); each Atlas road layer draws the polar lines
its own live filter accepts, with its colour, width, opacity, zoom range and
visibility, in style order. Detail tiles built before this change carry no
class and draw no Map roads; Carto still draws all roads and paths. Polar line
strokes are solid, so dashed road styles (cycle and footpaths) appear solid
beyond 85°. Named facility and peak labels appear from ground zoom 12 in Map and Hybrid
when place labels are visible. The snapshot stores no amenity type for finer
per-category label control. Major contours receive signed metre/foot labels
from ground zoom 8 when their live contour-label layer is visible; one
half-length candidate per isoline is collision-filtered with place labels.
Each tile retains at most 128 contour candidates. Satellite and Hybrid show a shaded terrain fallback
from existing polar depth, relief, water and ice data, rather than satellite
photography. Hybrid retains vector overlays; Satellite cancels fine meshes.
Visibility-based requests, byte/count limits, aborts and older-snapshot
fallback remain in force. No browser request is made to Overpass.

This is **style parity for features in the currently prepared polar dataset**,
not complete source-data parity: ordinary-world tile classes, detailed
facility/railway semantics and higher-resolution terrain unavailable in
the polar snapshot cannot be inferred or rendered by changing paint alone.


## Country and state names

One collision-managed, ISO-neutral country-label layer handles country points
with or without ISO country codes. This prevents separate base-map country
layers from competing to display names in the same region.


Country names are shown up to zoom 7 in spaced capitals and are placed before station names (the base style faded them out by zoom 6, and station names, placed first, hid most of the rest). States, provinces and prefectures (OpenMapTiles `place` classes `state` and `province`) have their own lighter layer from zoom 4 to 9, below station names in priority.

## Transport interchanges and passenger destinations

Point labels, inspection and nearby transport use the same facility type.
If a point's subclass is missing or empty, the class supplies its type.
A recognized specific type takes precedence over a broader class. Only
the aerialway and place-of-worship groups accept other subtypes by class.
Grounds, routes and airport labels have separate source layers and rules.

The bed symbol marks indoor overnight accommodation for visitors from
zoom 14. It covers hotels, motels, hostels, guest houses, bed and breakfasts,
chalets and alpine huts. The [OpenMapTiles lodging group](https://github.com/openmaptiles/openmaptiles/blob/2926ede4962a867088218c10f7c00ad1537b259b/layers/poi/poi.yaml)
also includes dormitories, so the group alone cannot establish visitor use.
Generic apartments and shelters do not identify visitor accommodation.
Campgrounds alone do not establish indoor beds. The basemap can supply
individual units of a single resort or omit facilities. Label collisions
can hide nearby symbols. A bed indicates neither capacity nor availability.

The Transport and Destinations display options are enabled by default, remembered with the other settings, and included in shared links. They use the existing worldwide OpenMapTiles archive; no live Overpass calls or additional tile service are introduced.

- Civil airports with IATA codes and international airports are labelled from zoom 8 where supplied by the tiles. Other civil airfields enter at zoom 12; private and military airfields are omitted. Airport grounds, runways (grey lines, taxiways narrower) and mapped ferry routes provide alignment context.
- Bus/coach stations, ferry terminals and cable-car stations have distinct framed icons and names from zoom 12 where available; local bus stops, taxi stands and bicycle rentals appear from zoom 15, with bicycle parking from zoom 17. Harbours/marinas appear from zoom 15 and are not treated as passenger interchanges.
- Hospitals, universities, malls/markets, stadiums, theme parks and visitor attractions receive labels; schools and smaller civic/cultural destinations enter later. Industrial/commercial, retail, education, hospital and major recreation grounds have light coloured fills and outlines. Generic commercial polygons are not asserted to be office parks.
- Railway station names retain placement priority. All context names use the existing shared language selection and fallback rules. Click a transport facility or destination point for its mapped type; museum/cultural destinations, land-use, planning and protected areas, jurisdictions and buildings are visual context only. At zoom 14+, station panels list transport facilities within 500 m straight-line distance from loaded tiles, deduplicating tile buffers. This shows possible transfer context, not a verified walking route or timetable connection.

Coverage and first appearance depend on the provider's source zooms (most detailed POIs are available at zoom 14). OpenMapTiles land-use polygons often contain only a class, without a name; available named POIs supply the labels. Government/community/historic facilities without polygon geometry receive point symbols. Absence in these tiles does not prove that no facility exists. These layers describe potential trip destinations, not measured passenger numbers.

The nearby list and timetable lookup compare local WGS 84 distances from
the selected point before rounding. At these short ranges the viewer uses
the Earth-centred chord with a correction for surface curvature. A one
micrometre margin keeps points on the boundary after coordinate conversion.
Street access, altitude and platform geometry do not enter either test.
The timetable request encloses the 400 m circle using the smallest WGS 84
radius of curvature, with a margin for decimal rounding. A box crossing a
pole or the date line keeps the single point lookup. The 500 m transport
list uses only loaded points and shows up to eight entries, terminals first.

## Roads, buildings and planning context

The subdued base network includes ordinary roads, cycling paths and hiking / walking trails. Local bus stops, taxi stands and bicycle rentals enter at zoom 15, bicycle parking at 17. The station panel lists mapped nearby terminals first, then local facilities; straight-line proximity does not verify a walking connection.

Ordinary building footprints appear faintly from zoom 13, with outlines from zoom 15. They remain visible when Destinations is disabled. Destination symbols, labels and area fills are subdued so railway stations retain prominence.

Protected areas, military grounds, religious institutions and heritage sites have a separate display control. Indigenous territories tagged `boundary=aboriginal_lands` are purple, separate from administrative borders and conservation boundaries. These are mapped planning context, not a determination of legal boundaries or permission to build. Coverage depends on the source tiles.

Historic fills include mapped archaeological sites, battlefields, historic
districts, cultural protected areas and registered heritage at local,
national and international levels. Only level 1 indicates World Heritage.
A closed railway, wall or path carrying a registration needs an independent
area use or `area=yes` to get a fill. An explicit `area=no` rules out a fill.
Its path can still form part of a separately mapped site's boundary.
The Atlas historic areas layer uses its ordinary polygons through zoom 12
and keeps them visible at larger scales. Some sites are too small to
survive the zoom-12 grid. Where the original footprint can be represented
at zoom 18, a second source adds it under the same control. The name,
fill, outline and placement rules match the ordinary polygons.

## Rail-road interfaces

Infrastructure view adds level crossings and ochre roadbeds for explicitly mapped street-running tracks (zoom 13+). A railway needs `embedded=yes` or the road needs an explicit rail mode in `embedded_rails`. The current-roadway highlight excludes former, proposed or construction states on the same way. This filter also applies to cached tiles. A historical prefix alone can refer to an earlier alignment and does not suppress a current railway. The marking cannot establish train service or public road access. See [street-running snapshots](data-maintenance.md#street-running-snapshot) for publication and refresh behaviour.

Level crossings are shown from zoom 5, so they can be seen across a region hundreds of kilometres wide: dark brown for road crossings (`railway=level_crossing` or `railway=tram_level_crossing`), light brown for pedestrian ones (`railway=crossing` or `railway=tram_crossing`). They come from the project's own [worldwide crossing tiles](data-maintenance.md#level-crossing-snapshot): an overview set (zoom-5 tiles, each crossing placed within about 150 m, crossings on the same spot drawn once) up to zoom 8, then one clickable point per crossing, linking to its OpenStreetMap node: dots to zoom 10 (a cross cannot be read at that size, and those of a busy network would run together), then a small × for every crossing to zoom 14 (all drawn, none hidden by label placement). Crossings only on tram, light rail, funicular, miniature, service or street-running (`embedded=yes`) tracks are left out of the dots and appear with the × symbols from zoom 11. From zoom 15 the provider's `points_of_interest` tiles draw conventional crossing symbols. The [reference configuration](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/features/poi.yaml) only selects the conventional pair. The Atlas snapshot keeps separate zoom-15 points for [tram road crossings](https://wiki.openstreetmap.org/wiki/Tag:railway%3Dtram_level_crossing) and [tram pedestrian crossings](https://wiki.openstreetmap.org/wiki/Tag:railway%3Dtram_crossing). The same two colours, individual node IDs and equipment tags continue there. Mapping tools may suggest a crossing at a junction on a shared street. That does not prove that a separate passage exists. Clicking a crossing below zoom 15 shows its tags (barriers, lights, bells, activation and so on) from the detail tiles themselves, without a request; an overview dot (zooms 5–8, where crossings are merged per tile) opens the nearest crossing in the zoom-9 detail tiles.

The crossing inspector decodes the CSV quoting retained by both snapshot
builders. Names, references and descriptions keep their original punctuation,
including literal quotes, underscores and semicolons. For equipment and access
codes it still turns underscores into spaces and separates list members.

An identified Atlas crossing can also show whether railway ways share its
exact node. The details distinguish mapped track, a mixture of track and
other railway ways, other railway ways only, and no shared railway way.
Track here includes eight [track modes](data-maintenance.md#level-crossing-snapshot)
without a positive lifecycle flag. An unlinked crossing could be missing
topology. A link cannot establish active service, legal access or safety.
The display threshold for minor crossings is independent of this evidence.
An older snapshot or a zoom-15 provider symbol may lack the association.
The inspector keeps this unavailable state distinct from a known absence of
shared ways, even when equipment details are present.


Infrastructure view shows platform outlines, platform numbers and boarding-edge references from zoom 17. Platform geometry comes from `standard_railway_platforms`; Atlas tiles carry names, typed OSM IDs and mapped references. When using alternate tiles, a separate GeoJSON source adds references returned by `api/feature/openrailwaymap_platforms/standard_railway_platforms/<node-, way- or relation-ID>`. From zoom 19 each visible platform's label also shows its length, measured from the shared railway reader's platform tiles at zoom 15 (about 1.2 km a tile at the equator), read as the map reads its tiles. A platform that leaves its tile is followed into the neighbouring tiles (at most nine), so the measurement covers the whole mapped object, not the visible fragment; one needing more tiles shows no length rather than a short one. As on upstream OpenRailwayMap, nothing is requested per platform from the OSM editing API or Overpass. Multiple references are shown together; no number is inferred from a platform name or nearby track. Point anchors follow the visible platform fragment, including when the viewport shows only its end. Close-zoom labels can overlap so station-name collision placement does not suppress platform values.

Platform details use the full node, way or relation ID. The boarding-edge
lookup uses a separate way ID. A bare number on a platform cannot use an
edge response. Feature replies can omit identifiers, but if the source
specifies a different feature, object type or ID, Atlas retains the tile
information and ignores the conflicting reply.

The inspector identifies the selected object, source and measurement method.
A point has no path length. A tile estimate of a complete boarding edge and
the rectangular extent of an area both carry ≈ on the map and in details.
Edge lengths from the feature service keep their supplied values. The
panel describes missing identity, label and zoom settings, and unavailable
measurements separately. A marker does not establish operating status.

A line or area measurement requires the same typed platform ID in every
tile reached from the visible fragments. The reader checks each crossing of
a tile boundary against segments on its far side. A strip of two tile units
allows for clipping and rounding in the two copies. A missing or mismatched
continuation leaves the reference available without a partial measurement.
The check cannot detect a whole missing component beyond the loaded tiles
or restore geometry already lost during tile preparation.

To group overlapping parts, Atlas compares the platform rings on one
continuous tile grid, wrapping columns at the date line. The one-unit
tolerance for rounding applies in both tile directions at all latitudes.
Rings touching only at a corner or along an edge stay separate. The map
converts the grouped points back to geographic coordinates for measurement.

Platforms mapped as lines show their complete path length. Platform areas show an approximate longitudinal extent: the long side of the minimum-area oriented bounding rectangle of the complete outer ring, prefixed **≈**. Multipolygon parts are measured separately, taking the largest extent; inner holes do not enlarge the result. The provider's tiles and feature API do not carry a platform's `length` tag, so it is not used. Points have no measurement. These dimensions describe mapped geometry, not guaranteed usable boarding length; curves and irregular areas can differ from their rectangular extent. Platform inspection distinguishes this estimate from a separately mapped boarding-edge length.

Boarding edges use `standard_railway_platform_edges`. Their references remain visible independently of the full-length lookup, including before a response and when it supplies no valid length. From zoom 19 the edge label also shows its complete length from Atlas or, for alternate tiles, from `api/feature/openrailwaymap_platforms/standard_railway_platform_edges/<way id>`, following metric/imperial units. Lengths are never measured from a single clipped tile piece or inferred from a platform polygon's perimeter. Platform and edge lookups share one bounded queue of about one request per second, deduplicate objects, cancel when hidden or panned away, cache results, and pause for ten minutes after a 429. The five-second feature API deadline covers both response and body. Timeout and transient failures use a 30-second retry delay. Cancelling an obsolete read frees the queue even if the provider never settles it. A late answer cannot replace a newer observation. The independent tile measurement queue uses elapsed time for failed platform retries. Hiding value labels or leaving Infrastructure view stops these lookups. Measured lengths and the tiles read for them are cached; unit changes, font changes and later zooms reuse them.

Mapped railway signals appear from zoom 13 in Infrastructure and Train control, using the dedicated `railway_signals` source plus a worldwide static supplement for signals without a direction tag. References/captions appear from zoom 16. Station entrances remain in Infrastructure from zoom 16, with labels from zoom 17, using `standard_station_entrances`. Purple signal and teal entrance markers use neutral location symbols. Signal inspection shows recorded functions, inactive components and facing direction where supplied; it does not report a live signal aspect. Each point links to its exact OSM node. The value-label setting hides their text while keeping the location markers.

These layers are independent of the original demo styles and remain visible over Hybrid/Carto backgrounds; Satellite hides overlays. Entrances follow the provider's import of `railway=subway_entrance` and `train_station_entrance`. Its direction-table join omits undirected signals, which the Atlas supplement supplies from all worldwide extraction regions. The supplement uses zoom-12 overview and zoom-16 precise point tiles; both overzoom to the marker range and share the provider markers' paint and inspection. Other entrance tags and unmapped facilities remain outside this coverage. The verified source schemas are [tile views](https://github.com/hiddewie/OpenRailwayMap-vector/blob/3c8942fa5c9403fe66fa91485ccec8c9e33a5436/import/sql/tile_views.sql), [signal processing](https://github.com/hiddewie/OpenRailwayMap-vector/blob/3c8942fa5c9403fe66fa91485ccec8c9e33a5436/import/sql/signal_features.sql.mjs) and [entrance import tests](https://github.com/hiddewie/OpenRailwayMap-vector/blob/3c8942fa5c9403fe66fa91485ccec8c9e33a5436/import/test/test_import_entrance.lua).

The signal direction describes [travel to which the signal applies](https://wiki.openstreetmap.org/wiki/Template:Railway_signal_direction_and_position).
In the [provider's reference implementation](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/import/sql/signal_features.sql.mjs#L252-L272)
the angle follows the nearest eligible line within 10 projected metres. Only
`backward` reverses it. An explicit `direction_both` flag takes precedence over
that angle in the inspector. For other signals, an available angle is an
estimate. The source can choose another track, and unrecognised tags can
produce a plausible bearing. A missing angle leaves the direction unknown.
Electrical markers have separate OSM way-relative direction tags. Atlas
keeps unrecognised values verbatim. Neither field measures the physical
orientation of a signal head.

### Station access points

The [detailed point tile](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/import/sql/tile_views.sql#L461-L501)
contains a node ID and an optional label. Opening the inspector requests
one same-origin partition from the Atlas extract. It matches the exact
node. A [subway access point](https://wiki.openstreetmap.org/wiki/Tag:railway%3Dsubway_entrance)
can lead out of a station, and its name can refer to the exit itself.
Atlas does not choose a station by name or nearest point. The node version
and date range refer to the Atlas snapshot. The detailed provider may
use another version.

The same partition can record direct membership in
[`public_transport=stop_area`](https://wiki.openstreetmap.org/wiki/Tag:public_transport%3Dstop_area)
relations. The signal pass joins only the exact node member. It retains
the relation ID, version, mapped name when present, and each distinct
member role. A parent group, nearby station or way with the same numeric
ID supplies no association. An area name describes the area, and a role
such as `exit_only` describes one membership. Neither overrides the
entrance node's own tags. At [Govan](https://www.openstreetmap.org/relation/9582827/history/4)
different access nodes have different roles.

The rail extract can include a stop area because it has rail tags or
is a referenced member. It does not independently collect every stop
area. Empty membership therefore means no direct link found in this
input. Older partitions can lack membership data altogether.

Keep [exit](https://wiki.openstreetmap.org/wiki/Tag:entrance%3Dexit),
[entry](https://wiki.openstreetmap.org/wiki/Tag:entrance%3Dentrance),
emergency access, general permission, foot access and wheelchair information
separate. For example, [E2](https://www.openstreetmap.org/node/141388025/history/6)
has both `entrance=exit` and `wheelchair=yes`. On [node 789402894](https://www.openstreetmap.org/node/789402894/history/19)
`foot=yes` accompanies `access=no`. The inspector preserves both fields.
Atlas does not evaluate schedules or conditional restrictions, infer linked
walkway directions or certify access from the street to a platform.
Missing details, a missing node and an unavailable lookup are distinct.


### Carto background

Carto uses the OSMF Standard raster tiles, with visible attribution and normal browser caching; the service worker never handles these tiles. The drawn basemap and its duplicate place/context labels are hidden, while railway overlays and optional relief/contours remain. Beyond the Mercator limit the custom polar layer uses Carto land, water and ice colours, restored finer contour bands and tiled OSM roads/paths, waterways, airport details, buildings and facility labels. Map, Carto and Hybrid share the visible fine contour bands and prepared detail tiles. Satellite and Hybrid use shaded terrain as a polar fallback; Satellite releases detailed meshes. Older snapshots containing only the coarsest band remain compatible. See [polar data and resolution](data-maintenance.md#polar-caps). The tile URL is centralized as `CARTO_TILES` in `map-model.mjs`. See the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/).

See [Axle load](axle-load.md) for the new view, national class distinctions, source references and the 28-day snapshot refresh.

## Concurrent train control and railway energy supplies

Control tracks use adjacent longitudinal colour bands for all distinct recorded
systems in provider slots 0–2 at every scale, including branch and metro
overviews. Repeated codes and empty slots do not create extra bands; unknown
codes retain a grey band. Each system keeps its own legend entry even when
colours coincide. Short names in the legend and infobox have full descriptions
on hover, and expandable explanations for touch and keyboard users.

The Power view adds dedicated railway supply facilities independently of
transport and destination context settings. See [railway energy supplies](power-facilities.md)
for supported tags, zooms, lifecycle treatment and source limitations.

### Overview marker acceptance

Curated hub points are published before their eligible names or rare-Han fonts
settle. Selecting a below-tier, unnamed hub requests only that hub's existing
zoom-8 name candidates (one tile and four neighbours, with shared tile caching).
Closing the panel, selecting another feature, or changing language prevents a
stale result from replacing the current details. Departure matching is cached
by the supplied names as well as position, so an earlier unnamed lookup cannot
mask the selected hub's later provider name.

Repeated moves that leave curated locations and names unchanged reuse the
current GeoJSON. A new source, changed language, new point, changed name or
source error makes the next update eligible again. With MapLibre 5.24, a
second load of the same station tile can cancel the first parse in the worker
without replying to its caller. Atlas releases the first request only when
the loader has assigned a different controller to that tile. This guard is
local to the `stationMajor` source. The packaged renderer stays unchanged.

`check-overview-markers-browser.mjs` uses the production station and backbone
layers with the real MapLibre renderer and synthetic, fixture-only geometry.
It checks marker continuity at zooms 3, 4, 5, 6, 7, 8 and 12 while names collide,
and the two backbone layers' zoom-4–6 window. It does not establish worldwide
station completeness or live provider availability. The curated/regional source
limits and the separate complete station-point work in issue #175 still apply.

Provider overview dots suppress only the vetted OSM identities and aliases of
points actually emitted in the curated GeoJSON. Provider names remain eligible.
Label tiers, nearby coordinates, similar names and shared Wikidata alone do not
remove another station's dot. At zoom 7 the curated layer ends and the provider
marker resumes; zooming back below 7 restores the curated ownership. Candidates
not emitted by the curated selection cannot suppress provider points.

The symbol-overlap fixture also tests the production crossing icon at z11–14
and crossing text at z15–16 against a single co-located station. It first measures
the station's solid interior and a crossing-only dark-ink mask, requires a
nonempty intersection, then requires the entire interior in production order,
visible occlusion of the measured intersection with reversed order, and full
restoration. Sampling scales with device-pixel ratio; a wider ink bounding box
is diagnostic only. The [offline glyph fixture](../tests/fixtures/browser-glyphs/README.md)
uses fontnik-compatible FreeType-origin bearings rather than Pillow's
alphabetic-baseline bearings. This is a fixture correction, not production
typography evidence.

The original DEM fault-propagation and replacement checks retain their original
pixel radius. Latitude widening is explicit only in the coarse-evidence-guarded
WALL detector: otherwise shoulders beyond a small elevated plateau could hide
an already established fault. The compact plateau regression repairs all 25
faulty pixels and preserves the surrounding plateau and lower terrain.

### Neutral railway outage references

The Infrastructure view draws its own mapped-class reference colors from the
initial style. Other views keep neutral mainline, Natural Earth and close-zoom
basemap references hidden until the selected live track source has a recorded
failure in the viewport, or its active loading tiles are blocked by an observed
provider cooldown. Pause evidence stays bound to the affected tile and source
until it settles; healthy loaded or retained reloading tiles stay independent.
Station errors alone and unrelated origins do not enable references for healthy tracks.
Permanent failures qualify for presentation without granting another retry.

The presentation reuses the station fallback's source-instance, active tile,
world-copy and offscreen retirement rules. A healthy neighboring tile cannot
clear the failed tile; actual recovery or changing source/viewport retires the
fallback. At zoom 7 the selected dependency changes from the theme's overview
to its detailed track source. Reference visibility applies to the view rather
than clipping whole railway chains to failed tile rectangles. This preserves
continuous lines but can also show neutral reference geometry beside healthy
areas in a partially failed view. It does not assert thematic values or current
operating status for those reference features.

### Mainline ownership

The upstream [overview query](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/import/sql/tile_views.sql#L1772-L1795)
includes owner and operator colours without labels. A provider colour
cannot identify the original text or its Atlas swatch. The owner tile
adapter keeps geometry and removes unattributed colours. Named provider
features still receive the common Atlas colour.

Below z7 the separate `owner-mainline` layer draws above that provider
overview. It uses the existing [verified OSM reference](mainline-reference.md)
to show owners recorded directly on non-branch ways. Track relations can
supply other names in detail tiles. Missing labels, differing source dates
and geometry simplification limit comparisons between zooms. The live
source and Atlas source can fail independently. Seeing one does not
establish that the other loaded.

### Ownership evidence on selection

Owner view keeps the displayed line label and colour when the inspector
requests another observation. The live detail layer can inherit a name
from a track relation. The
[provider's membership selector](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/import/osm2pgsql-openrailwaymap.lua#L1277-L1295)
and [post-import fallback](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/import/sql/railway_line.sql#L1-L8)
explain one possible difference. A matching parent name cannot identify
the provider version or prove where its value came from.

The Geofabrik and gap-tile lifecycle pass observes the primary track
modes before geometry selection. It also keeps the non-primary ways
that supplied lifecycle features. Each ID has a version and stage, even
without an owner tag. The inspector preserves literal owner and operator
values, road context and related keys, including historical and
language-qualified fields. It never substitutes an identifier, operator,
former name or relationship for the way owner.

Separately, keep every distinct empty-role membership of an owner-bearing
`type=route` relation with `route=railway` or `route=tracks` present
in the input. Repeated references to the same way in one relation count
once. A rail service relation or a named role cannot supply that claim.
Both region and gap selectors ask for `route=tracks` independently of
railway tags. Earlier inputs could miss that parent if it had no other
selecting tag. Track routes are infrastructure, so this addition does
not by itself select a passenger service. Relations can still be absent
from an input or describe only part of a track.
The geographic completeness flag describes the assembled inputs.
Only an individual way ID from an Owner detail, branch, metro or
lifecycle line can open a comparison. Group identities cannot.

The lookup uses one of 64 `owner-tags` partitions per selection with
the existing 4 MiB compressed and decoded bounds. The builder validates
the versioned index and relation membership before publication. Older
releases without the lookup, a failed read and an unmatched way leave
the layer claim visible. An unavailable part is distinct from a matched
way with no recorded owner. A later selection ignores an earlier
response. Owner tags use the same attribution and dates as the lifecycle
extract.

### Branch and metro ownership

Atlas branch and metro data read the owner recorded on the railway way.
Branch lines at zooms 4–6 and metro lines at zooms 7–9 use the same
owner colour as detailed tiles. An operator alone leaves ownership unknown.
Colours are computed from trimmed, lowercased owner strings. This finite
palette can repeat. For instance, [CSX Transportation](https://www.openstreetmap.org/way/21739744)
and [State of South Dakota](https://www.openstreetmap.org/way/172388329)
both use the same purple. A viewport spanning two different tiles can show
both names. The legend ranks up to 12 colour groups by rendered feature
count, shows up to four exact owner values separately per colour and counts
omitted names. It does not split compound declarations, merge spelling
variants into one company, or infer title from an operator or proximity.
Branch schema 4 refreshes the stored regions without discarding existing
geometry. Older regional tiles can still lack ownership until refreshed.
