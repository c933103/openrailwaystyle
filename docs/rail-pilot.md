# Central Tokyo railway tile pilot (#587)

Open the locally assembled site with
`?railPilot=tokyo&mode=infrastructure&language=en#15/35.68020/139.766997`.
The switch applies to that page, including Canvas when WebGL is disabled.
The coverage is two z11 cells (1818–1819, row 806), approximately 139.5703–139.9219 E,
35.6037–35.7465 N. The pilot shows the detailed tracks and station families.
It suppresses the other public rail datasets and marks the map centre outside
this area. First-party layers continue to use their normal display rules.
Production assembly requires a separate decision.

## Source and request inventory

`node scripts/rail-pilot/inventory.mjs [saved-style.json]` lists every layer ID,
layer zoom, mode, applicable setting, MVT layer and consumed style fields by
source. The deployed style on December 5 matched main at
`fad9a019860039d912ec8c3ec48b1fc5d80c604e` (style SHA-256
`5b471a86659f980be18ba4ea15e8f2984194905e19b9daf22ae8f6f013cdbff1`).
It contains 21 public ORM source IDs, 94 style layers, 17 logical TileJSON
paths and 15 distinct physical XYZ templates. A template has one request
per requested tile coordinate and language, subject to pooling.

| Style sources | Native z | Network family and inputs | Consumers, equivalents and gaps |
|---|---|---|---|
| network, loadingLow, axleLow | 0–6 | standard_railway_line_low, merged and simplified main-line ways, minimum constituent ID, usage/service/state/highspeed | Infrastructure and Service overview. Loading and axle transforms join Atlas way tables. Mainline reference lacks complete provider selection. |
| speed, electric, control, gaugeLow, ownerLow | 0–6 | speed/electrification/signals/track/operator_railway_line_low respectively. Control also carries signals_railway_line_low_construction. | Speed limits, electrification/voltage/frequency, railway protection systems, gauges, operator/owner. Preserve typed values, state and joins for each overview view. |
| railway, ownerRail, axleRail | 7–16 | railway_line_high + railway_text_km. Rail ways (including sidings and lifecycle), route memberships, milestone points with railway:position. | Detailed geometry, structures, eight views, line/value labels, inspector, way ID, colour, axle/loading joins and z14 track worker. Pilot keeps the importer's ordering and zoom selection. KM features share the bytes; baseline style has no dedicated KM display layer. |
| stationLow, stationMed, stations | 4–6, 7, 8–16 | standard_railway_text_stations_low/med and detail station composite below. Mapped station node/way/relation, names, railway/station mode, lifecycle, stop-area members, platforms, entrances and route importance. | Localized dots/names, curated label lookup (z8), drawn-station search, inspector identity, failure fallback and track groups. z6 Med derives from four z7 children. Independent station points supply location markers and omit grouped polygons and language families. |
| stationEntrances | 16–22 | Station composite contains standard_railway_text_stations, standard_railway_grouped_stations, standard_railway_grouped_station_areas, standard_station_entrances, standard_railway_stop_positions, standard_interlocking, standard_interlocking_text. | Entrance points/ref and inspector ID. Only text station layers and grouped station areas are required by this milestone. Entrances at z16–22 form a separate migration. Stop positions and interlocking members travel with the baseline bytes. |
| platforms, platformEdges | 17–22 | standard_railway_platforms + standard_railway_platform_edges. Platform nodes/areas/multipolygons, edge ways, typed identities and geometry across z15/z17 neighbours. | Fill, edge, point, derived lengths and numbers, whole-feature endpoint at /api/feature/openrailwaymap_platforms/ and inspector. Keep the separate API dependency on the retirement checklist. |
| railwaySignals | 13–22 | railway_signals. Signal nodes, railway:signal:* tags, ref/caption, node identity. | Infrastructure points/labels and inspector. Atlas traction signal supplements cover a subset. |
| electricSubstations, electricCatenary | 13–22, 16–22 | electrification_substation and electrification_catenary. Rail supply areas, mast nodes and portal ways with role, ref and transition. | Electrification fills, edges, symbols and inspector. Atlas power overlays differ in selection and feature granularity. |
| crossings | 15–18 | points_of_interest + points_of_interest_areas + level_crossings_grouped + level_crossings_grouped_buffered. Railway crossing nodes/ways, grouping and type. | Infrastructure crossing style uses the POI layer. Atlas z5/z9 crossing points use their own grouping, type and zoom contract. |

WebGL and Canvas use the same protocol registry and raw request pool.
At z14 the worker reads the centre and eight neighbours for tracks, station
points and station areas. Station point/area aliases share one physical tile.
Station translations in the old route can request extra language query strings.
The pilot stores OSM name fields together. The owner/axle and station transforms
still run before painting. Both renderers respect source min/max zoom, overzoom
and the three detail settings. Known TileJSON comes from the local catalogue.
WebGL retries visible failed tiles and resolves metadata with the existing
catalogue. Canvas retries active failed requests through its source queue.
The pilot intercepts their shared read before provider egress, including retries.
Facility search uses api.openrailwaymap.org and is outside this inventory.

### Input and identity contracts for the remaining batches

For selected objects #330 keeps all tags and referenced members, including
untagged nodes needed for geometry. Its rail and power selectors cover most of
the tagged objects below. A matching tag on a member does not by itself retain
the parent relation. The inventory command prints the adapted output-field
contract for each of the 21 sources. The pinned importer's SQL and Lua define
the raw MVT fields and feature selection. The differences that affect later
migrations are listed here.

| Batch | Input and geometry | Identity, output and remaining acceptance |
|---|---|---|
| Six low-zoom line families and their Atlas joins | Railway ways with lifecycle prefixes, service, usage, highspeed, maxspeed/directional limits, electrified, voltage, frequency, railway protection tags, gauge, operator and owner. #330 retains these attributes on selected ways. | The importer merges, dumps and simplifies grouped ways (1 km tolerance) with the minimum constituent ID. Standard low omits usage/service, and signals low supplies the primary protection and construction value. Preserve optional-field defaults and materialized group IDs before attaching Atlas loading-gauge or axle tables. A one-way-per-object overview cannot establish equality. |
| Detailed ways and posts | Same railway ways, route=train/tram/light_rail/subway memberships, bridge/tunnel, lifecycle, rack, ref, track/gauge/speed tags, operator and owner. Nodes with railway=milestone and railway:position. #330 selects ways, route relations and milestones. | Preserve the composite line part ID and post ID, including suffix, for inspector and Atlas joins. Keep way_length, service, tunnel, route_count, operator_color, speed_label, gauge families and all style fields. Post fields are id, pos and pos_int. This pilot ships the original importer outputs with bounded geometry. |
| Stations, entrances and group areas | Railway stations/halts/tram stops and public_transport stations, names and name:* fields, station modes, routes, platforms and stop positions. Add explicit public_transport=stop_area/stop_area_group relations, stop_position nodes and platform objects. #330 already selects railway=subway_entrance and associated names/ref. | Station points use typed OSM identity, importance, station_size, state, local and translated names. The z14 grouped relation ID and polygon supply the track worker. Entrance id is the OSM node and label combines name/ref. Entrance and other unused composite members remain outside the pilot. Low-zoom station selection includes a rank/isolation cutoff; this generation has no addressed station tile below z7. |
| Platforms and boarding edges | railway=platform/platform_edge and public_transport=platform on nodes, ways or multipolygons. The latter needs its own selector when railway tags are absent. Keep member rings and complete boarding ways. | Generic platform IDs encode node/way/relation, edge IDs identify ways. Platform name/height, edge ref/height and full-feature length or grouped geometry drive labels, number placement, units and inspector. The z15/17 neighbourhood measurements and the full-feature API still need a local contract. |
| Signals and electrical equipment | railway=signal, railway:signal:* tags, ref, direction, caption. power=catenary_mast nodes, power=catenary_portal ways, traction substation areas and operator/owner tags. #330 selects railway/power/substation keys. | Signals need node identity and the generated signal caption/type classification. Catenary carries the typed feature ID, feature, ref and transition. Substations carry way identity, polygon and name. Compare Atlas supplementary signals and power objects by OSM identity and avoid drawing duplicates. |
| Crossings and POIs | railway=crossing/level_crossing points, intersecting rail ways and mapped area/POI features. #330 retains railway objects. The importer also selects railway landuse/museum objects used in its wider POI family. | The displayed POI centre carries id, feature, type and ref. Area and buffered/grouped crossing layers have different geometry and grouping. Verify each consumer's selection and zoom cutoffs against the existing Atlas crossing archives before retiring the composite. |

[Importer geometry and attributes](https://github.com/hiddewie/OpenRailwayMap-vector/blob/8f4ef2057c175ad6d74e876d5b642036e31a19f3/import/sql/tile_views.sql).
[Overview grouping and identity](https://github.com/hiddewie/OpenRailwayMap-vector/blob/8f4ef2057c175ad6d74e876d5b642036e31a19f3/import/sql/railway_line.sql).

## Choosing the working copy

The #330 Japan release index `20261202T111435Z-46842231419` and 29,279,824-byte
working copy matched the recorded SHA-256 `55d0f64fcf5e1d74cc8ae396dc26879227f4a1efbe136daa56ca753d5ae9ced0`.
Both it and the December 1 Kantō copy contain 523 railway=station nodes, 39 tram stops,
3 halts, 21 milestones and 1,424 subway entrances in the pilot rectangle.
522 versus 523 station nodes have name:en. See #587 for national way/gauge/speed counts.

To repeat the coverage comparison, install the optional Python package osmium and run
`python scripts/rail-pilot/audit-input.py JAPAN.pbf KANTO-WORKING.pbf`.
For each file we identified stop_area relations referencing local railway or
public_transport nodes, then stop_area_group parents referencing those relations.
The November 26 working copy yielded 4 and 0. The December 1 regional copy
yielded 647 and 110. The dates differ. The #330 filter selects railway objects,
prefixed tags, rail routes and power objects, but a relation carrying only
public_transport=stop_area or stop_area_group is not selected by that tag.
A station-point-only replacement would lose the grouped areas used by the
existing track-count algorithm.

The input pin records the dated Geofabrik asset, MD5, verified SHA-256 and byte
size. Its replication timestamp is 2026-12-01T20:58:13Z. The builder applies
the #330 expressions plus the pinned importer's missing selectors to one Kantō
input, retaining references. The 9,167,755-byte working copy has 708,044 nodes,
81,422 ways and 3,353 relations; osmium found zero missing way nodes.
The upstream import job further applies its own rail selection before loading the
database, as it does for its vector tiles. Grouping and importance are calculated before clipping. Full relations extending
beyond the upstream region are subject to the limits of that extract. Refresh
on the monthly #330 rhythm after validation. A 45-day-old source is marked stale.

## Build, read and roll back locally

Prerequisites are Docker, osmium-tool, Python 3.11+, Node and the normal Atlas
build. The measured run used osmium 1.18, Python 3.12, pmtiles 3.8.1, osm2pgsql
2.1.1 and PostGIS 3.7. Docker builds the pinned upstream importer in a disposable
database. No tile server, public ORM HTTP request or public database port is
needed. Tool setup needs network access. The geographic import/export uses
local files. Use sufficient space for Docker's image layers and the input PBF.

```sh
python3 -m venv /tmp/rail-build
/tmp/rail-build/bin/pip install -r scripts/rail-pilot/requirements.txt
git clone https://github.com/hiddewie/OpenRailwayMap-vector.git /tmp/rail-importer
git -C /tmp/rail-importer checkout --detach 8f4ef2057c175ad6d74e876d5b642036e31a19f3
/tmp/rail-build/bin/python scripts/rail-pilot/build-images.py /tmp/rail-importer
curl -fLO https://download.geofabrik.de/asia/japan/kanto/kanto-261201.osm.pbf
/tmp/rail-build/bin/python scripts/rail-pilot/build.py /tmp/rail-importer kanto-261201.osm.pbf styles/data/rail-pilot
```

The build creates the archives and manifest. To use them, activate the manifest with the command below. The output manifest is immutable. It lists native zooms, coverage, licence, input
and importer generations, byte lengths and hashes. Every addressed tile is read
back and compared with its original MVT bytes. The z14 archive includes a one-tile
halo outside the visible boundary for cross-tile track counts. A missing tile in a readable
directory yields a successful empty tile. A broken archive/range raises
an error. Static hosts must retain immutable files for the lifetime of a session.

To use the already built candidate, copy the contents of `pilot-data/tokyo/` into
`styles/data/rail-pilot/`. Run `npm ci --ignore-scripts && npm run build`, then
`node scripts/serve.mjs` and open the pilot URL. The files outside `styles/` are
review inputs. The production workflow does not copy them. The manifest and both
complete derived databases are available for download in [the candidate data directory](../pilot-data/tokyo/).
© OpenStreetMap contributors, ODbL 1.0. The builder uses the separately licensed
[upstream importer](https://github.com/hiddewie/OpenRailwayMap-vector/tree/8f4ef2057c175ad6d74e876d5b642036e31a19f3).
[OpenStreetMap attribution and licence](https://www.openstreetmap.org/copyright).

After validating a new local build, activate its exact manifest. To roll back,
run the same command with the previous manifest's filename. Activation verifies
both full hashes and replaces the pointer atomically, retaining the previous name.
Concurrent activations are serialized. Readers pin one generation across both
archives. With a broken update they try the previous complete pair, then the last
successful manifest remembered by that browser. A visitor fetches header and tile
ranges on demand. Whole archive verification happens on the publisher.

```sh
python3 scripts/rail-pilot/activate.py styles/data/rail-pilot manifest-GENERATION.json
node scripts/check-rail-pilot-browser.mjs
node scripts/check-rail-pilot-browser.mjs --geographic
```

The first browser run uses only checked-in synthetic station, route and group
data. The geographic run requires the local candidate. Other map providers are
fixture-isolated in both. Each checks actual rendered names, OSM inspector links,
z14 station counts, detail changes and leaving and returning to coverage.

## Host and rollout gates

The preview enforces single byte ranges and the reader validates 206, Content-Range,
length and the manifest's total size before accepting bytes. Actual object storage
or CDN must support equivalent cold and warm requests, avoid whole-object egress
for cache misses, preserve immutable object bytes, revalidate the pointer, and expose
Content-Range and Content-Length for cross-origin reads. Use same-origin hosting
where possible. Measure CDN origin bytes, request billing, monthly visits,
P95 mobile cold bytes, cache hit rate and range retries before approving a budget.
On the immutable GitHub raw review copy both archives returned correct 206
responses for bytes 0–16383 and 20000–20127, with matching total lengths,
ETags and max-age=300. The second request showed a cache hit. The host sent
Access-Control-Allow-Origin: * and omitted Access-Control-Expose-Headers.
Browser JavaScript on another origin cannot validate Content-Range there.
The final Atlas serving origin and its billed egress still require testing.

The site already warns at 750 MiB and fails at 900 MiB. A retained pair of these
generations adds about 8.5 MB before other data. GitHub Pages caps published site
size at 1 GB and has a soft bandwidth limit of 100 GB/month. Apply these to the
whole assembled Atlas. [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits).

Next review batches are thematic overviews and low-zoom joins, platforms and their
length/detail APIs, signals/entrances and electrical infrastructure, then POIs and
crossings. For each, measure matching local inputs in both renderers before
removing its old route. Expand geographic coverage separately. Keep #587 open for
the hosted range/cost checks, independent head review, CI, operator cutover and
post-deployment network capture.

## December 1 candidate measurements

Two fresh imports gave generation
`86deea88516f5ea34d77775e32b53c91126e0ae6dd095c9065830d73037f2720`.
Tracks are 3,588,511 bytes in 1,605 addressed tiles, stations 681,650 bytes in
865. The repeat build took 119.73 s from input verification through archive
readback, excluding initial downloads, image builds and cleanup. The exporter
reported peak RSS of 61,440 KiB. The database container was sampled at 5.993 GiB
on the four-CPU host. This sample includes container-accounted memory and does
not establish a peak or a minimum build-machine specification.

At z15, cold local archive payloads through station/track inspection and the
first visible track-count badge were 51 partial responses / 193,474 bytes on
desktop and 46 / 187,369 on mobile, in each renderer. Counts exclude JSON,
application assets, protocol overhead and first-party layers. Both engines
labeled Tokyo Station, inspected OSM node 11329319854 and neighbouring Chūō
tracks (ways 1352560858 and 1352560859). Desktop drew counts 4, 10, 21 and
23 in view, mobile 21 and 23. Zoom, detail and boundary-pan cases issued zero
public ORM requests. At z14 the archive contains milestone 13614678978
(position 2.7), the grouped polygon with ID 9191966, and way 849468998 in both
adjacent tiles 14551/6451 and 14552/6451.

On the identical two-track synthetic station and interaction, both renderers
drew the badge 2 with the prior XYZ route and the pilot. Cold reads were
68 XYZ responses / 4,926 uncompressed fixture bytes versus 9 archive range
responses / 14,544 bytes. This measures fixture request fan-out and archive
startup overhead. The fixture XYZ response sizes cannot predict live ORM
egress, CDN hit rates, or billable origin requests.
