# Railway energy supply facilities

Power is intended to represent the whole electricity grid and the railway fuel
supply chain, including train servicing. The current implementation covers the
railway-related facilities selected below; the whole-grid and wider production,
storage and rail-connected transfer coverage required by
[issue #114](https://github.com/c933103/openrailwaystyle/issues/114) is not yet
implemented. Missing markers do not establish that supplies are absent.

The current snapshot follows recorded OpenStreetMap attributes. Proximity alone
is not proof of railway use, a siding connection or train servicing. These
selection limits are implementation limits, not the intended domain boundary.
A facility marker is not a live availability report or proof that it is usable.

At regional zoom, railway power plants appear from zoom 10 and traction
substations from 11. Generators and converters appear from 12. Train refuelling,
fuel storage, coaling and water facilities appear from 13, and traction feeding
points from 14.

The snapshot keeps each facility's mapped shape. Areas have a coloured
outline and translucent fill. Lines remain lines and points appear as dots
with a light rim. The colour indicates the supply group. Planned and former
facilities use fainter fills, dashed outlines and hollow dots when enabled.
Selecting a facility shows its type, status, operator, voltage, frequency,
supplies, contents and output where available. The separate provider
substation footprints use a grey outline and fill.

The maintenance snapshot keeps each facility's geometry (Overpass `out geom`):
closed ways and multipolygon relations become areas with their holes, open
ways lines, nodes points. A relation without rings keeps its centre point.
Cached Overpass responses are reused only for the exact current query, so
earlier centre-point responses are not mixed into a shape snapshot.

The Power legend is a fixed key. It includes electrical systems, delivery
strokes, neutral shape examples and coloured point samples. The colours apply
to all three snapshot geometries. Each of the following rows describes a
legend sample, whether or not a matching feature is in view.

| Colour | Legend sample |
|---|---|
| Amber | Electricity supply |
| Teal | Battery charging |
| Brown | Train refuelling point (fuel type where mapped) |
| Brown | Railway fuel tank |
| Dark grey | Steam engine coaling |
| Blue | Steam engine water |
| Blue | Railway water storage |

Brown and blue each cover both storage and servicing. Check the selected
feature's type before inferring a use. The water category includes individual
cranes, towers and tanks. Their more specific names appear in the details.

Supply details preserve independent source attributes. Named `fuel` values and
positive `fuel:*` declarations are displayed together as **Recorded supplies**.
These can include additives such as AdBlue, so this row does not claim that every
item is a fuel. The original `fuel` value is retained as **Fuel tag**, and the
original `fuel:*` declarations as **Fuel tags**, including negative or conflicting
values. Generic `fuel=yes`, `no` or `unknown` values do not establish a supply
type. Missing types at a mapped train refuelling point read **Not recorded**;
diesel is never inferred. Nested `fuel:*:*` attributes remain raw declarations
rather than separate supply types.

`plant:source` and `generator:source` have separate energy-source rows, and
`content` remains **Stored contents**. Hydro, solar or wind generation is not
presented as train fuel; fuel storage is not evidence of a refuelling point.
Water tanks/towers recorded only as railway-use storage have neutral **Railway
water tank/tower** names. An explicit `railway=water_tank`, `water_tower` or
`water_crane` servicing tag, including lifecycle prefixes, retains the steam
servicing classification. Existing category-only snapshots and provider facility
classifications remain readable. These source declarations do not certify present
availability.

The OpenRailwayMap `electrification_substation` source supplies traction
substation footprints from zoom 13. Its import accepts polygon ways tagged
`power=substation` and `substation=traction`; its tile properties contain only
`id` and `name`. The supplementary worldwide snapshot includes nodes, ways and
relations and retains the original tags and exact OSM object identity.

The supplementary selection includes:

- `railway=fuel`, `coaling_facility`, `water_tower`, `water_tank`, `water_crane`,
  `power_supply` and `preheating`, including lifecycle prefixes.
- `railway:electricity=power_supply`, a traction feeding point. This differs
  from `railway=power_supply`, which can be an auxiliary power socket.
- Traction substations; plants, generators, converters and transformers with
  explicit railway use or a recorded 16.7/16.67 Hz traction frequency.
- Water towers and storage tanks explicitly tagged for railway use; storage
  tanks also need recorded water or fuel contents.

The snapshot includes electricity equipment selected solely by frequency
or by `landuse=railway`. These are possible connections. Details show the
mapped equipment and function and say which evidence left railway use
unconfirmed. For instance [way 210857324](https://www.openstreetmap.org/way/210857324)
records a distribution substation and 16.7 Hz. The frequency is used by
[traction networks](https://bahnprojekte-lausitz.deutschebahn.com/bahnstromleitung)
but does not establish that this substation feeds trains. The separate
detailed provider footprint requires `substation=traction` in its
[import](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/import/osm2pgsql-openrailwaymap.lua).

The current selection omits general-grid facilities without one of these
railway-use hints; this does not imply that the electricity grid serves no
trains, nor satisfy the whole-grid requirement. The map shows mapped supplies,
not a live power network, operating status feed or proof that a steam facility remains usable.

`scripts/build-power-facilities.mjs` queries every world quadrant, preserving
completed raw responses and splitting resource-limited regions; a split decision
stays whatever its age, on a refresh, and when the query changes (its parts are
then updated as below), except on a refresh with a changed query. A cached region a week old takes the changes since its database time
(an Overpass augmented diff of the same query, `scripts/overpass-adiff.mjs`),
applied to its stored elements; a changed way or multipolygon without its
geometry is refused. A failed change request keeps the cached response and the
next run asks again from the same time; a cached region has no age limit,
since its changes keep it exact. A region made by another query takes that
query's changes, then only the difference between the two selections at that
database time (`updateElements`): the ids the current query selects, with the
newly selected elements fetched by id. Only if that fails, or on a refresh, is
it downloaded again in full. The snapshot
publishes only after all regions complete. `traction-facilities.yml` is started
every six hours, and when its builder changes, by `osm-updates.yml` (one
Overpass dataset at a time); it republishes only when the data changed. It publishes `traction-data`
with `power/power-facilities.geojson` and its coverage manifest. The application
loads this file on demand in the Power view and reuses it after language or
view changes. Visitors never query Overpass.

`traction-data` holds each power snapshot twice: as plain GeoJSON and as a gzip copy
(`.geojson.gz`). The site deploys only the gzip copies of the energy supplies,
conductor rails and chargers, and electrification signals. A selected regional
extract can supply the same three gzip files without the plain copies.
The browser accepts gzip bytes or a response already decoded by the server.

The Power view requests each complete file on first use, from zoom 10 for
facilities and methods and zoom 13 for signals. A worker decodes each
snapshot and indexes its geometry bounds. Both Canvas and WebGL receive
whole features intersecting a padded region around the view, in their
original order. Panning beyond that region selects new features from the
same snapshot. Changing language regenerates local labels. If the worker
is unavailable, the browser uses the same bytes and selection locally.
This reduces main-thread work without reducing the download size or
changing the selection of mapped supplies.

`site.yml` validates the gzip copies against their manifests, then removes
the uncompressed files from the site, which saves about 100 MB of the
GitHub Pages limit. The plain files stay on `traction-data` for the workflows
that read them.

Primary references:

- [OSM railway supply tagging](https://wiki.openstreetmap.org/wiki/OpenRailwayMap/Tagging)
- [Traction substations](https://wiki.openstreetmap.org/wiki/Tag:substation%3Dtraction)
- [Traction feeding points](https://wiki.openstreetmap.org/wiki/Key:railway:electricity)
- [Power frequency tagging](https://wiki.openstreetmap.org/wiki/Key:frequency)
- [Provider import](https://github.com/hiddewie/OpenRailwayMap-vector/blob/master/import/openrailwaymap.lua)
- [Provider tile properties](https://github.com/hiddewie/OpenRailwayMap-vector/blob/master/import/sql/tile_views.sql)

## Electrification signals

Power shows electrification signals from zoom 13 as small amber dots with a
dark outline. Present supply points have a light rim. Examples of signals
include advance warnings, instructions to lower the pantograph or switch
the main switch off or on, and the end of the catenary.
Selection is by tag alone: every `railway=signal` node recording
`railway:signal:electricity` (other than `no`), whatever its national value.
The provider's signal tiles mark a signal as electricity only when its value,
function and form match the provider's per-country catalogue. On 26 October
2026 about 3% of mapped values were outside it, mostly French, Portuguese,
Spanish and Austrian tram signals, which the provider shows as unknown
signals. The Power view therefore uses its own tag-based snapshot, so every
country's signals are treated alike. As with the other Power features, the map
carries no text for them. Deactivated signals
(`railway:signal:electricity:deactivated=yes`) are hollow and follow the
planned/former setting. Selecting a dot shows the recorded signal value,
function, form, applicability, turn direction, voltage, frequency and facing
direction. A dot is a mapped location, not a live aspect.

`scripts/build-signals.mjs` collects them worldwide in the same request per
region as the signals without a direction (one download of `railway=signal`
nodes for both: signals without a direction, plus electrification signals with
one), and publishes them with the validation and digest-bearing manifest shared
with the conductor-rail supplement (`scripts/staged-overpass.mjs`). Regions
answered before the two downloads were combined are reused and only fetch the
electrification signals that have a direction, as they were at the reused
response's database time (`[date:"<time>"]`), so the stored region describes
one moment.

Each region's response is stored and kept: it is downloaded once, then brought
up to date at most once a week (`SIGNAL_UPDATE_DAYS`, default 7) with only what
changed since its OSM database time, an Overpass augmented diff
(`[adiff:"<time>"]`, which the server answers in XML only). Created and changed
signal nodes replace the stored ones by id; deleted nodes, and nodes that no
longer match (for example a removed `railway:signal:electricity`), are dropped.
A change request that times out is split into quarters. The first quarter to
answer fixes the end time and the others ask up to that same time
(`[adiff:"<start>","<end>"]`), so the region is stored as of one moment. The
boxes that answered are recorded with the region (`changeParts`), and its next
update asks them directly rather than timing out on the whole region again; a
record that no longer partitions the region is ignored. A failed or incomplete
change request leaves the stored region unchanged and publishes nothing.
`scripts/build-electricity-signals.mjs` still builds the electrification
snapshot on its own with a full download, as a manual fallback.
`traction-facilities.yml` publishes `power/electricity-signals.geojson` with its
digest-bearing manifest; site assembly accepts snapshots made before this file
existed and validates it once present.

## Means of power delivery and traction, charging and catenary equipment

Power view draws how power reaches the train, and how the train is propelled
or held, as strokes beside or along the track from zoom 10. Several can show on
one track (for example `electrified=contact_line;rail`):

| Recorded tag | Stroke |
|---|---|
| `electrified=contact_line` | the track colour alone (overhead contact line) |
| `electrified=rail` | dashed, one side, in the system colour (third rail) |
| `electrified=4th_rail` | dashed on both sides (third and fourth rail) |
| `electrified=ground-level_power_supply` | dotted light centre line |
| `electrified=inductive` | dash-dot, one side, in the system colour |
| `propulsion=linear_motor` | purple centre line |
| `rack=*` (`yes`, `abt`, `strub`, `riggenbach`, …; not `no`), or `traction=rack` | dark ladder ticks along the track |
| `traction=cable` | dark long dashes, one side |

Funiculars (`railway=funicular`, about 2,600 OSM ways) are cable-hauled by
definition and take the cable stroke from the provider's `feature=funicular`;
`traction=cable` (about 15 ways, e.g. street cable cars) still comes from the
snapshot. In the Infrastructure view funiculars have their own track colour
and rack railways the same ladder ticks as here.

Aerial cableways and lifts show in every view from zoom 12, as part of the
transport network even where a view has no data on them. Cable cars, gondolas
and mixed lifts (`aerialway=cable_car|gondola|mixed_lift`, about 3,200 OSM ways)
have close dark ticks; chair, drag, T-bar, J-bar and platter lifts have sparse
ticks. Other `aerialway=*` values and stations are not drawn as lines. They
come from the project's own aerialway snapshot (see
[data maintenance](data-maintenance.md#escalator-moving-walkway-elevator-and-aerialway-snapshot)).

In the Infrastructure and Power views the cable is thin grey, as OSM Carto
draws it, and those legends key both kinds. Every other view colours the cable,
drawn thinner than that view's thinnest track (sidings, or a dual-gauge half in
Gauge) so it never reads as ordinary railway, by that view's own value from the
way's tags, as it does tracks:
Owner by `owner=*` (the same colour as a track with that owner, listed in the
"in view" legend), Speed by `maxspeed`, Service as other track, and Gauge,
Loading, Axle and Control as unknown, since aerialways carry none of those. The
ticks stay in every view, so the type still reads. Escalators, moving walkways
and elevators follow the same rule, keeping their arrows. They show on every
background but satellite. Named aerialways are labelled like railways, with the
same label style, in every view, and follow the railway Names setting; the
basemap road labels leave them out. Clicking an aerialway shows its name, kind,
type, owner, maximum speed and OSM way.

`rack=*` (about 2,100 positive OSM ways in October 2026, against 34 for
`traction=rack`) is read straight from the provider's detailed railway tiles,
which carry it as `rack`; the track inspector names the rack system. The
maintenance snapshot keeps the rarer `traction=rack`.

Lifecycle prefixes are honoured; planned and former tracks are faded and follow
the planned/former setting. The legend draws each sample from the same stroke
definitions as the map. Method labels appear from zoom 12 and follow Labels;
clicking a stroke shows its method, propulsion, traction, recorded
voltage/frequency, conductor contact position (`electrified:rail`) and OSM way.
Power colours still follow the electrical system. The supplement keeps these
tags because the provider's railway line tiles carry voltage/frequency but
discard `electrified`; overhead contact line, by far the most common, is the
electrified track without another recorded means. Unknown method or low DC
voltage alone never establishes third rail. Snapshots built before the
per-method fields existed are read from their recorded method until the next
snapshot replaces them.

**B** markers show battery train charging from zoom 12. Selection accepts an
explicit `railway=charging_station`, or `amenity=charging_station` /
`man_made=charge_point` with explicit rail-vehicle tags (such as `train=yes`).
Railway landuse, a nearby station and an operator name alone are insufficient;
station car-park chargers must not become train chargers. This accepts explicit
source tags and does not prescribe a new OSM tagging convention. Charger socket
and output tags are retained in the details. An ordinary power socket or an
electrified terminal is not automatically classified as a battery charger.
Facilities absent from the source data remain absent from the map.

Catenary masts and portals use the provider's `electrification_catenary` endpoint
from zoom 16, with mapped references from 18. Clicking a mast or portal links to
the original OSM node or way. All these layers are independent of Destinations;
planned/former conductor rails and chargers follow the existing inactive setting.

The maintenance-only `build-power-methods.mjs` writes
`power/power-methods.geojson` and `power/methods-manifest.json` on `traction-data`.
It covers every world quadrant and keeps exact completed responses. A response a week old takes the changes since its database time, and a failed change request keeps it for the next run. A response made by another query takes those changes and only the difference between the two selections (`updateElements` in `scripts/overpass-adiff.mjs`); if that fails it is downloaded in full. There is no age limit, since the changes keep a response exact. A cached response with a partial/error remark or invalid geometry is not an eligible incremental base, even if its query changed: that region is downloaded again and must validate before its checkpoint or publication is replaced.
A spatial split decision stays for as long as its query is unchanged, so a
region known to exceed the server's limits is asked for in its parts, never
whole again. Each run has hard limits of 96 requests, 100 MB of
downloaded response bodies and one hour. Consumed bytes include interrupted
bodies; once the byte budget is used, no further request or retry delay starts.
A complete final response at the exact limit may still publish, including when
remaining regions come from cache. There are at most three attempts per query
and six subdivision levels. HTTP request/authentication failures, malformed
JSON, unknown error remarks and incomplete geometry terminate immediately.
HTTP 408/429/500/502/503/504 and temporary transport failures retry the same box;
they never cause spatial fan-out. Connection/header/body timeouts and opaque
fetch deadlines are transport failures too: a stalled connection does not
establish a spatial query failure. An explicit Overpass query timeout or
memory-limit response subdivides immediately: repeating the same execution-limited
box consumes capacity and a later transport failure can obscure its limit evidence.
Transport and admission failures still retry the same box, without subdivision. Retry-After is
honoured up to five minutes from receipt of the response headers, including
successful responses and interrupted bodies. The remaining pause carries across
changes, retries, later boxes and query-limit subdivisions; body-reading time
counts toward it and an early timer wake is rechecked. The existing 10-second
spacing and 40-second retry backoff remain minimums. Longer requested waits or
an exhausted time budget stop before another request, retaining completed
checkpoints for later resumption. A final successful response needs no further
wait and may still publish. This is shared with the standalone electricity-signal
builder and is a per-run pause, not a durable cross-run or provider-wide daily cap. Completed child boxes and split decisions survive
failed runs, so resumption does not repeat failed parent queries. Refresh mode
ignores completed responses but keeps split decisions.

With `RAILWAY_WAYS_STORE` set to a copy of `railway-ways-data` in which every
stage is complete, `build-power-methods.mjs` builds the same features from the
stored merged responses (`scripts/railway-ways.mjs`) and makes no Overpass
request. Its manifest then has `partition: "railway-ways-stages"` and one
coverage leaf per stored region (`stage`, `part`, `bbox`); validation requires
those leaves to tile every stage part's box exactly (quarters, at most six
levels), in place of the world quadrants. The stages cover the whole world
through the rest-of-the-world remainder (`STAGES_COVER_WORLD` in
`scripts/download-stages.mjs`). The store is used only when every stage in it
is complete with its current parts (its recorded `leaves.key`): a world stage
last fetched with its earlier boxes could leave places out. Until then, and
whenever the store cannot be loaded, the builder downloads as before.
`traction-facilities.yml` loads the store before this step.

The query first collects bounded amenity/charge-point candidates, then applies
the 14 railway-use hints within that named set. This factors the original 240
selectors into 32 spatial primary searches and 14 local hint filters without
changing their raw selection or the geometry/classification rules. It avoids
repeating common railway/landuse value scans for every charger lifecycle key.
The query uses a separate v2 checkpoint namespace: v1 responses and split
decisions are preserved, while expensive-query split routes are not carried
into the optimized query. Completed v2 queries and v2 split decisions remain
resumable. Existing facility v6 caches and the published data schema are unchanged.

Publication requires a nonempty, deduplicated dataset, exact coverage of all
eight world quadrants without gaps/overlaps, and a SHA-256 digest tying the
manifest to the GeoJSON. Failed acquisition preserves prior output. Files are
staged after validation and the manifest is replaced last. Both the traction
publisher and site assembly reject incomplete or mismatched supplement files;
legacy snapshots lacking both files remain usable while the first build is
pending. The published files and coverage must be inspected separately from
fixture rendering checks. Overpass's [admission and rate-limit documentation](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html)
distinguishes HTTP 504 admission failures from query execution limits.
The existing v6 supply cache remains separate and reusable. The facility workflow
validates both datasets before publishing. Rendering code alone does not supply
new geometry: the supplementary snapshot must finish and be deployed too.
Same-language style replacement restores cached facility and method data into the
new MapLibre sources without downloading again.

## Extract propulsion attributes

The Geofabrik power-method builder retains explicitly tagged `propulsion=maglev`,
`battery`, `hydrogen` and `steam`, including lifecycle-prefixed forms. It also
retains overhead `electrified=contact_line` geometry only when an explicit contact-
line subtype or multiple distinct valid voltages are recorded, and ordered semicolon-separated
voltages as `voltages` and `voltages_secondary`. The numeric `voltage` remains
the first recorded value; a malformed list is not partially normalized.
These are recorded tags, not deductions from rolling stock, nearby supplies,
or `electrified=no`. The existing Overpass selection stays unchanged.

These attributes require a published extract snapshot that includes them.
Older snapshots can lack the tags needed to draw a propulsion stroke.

## Power display domains

The facility colours in the [legend](#railway-energy-supply-facilities)
come from the same kind definitions as the map. A signal, a supply point
and a traction stroke each have a different key.

Explicit propulsion flags from extract snapshots add steam and maglev casings
and battery/hydrogen outer strokes. The legend samples use those same stroke
definitions. A missing flag or `electrified=no` produces no propulsion stroke.
Civil-network snapshot loading and expanded circuit/cartographic overlays remain
a separate rollout; this display change does not claim their coverage.

The [approved contact-line key](https://wiki.openstreetmap.org/wiki/Key:electrified:contact_line)
records `trolley-type`, `rail` (rigid overhead conductor) or `catenary`.
The extract supplement exposes `contact_line_type`, `catenary_trolley` and
`catenary_rigid` from those explicit tags, scoped to the same lifecycle.
[Conductor-rail contact](https://wiki.openstreetmap.org/wiki/Key:electrified:rail)
records top, side or bottom in `rail_contact`. No three-phase classification
is inferred from wire count or frequency; its source representation still needs
verification. Ordinary single-voltage overhead geometry stays with the existing
provider instead of enlarging the global supplement.

### Optional energy context client

The Power view alone requests the optional `energy-network-data` snapshot. Deployment validates its manifest, bundle indexes, compressed sizes, and tile coordinates before including it. An absent branch creates an unavailable manifest; transport failures remain deployment failures. Until a complete refreshed extract snapshot passes publication checks, the client returns empty tiles.

Overview bundles serve zooms 5–7, context bundles serve zooms 8–11, and detail bundles serve zooms 12–14 and retain feature-specific visibility thresholds, including zoom-13 storage and service detail. Domain colours, circuit patterns and point badges distinguish electricity, fuels, coal, water/steam, battery, hydrogen and servicing. Civil sites have dashed outlines. A solid outline for an industrial site requires a [mapped siding or spur entering the site](energy-evidence-followup.md). The inspector distinguishes this from other track intersections, nearby tracks and loading racks. These observations cannot confirm deliveries or access. Traction circuit styling requires an explicit railway/traction usage tag. It does not assert that a nearby grid circuit supplies a railway.

Expanded propulsion data preserves overhead trolley and rigid subtypes. From
zoom 10, a track with two mapped supplies can show a different colour on
each half. Select the power stroke to read the first two distinct voltages.
The extract uses one shared frequency or the frequency at the corresponding
source position when the lists have equal lengths. Zero Hz denotes DC.
The inspector marks a missing pairing as unknown and lists further voltages
separately. A raw tag can contain a list or an unrelated term. It does not
establish a pairing. If one voltage repeats with conflicting frequencies,
the converter leaves its frequency unknown.

Atlas branch, metro and mainline overviews use the first supply for the
single track colour. Select a line for both supplies and the recorded lists.
The inspector distinguishes a shared frequency from unmatched lists by
showing the original values. For example, `750;25000` with `0;50` means
750 V DC and 25,000 V AC at 50 Hz. With `0;50;60` the pairing is unclear.
The details keep those three values separately. Construction and proposed
lists appear with their stage when that stage supplies the overview. They
do not set the operating colour. Older tiles and detailed provider lines
can have less information. Mapped supplies alone cannot establish which
is in use.

The energy builder carries every eligible geometry through subdivision. Each vector tile includes only features whose first display zoom has been reached. An empty parent can still have visible children. For `power=line`, an explicit railway usage or a mapped traction frequency starts at zoom 5. Other lines start at zoom 5 for 380 kV and above, 6 for 220 kV, 7 for 150 kV, 8 for 110 kV and 9 for lower or unknown voltages. Each threshold uses the highest numeric voltage in the list, in volts. This separates dense regional lines from the overview while keeping the full data export.

Fuel and gas pipelines appear at zoom 7 for an explicit transmission role, zoom 10 for gathering, distribution and facility pipes, and zoom 9 for missing or other roles. A list containing transmission starts at 7. Staged roles take precedence over unprefixed usage for the corresponding stage. Hydrogen starts at 8 and water or steam at 10 regardless of pipeline role. These display thresholds do not establish who uses a pipe. The full geometry remains in the export.

The candidate shows electricity plants from zoom 9, or 6 for plants with siding evidence. Individual generators start at zoom 11 except for separately mapped photovoltaic panels and solar thermal collectors, which normally start at 14. The later zoom requires an explicit `generator:type` of `solar_photovoltaic_panel` or `solar_thermal_collector` for every listed unit. A solar source alone leaves the generator at 11. A stage-specific type takes precedence. Battery storage keeps its own threshold. A row of panels cannot establish the site boundary or capacity. All of these units stay in the feature export.

Where there are more than 1,024 of these units in a buffered zoom 14 tile, individual units in that group appear at zoom 20. A 512-pixel tile with a regular 32 by 32 array has only 16 pixels of space per unit. The threshold is a display rule. It says nothing about generation capacity. A unit that crosses the boundary appears at the same zoom on both sides. Other generators, lines, plants and substations remain on the ordinary map at close range. An earlier candidate may only contain the three original zoom bands.

Ordinary detail geometry reaches zoom 14 with sub-metre quantization at the equator. Schema 2 uses fixed bundle zooms 5, 8 and 12. Schema 3 adds a list of smaller child bundles in dense areas. Readers select the deepest listed ancestor of a requested tile. Schema 4 adds the separate equipment source at zoom 20. Every format rejects a compressed bundle of 350,000 bytes or more. If a single tile reaches that size, the candidate fails. Global acquisition, camera measurements and browser rendering checks remain necessary before worldwide rollout.

The manual assembly workflow also builds a complete energy candidate, validates it and retains a seven-day artifact with cold viewport accounting. It does not publish this candidate. `measure-energy-network.mjs` sums compressed bundles plus metadata over conservative north-up flat desktop windows, including dateline wrapping. Its report distinguishes failures of the 350 KB viewport budget from individual-file limits. Rotated, pitched and globe browser requests still require measurement before publication.

The [camera budget acceptance](energy-viewport-acceptance.md) adds actual renderer
request sampling for rotated, 60°/80° pitched and globe views, tier boundaries,
and overscaling. Its default CI inputs are synthetic; an explicit local-candidate
mode reads only existing candidate files. Every response counts toward the same
350,000-byte threshold, including metadata and repeat reads. These sampled results
do not certify a worldwide viewport bound or replace the complete-source gates.
