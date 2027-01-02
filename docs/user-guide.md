# Using Railway Atlas

[Documentation index](README.md) · [Project overview](../README.md)

## Find and inspect railways

Use station search to locate a place and choose a railway view: infrastructure (the view on a first visit), maximum speed, power, train control, gauge, loading gauge, owner, or service (selected passenger routes drawn along the tracks they use). Click a railway, station or level crossing to see what is recorded for it, with a link that opens that very object (node, way or relation) on OpenStreetMap.

Service coverage is partial. Grey track means no route overlay is visible at this zoom. A route may fall outside the [current selection](service-frequency.md#which-routes-can-appear) or lack usable geometry. A departure can appear at a station even when its route is missing from the map.

A service line can group local, rapid or other trains with different stops.
If their names differ, look for the shared route reference or a list of names.
Open the line to compare the names on that stretch with other names in the group
and see which OpenStreetMap relations contribute. Older map data may show only
one name. A frequency for the group on that stretch does not tell you how often
each train calls at your station.

A station's panel lists rail departures at matching or nearby stops from [Transitous](https://transitous.org), which combines operators' published timetables (GTFS) with their live updates (GTFS-RT) where they publish any: live rows show the expected time and the delay, others the timetabled time, and cancellations are marked. Coverage follows what operators publish. If no rail timetable stop matches within 400 metres, the panel reports that no nearby stop was matched; this does not establish that the station has no published timetable. A malformed or failed stop lookup is reported as a loading failure. “Journey from here” and “Journey to here” open the Transitous journey planner with the station filled in. Only opening a station sends its position to Transitous.

At zooms 3–11, the worldwide station markers can also carry an official
name, a UIC name and a country code from the mapped station. The board
can match those names exactly, including a country suffix such as “(DE)”
when the station records that code. The rail mode must agree for these
extra matches. A UIC number, operator or network alone is insufficient.
This helps distinguish some stations near borders. A station
can still have several stops or a different name in the timetable. Older
snapshots and other map sources may lack those fields.

In newer worldwide station tiles, a marker also records the mapped
position for departures and journey links. At the widest views the centre
of a drawn marker can be hundreds of metres from that position. Older
tiles use the marker coordinates. A mapped centre can itself be far from
a platform or from the timetable stop used by an operator.

At zoom 14 and above, Infrastructure shows counts of mapped running tracks
in boxes. Station counts also include sidings unless the way has a yard,
spur or crossover role. A question mark after a number means some nearby
track or station data failed to load. Both the number and
the type of box can change when data arrives. Hidden labels, a missing map
tile or insufficient geometry can leave a location without a box.

Miniature and preserved railways can also have a proposed, construction
or former stage. A preserved railway may still run trains. Earlier snapshots
can omit these stages, and miniature lines appear from zoom 10.

Select a detailed track to compare a present line with any independent
**Lifecycle tags** found for that way. A tag such as `disused:railway=rail`
can refer to an earlier alignment. A flag such as `disused=yes` conflicts
with a present track, so the current speed is uncertain. Check the way
version, dates and mode before using either observation. A missing row
can also mean the comparison was unavailable or the snapshot predates
this check. These tags cannot confirm what trains run today.

On some lines the source records more than one former status. Select
the line to read the recorded tags. **Former** can mean that the exact
condition of an alignment is unclear. A gauge or an owner listed there
does not establish the gauge or owner of any present track.

The inactive layer follows mapped railway lines. A platform, station building
or land parcel with a railway status does not by itself locate a track.
Some spans, tunnels and closed loops are railway lines in their own right.

An inactive railway can share a path with a road or trail. If the source
gives the railway its own name, Atlas uses it on the line. Select the line
to see a different general name on the same way or conflicting railway names.
The available names can change with the data source at zoom 12.

Some stations have names only in specific languages. When a search result
has no primary or preferred name, Atlas shows the full recorded spelling
that matched your search. A station code stays in the details.

On the map, a station can keep its local name if a translation is missing
or if Atlas cannot tell which station a translated name belongs to. The
station marker can still appear when its label has no room.

Atlas searches current alternative, official, short, local, regional,
national and international station names. It also searches the railway
names recorded in `uic_name`. It omits overlong UIC lists, seven-digit
codes and entries that repeat the operator, network or railway reference.
A match can lead to a station with a different display name.
Former names are excluded from this Atlas index. Railway facility and
place providers have their own search rules. For common terms, try the
full name in the local language, including accents. A warning identifies
crowded searches that may omit matches.

The station panel measures from the mapped station point on the WGS 84
ellipsoid, including across the date line. A timetable stop exactly 400 m
away qualifies for matching. Atlas checks at most two distinct Transitous stop IDs from the returned
rail stops. Matching names take priority. A suffix such as 駅, 站 or 역
can be omitted from a stop name. The same character inside a name can
distinguish two places, such as 长春站北 and 长春北, so Atlas retains it.
Atlas can also match Goodwood and Goodwood Railway Station when
the mapped station and the timetable stop both indicate trains.
This rule covers Railway Station, Train Station, Railroad Station and
Rail Station. Tram Stop requires tram service on both sides. Atlas
compares the whole remaining name and removes only one such ending.
If no name matches, the panel
lists the closest stops under Nearby departures with their approximate
straight-line distances. These stops may serve another station. Journey
links then start or end at the mapped coordinates. A notice identifies
when the two-board limit omits other eligible stops returned by the lookup.
An empty subset says nothing about those other timetables. A single search near a pole or the date line can return fewer candidates.
Duplicate station-search results also use the short way across the date line.

From zoom 14, nearby transport lists up to eight facilities within 500 m
from the loaded map data. A facility just across a tile edge can appear
if the loaded tile includes it. If the same point is also in its own tile,
the list uses that tile's details. If equally authoritative copies disagree,
the panel flags the conflict instead of picking a name. Panning can
change the available data.
Interchanges take priority over local stops.
The cutoff uses the distance before rounding. Points in a large station
can be far from its entrances. Check actual walking routes separately.

When a source supplies a separate train name or number, look for **Train**
beside the line badge. Expand a departure for the full route name if one was
supplied. That name stays visible if the schedule request fails. A numeric
short route label alone cannot serve as a line name. Repeating it in the
trip field does not turn it into a train number.

Repeated observations within one timetable board are combined only when their
trip and route identifiers, boarding stop, arrival/departure event, explicit
direction, service names, mode family, destination and scheduled time agree. Distinguishable simultaneous services remain separate. A combined
row retains any cancellation and uses a live prediction when available. When
live predictions disagree and no update timestamp is available, the later
predicted departure is displayed consistently; this does not establish which
update is newest. An explicit live platform is retained when another update
supplies only a departure time; scheduled platforms remain a fallback. If live
platforms conflict, the platform attached to the later predicted departure is
used, with a consistent choice for equal times. This also cannot establish which
platform update is newest. Matches between different boards require the same
finite scheduled instant, including seconds; equivalent time-zone representations
are compared as instants. Different or invalid scheduled times remain separate,
even within one displayed minute. When a schedule is absent, the existing actual-time
fallback is used. Precision disagreements are not guessed away; they can leave
duplicate-looking rows until stronger shared identity evidence is available.
The existing same-minute candidate checks remain in place so this stricter time
condition cannot choose between previously ambiguous trains. Ambiguous matches
between different boards remain separate. An unnamed observation cannot link
departures with conflicting line names unless every record identifies the same
dated boarding event. Numeric route references can still distinguish services even
when hidden as line names. Numbers recognized as internal route IDs do not
supply that evidence. The map requests up to two boards per station.
Different trip labels also keep simultaneous trains separate unless every
record identifies the same dated boarding event. In that case the board
reports differing labels and lists them when expanded. A missing train
number cannot resolve an ambiguity. The same public number on two
differently named lines does not establish a through service.
Different numeric destination components
(for example, Terminal 1 and Terminal 10, or Central and Central 2) also prevent
the entire candidate group from merging. Bilingual names may repeat the same
numeric component. Numbers attached to additional service descriptions are not
guessed away, so this conservative check can retain duplicate-looking rows.
Complete destination text must also agree: Central and Central Park, York and
New York, and 中央 and 中央公園 remain separate. Different scripts alone are
not evidence of a translation: Central (北), Central北 and (North) 中央 retain
their qualifiers. The known 桜木町 / Sakuragichō and Terminal N / 第N航廈
bilingual pairs remain compatible, as do the leading service tags `(Local)`,
`(普通)` and `(普通 Local)`. Other aliases and unknown tags remain part of the
destination, so some duplicate-looking rows stay separate until stronger source
evidence is available. These checks veto the entire group without choosing a
smaller subgroup. If recognized MOTIS trip IDs identify different trip instances
within the same dataset, those rows also remain separate, even across different
stop boards. A cancellation from one instance cannot cancel another. Unrecognized
or missing IDs supply no dataset identity; route and agency labels are not used
to infer it. A bounded exception permits different display names and destination text when
all observations share the same recognized full dated MOTIS trip ID, nonempty
route and boarding-stop IDs, mode family, exact scheduled instant and event type.
This adds a candidate without deleting existing competitors: ambiguous groups
still remain separate, and mixed groups cannot inherit the exception from one
matching pair. Explicit direction disagreements veto the entire group. Direction
values are source-relative; this conservative veto may retain real cross-feed
duplicates, and equal direction values alone prove nothing. String and integer
representations of the same direction compare equally.

Expired observations can contribute cancellation only after the full identity
and ambiguity checks, including expired competitors. They cannot replace a live
platform, prediction or the upcoming trip/stop/event tuple. Missing, malformed or
unrecognized IDs do not qualify for the new exception; they retain the existing
label-based matching rules. Contradictory identity fields therefore deny this
shortcut, not every possible legacy label match. This does not establish full
cross-source train identity or resolve the broader identity audit.

If one matching timetable loads before another, the station panel shows its
departures as a provisional list. The app still reconciles both timetables before
offering full train schedules. An empty first response does not establish that
there are no departures.

An invalid departure-board response counts as a loading failure, not an empty
timetable. This includes malformed rows or wrong-typed fields consumed by the
board. Each selected board is parsed independently; one invalid row rejects that
board rather than presenting an incomplete subset as successfully loaded. Optional
null values retain their existing fallback/filtering behavior, and unused provider
extensions and excluded travel modes do not need rail-row fields. If a selected stop’s departure board fails while another loads, usable departures
remain visible with an incomplete-load warning. The same warning appears when the
successful boards return no upcoming rail departures; this is not a complete empty
result. Reopening or redrawing a station within the existing one-minute cache keeps
that status, including when a translated label changes. Cache identity follows the
mapped object or scoped source identifier where available, with raw names as a
fallback; resolving an unnamed station still allows a new named lookup. After the cache expires, opening the board again checks the selected
stops afresh. This status describes those requests only, not worldwide timetable
coverage or the map’s separately matched frequency profiles.

Bare numeric departure labels are omitted from the line-name badge unless the
source also supplies a nonempty, nonnumeric long route name. Surrounding whitespace
and decimal digits in other scripts follow the same rule. Meaningful text and
alphanumeric service labels remain available; otherwise the badge shows the mode.
Raw labels and identifiers remain available to reconciliation, so hiding a number
does not make two differently numbered routes compatible. This display guard does
not prove that a number is an internal ID or a public route reference. The board
does not infer a separately labelled public ref from an ambiguous numeric field;
broader cross-feed identity and public-ref verification remain open in
[issue #113](https://github.com/c933103/openrailwaystyle/issues/113).

Stations appear progressively as you zoom in. Construction, proposed and former lines use distinct patterns. The [rendering reference](rendering.md) explains symbols, zoom levels, units and coverage limits.

Train control shows up to three protection systems or operating methods as adjacent colour bands along the track. KTCS-1, KTCS-2 and the metro variant KTCS-M have separate colours. A KTCS-2 line from the detailed provider can include a section tagged for both levels 1 and 2. Select a track to check for the original values. Kavach identifies the Indian protection system without specifying a version. Colour alone cannot establish compatibility or safety. Track circuit block (TCB) and track warrant control (TWC) can coexist with automatic protection. Grey can mean unknown protection. A provider code of “none” can result from a negative for just one system. Select the track to see that uncertainty. At higher zoom, selecting a single track also checks the dated OpenStreetMap snapshot. The details list the way version, stage and recognized control tags, including qualified and negative values. There are separate messages for an unmatched way, a matched way with no recognized keys and an unavailable snapshot. A map line and a snapshot can describe different versions of a track. Hover over a short system name in the legend or infobox for the full description, or tap/click the name to expand it. The same descriptions can be opened with the keyboard.

Power shows mapped railway electricity supplies, diesel/fuel and coal facilities, and steam-water towers, tanks and cranes. Click a supply for its recorded details. Museums and theatres remain visible as surrounding context without opening a facility infobox.

### Road and pedestrian crossings

In Infrastructure, a dark brown cross marks a mapped road crossing
and a lighter one marks a pedestrian crossing. Crossings only on minor
tracks, including tramways, appear from zoom 11. Select a marker to
check its source and mapped equipment. A tram-specific tag is reported
even when the crossing does not share a mapped track node. A shared
street can give rise to a crossing tag without a separate passage.
Neither the marker nor its absence establishes access or safety.

## Display settings and sharing

On the drawn map, **Protected areas, heritage & jurisdictions** controls
the thin grey dashed lines in the **Transport & planning key**. Local
administrative boundaries start at zoom 7, with finer subdivisions at
zooms 11 and 12 where mapped. Turning the setting off leaves the country
and regional outlines in place. Coverage varies by country. The map
provides planning context only and cannot establish legal boundaries.

With Destinations on, bed symbols appear from zoom 14 at mapped visitor
accommodation, including guest houses, chalets and alpine huts. One resort
can have several symbols. A symbol gives no information about vacancies,
access rules or opening dates.

Station search and responsive controls. Display settings and the label language are remembered in a cookie; the last map position, heading and projection are stored locally in the browser. Ordinary panning, zooming and rotation do not rewrite the URL or add map positions to browser history. The link button (🔗, Copy map link) creates a shareable URL with the current map position, orientation and display settings on demand. Opening such a link applies its position and settings, then removes those parameters from the address without discarding the selected view. Copying the address bar instead of using the link button does not capture the current map position. The coordinate button copies the GPS coordinates of the map centre (latitude, longitude in decimal degrees).

The shared language selector offers local names or 12 languages. It uses recorded names and fallbacks, without automatic translation or script conversion; see [label rules](labels.md).

Under the view buttons, the background can be the drawn map, satellite imagery alone, or hybrid: the imagery under the railways (and stations) of the chosen view, without the map's roads and labels. The imagery is EOxCloudless (Sentinel-2, 10 m per pixel): stations, yards and track corridors show, not single tracks.

The gear button opens the settings, in place of the map controls (‹ returns): in three groups (railways, surroundings, map), they control the boxed track counts of the Infrastructure view, transport facilities, destinations, planning constraints, relief and the readout under the scale bar: the coordinates under the cursor (the map's centre on a touch screen) and the zoom. With the map focused, the arrow keys pan smoothly while held (a short press moves one step); Shift with an arrow turns or tilts the map. On small screens the controls start folded away; the panel's title and its fold button stay in view when the panel scrolls. Under the legend, “How to read this view” explains the current view's colours.

## Install as an app

The atlas can be installed on a phone, tablet or computer from the browser (for example “Install app” or “Add to Home screen”); it then opens in its own window. The app's own files are kept for opening without a connection, but the map data needs one.

## Navigate and change detail

The compass resets north. The location button shows your position (the browser asks first; the position stays in the browser) and follows it as it moves, with the direction of travel where the device reports one; moving the map stops following, and pressing the button again resumes it. The “more detail” button cycles through 100%, 50% and 25%: the next zoom level is drawn at half size, then two levels further in at a quarter size, so the same area shows more tiles and features. Its tooltip reports the scale.

The map reopens where it was left, on the globe or flat map as last used. The Globe view button (🌍) stays highlighted when globe mode is selected. Zoom out to see curvature; at close zoom the map gradually renders flat even while globe mode remains selected. Dragging the globe keeps its direction and the compass heading: sideways along the parallel, up and down along the meridian. Beyond 85° (the polar caps) it turns as a ball and carries on over the pole, including close-up views, after which the map is the other way up. The planet keeps its size as the view moves.

The map switches to the globe automatically below zoom 4, and back to the flat map from zoom 4 unless most of the view is beyond 60° N or S. A manual globe/flat switch suspends that automatic behavior in the current tab, including reloads. A new tab starts with your saved Automatic globe setting, not the previous tab’s temporary override. The setting can also be turned off permanently. Polar coverage and its resolution are described in the [data maintenance guide](data-maintenance.md#polar-caps).

## Draw and measure

Draw points, lines, smooth curves and areas with a chosen colour, line style and
width. Drawings include length and area measurements, are kept in the browser,
and can be saved or opened as GeoJSON.

Opening a file keeps usable drawings even when another feature or independent
multi-geometry component has a malformed coordinate list. A line or imported
area outline with an invalid vertex is skipped as a whole, so missing coordinates never create a
new connecting segment. The opened count describes the drawings accepted from
that file. The same validation applies when restoring saved browser drawings.

A line can mix straight sections and curves. With **Curved** on, newly added points
form a smooth curve; with it off, they form corners. A curve leaves and joins a
straight section along it, without a corner. The measure tool supports
multi-segment distances, with the height difference and gradient (% and ‰)
between the first and last points, and curve radius, using a least-squares
circle through three or more points clicked along a curve.

If either endpoint height cannot be loaded, the finished distance remains
available and reports that its end-to-end heights are unavailable. It stops
showing a loading message and does not invent a gradient or retry on redraw.
Use **Retry heights** to try the same endpoints again while keeping the distance
and editable points. Clicking an existing endpoint still selects it for editing.
You can also clear the measurement and finish a new one.

With the drawing tools closed, click a drawn line to see its elevation profile.
The chart uses 21 to 201 evenly spaced samples and aims for about 10 m between
them. Longer lines have wider spacing. The chart shows the lowest and highest
points, ascent, descent and the steepest stretch. Hover over the chart to
mark a place on the map.
If some terrain heights fail to load, the profile is marked incomplete and leaves
those stretches blank. Its statistics cover only the available samples; ascent,
descent and steepest gradient never bridge a missing sample. A gradient is
unavailable when no connected stretch has enough height samples. Hovering a gap
reports that its height is unavailable.
Heights describe the ground or seabed. Track level can differ on bridges or in
tunnels. Atlas uses neighbouring ground and other zoom levels to repair
isolated pits and a faulty band along 120° E in the Taiwan Strait. A repair can
fail or time out. A measurement stays blank wherever it would mix a missing or
out-of-range pixel into the surrounding heights. At a tile edge the reading
uses surrounding pixels on both sides. If an adjoining tile is missing, the
affected sample stays blank. Other heights remain available.

In either tool, drag a point to move it or click to select it. In the drawing
tools, the small dot in the middle of each segment adds a point there (click it,
or drag it to where the point should go). A selected point
can be deleted after confirmation or switched between corner and curve point.
Selecting an endpoint of a finished line lets you extend the line.
**Clear** asks before removing all drawings, including an unfinished shape or
a line being extended. Declining keeps both the saved drawings and the work in
progress; accepting leaves the chosen drawing tool ready for a new drawing.

## Understand the limits

On lines that share a way with a road or path, a general speed might
belong to road traffic. This includes old railway alignments. Updated
Atlas tiles use only limits tied to the railway or its recorded stage.
Open a track to check the tags. **Shared track snapshot** identifies
the source used to check a detailed line. The provider may have a
different date. Conflicting versions, railway types or uncertain
operating status can leave the rail speed unknown. When the check is
unavailable or there is no match, the map can still show a general
speed. If the check recovers while the track is selected, the open panel
updates when the map shows the verified result. This can remove a road
speed. A line without a number can still have conditions or restrictions.

At regional scales, an **Overview line** can combine several ways. Zoom in to find the track you need. Where several lines overlap, use **Track segments here** to choose an individual way for its source link and detailed tags. If the click also reaches a crossing, signal or another object, use **Objects here** to switch between them. The selector works with touch or a keyboard too.

In track views other than Max speed, the line colour represents the selected theme. **Mapped speed** or **Overview speed** gives the speed as context when available. A source label may still give a direction or a nonnumeric value such as `signals`. A missing speed says nothing about the gauge, electrification, ownership or load.

In Max speed, select a track to see the mapped infrastructure limit and its source label. In the Atlas overview, an override applies only to its own direction. A general limit of 70 mph with a backward limit of 50 mph reads **70 mph / 50 mph** in the direction of the OSM way. In the Atlas overview the colour follows the preferred direction when that limit is available, otherwise the highest available limit. The detailed provider can leave a missing preferred limit unknown. Where the shared-road lookup matches, Atlas checks for a rail-specific speed. If the check fails, a visible detailed line can recheck once after 30 seconds while its tile stays cached. The original colour may still represent a road limit. Select the line again to see any update. Imperial track labels retain both sides of a pair and round each converted limit separately. The inspector also shows the source label with units for mixed values. These limits cannot predict train running speeds. Atlas does not apply conditional restrictions.

Nearby facilities are straight-line context, not verified walking connections. Planning areas are mapped context, not legal boundary determinations or permission to build. Worldwide coverage does not guarantee that every feature is mapped.

Historic shading includes mapped sites and heritage designations from local to international level. It does not certify a listing or its extent. A point, an open line or a closed fence without a mapped area does not produce a filled site. Some small footprints appear only at zoom 18 or closer. Check the source dates in Help for the latest snapshot and reported outline gaps.

Community-hosted external services can be unavailable or change schema. The application shows loading failures rather than replacing missing speeds with guessed values. Station search uses the cross-origin-enabled `https://api.openrailwaymap.org/v2/facility` endpoint, which holds station nodes only, together with OpenStreetMap's Nominatim geocoder (`https://nominatim.openstreetmap.org/search`, one request per submitted search) for stations mapped as areas, such as Hong Kong's Sha Tin, and for ordinary place names, listed under the railway results. Stations already drawn on the map whose name matches part of the search (a word beginning with it, as Sha Tin Wai for “Sha tin”; anywhere in the name for Chinese, Japanese or Korean) join the railway results, nearest first; railway vectors continue to use `openrailwaymap.app`. When a matched Atlas station index is available, an off-screen station can also appear before remote results arrive. Results still use the station name and known translations rather than the map’s current viewport. If the index is unavailable or the name fragment produces too many candidates, the application identifies incomplete coverage and keeps any results from the other sources. Try another part of the name in that case. Search requests are submitted only on demand and have cancellation and timeout handling. No personal location is requested automatically.

If either search service fails or returns invalid rows, usable results stay visible and the status identifies the affected service as an incomplete search. Invalid rows are omitted individually; missing, blank or out-of-range coordinates do not become map locations. If a place has a valid point but an invalid optional bounding box, selecting it uses the point. An empty partial result means only that the available sources returned no matches. If both services fail and no drawn station matches, search is unavailable. A successful no-match result is still limited to those services’ coverage and the stations already drawn on the map; it does not establish that a station or place does not exist. Repeating a search reuses successful place responses for the same query and language while cached in this page session (up to 50 query-and-language combinations). Failed place responses and responses containing invalid rows are not cached; they can recover on a later explicit submission, within the existing request-rate limit.

For sources and credits, use the map’s **?** help page or the [data and attribution reference](data-maintenance.md#sources-and-attribution).

Metric/imperial units are directly below Language. They apply to speed, dimensions, axle loads and platform lengths. Select a platform or boarding edge in Infrastructure view to check which object the length describes.

- A platform point has no length. A line follows its mapped path. An area shows the long side of a rectangle fitted around it, marked **≈**.
- A boarding edge has its own length. If Atlas estimates the complete mapped edge from tiles, the label and the panel both show **≈**. The provider may supply an edge length directly.
- For measurements, turn on Value labels and zoom to level 19. A reference can appear earlier or without a usable measurement. Missing or inconsistent source geometry can leave a length unavailable. Check usable boarding lengths with the operator.
- A slow response can temporarily leave a length blank. Atlas retries visible lookups after a pause. If the provider asks Atlas to slow down, the pause lasts ten minutes.

Infrastructure and Train control show mapped railway signals from zoom 13, with references from zoom 16. Infrastructure also shows train or subway station access points from zoom 16. Select a teal marker to see the linked OpenStreetMap node. When available, a separate Atlas snapshot identifies recorded exits, emergency access, restrictions, wheelchair tags and level information. A marker can belong to several stop areas. The inspector lists direct memberships in the extract and their mapped roles, such as entry or exit. Some stop areas are missing from the source. A membership alone cannot establish a walking route. An absent label or missing access information leaves the marker visible. Check local signs for permitted directions and step-free routes. Platform numbers and boarding-edge references appear from zoom 17, with platform and complete edge lengths added from zoom 19. Click these objects for their mapped details and OpenStreetMap link. The **Value labels** setting hides their text; the platform shapes, edges and point markers remain visible. Signal markers show mapped locations, not current aspects.

Signal details describe which trains the signal applies to. An estimated travel direction follows a nearby track and can be wrong, especially at junctions. For electrification signals, **forward** follows the order of the mapped way and **backward** goes against it. **Both directions** applies either way. The panel keeps unusual direction tags as recorded.

The **Carto** background shows OpenStreetMap Standard beneath the railways. Railway colours, station labels and the legend follow your settings. Carto provides its own place labels; the terrain and contour toggle still applies. Carto tiles are for online viewing and are not saved for offline use.

On phones and short landscape screens, the controls start as a floating app icon. Tap it to open the menu; the collapse button or Escape returns it to the icon.

The information button at the bottom right identifies the page's build and links to its source commit. This identifies the code running in your current page, including a saved installed-app version.

When inactive lines are visible, select a proposed, construction or former
track to inspect its original gauge tags. **Gauge snapshot** gives the
source dates. The tile may be newer or older. Track spacing, the loading
profile and the space kept clear for structures are different measurements.
Dates and stage prefixes matter. These tags cannot establish present-day
clearance. A way without gauge keys, a way missing from the snapshot and
an unavailable lookup have separate messages.

The same panel can show **Axle tag** entries from the selected stage
snapshot. Read the original key, date and class together. A road limit
on a shared way or a restriction on a former line cannot establish an
operating train's axle limit. Older snapshots may only have gauge tags.

A mainline overview can combine several tracks. Loading gauge uses the
group's recorded profile. Axle load shows a provider estimate and omits
individual restrictions. Zoom in for a specific track. Separate branch
and metro lines can be inspected even at low zoom. See [Axle load](axle-load.md)
for the national classes, sources and refresh process.

In Owner view, select an Atlas overview line to see the OpenStreetMap
date, the number of ways in the line and the recorded owner. A shared
name can describe many ways. The detail provider may use a different
date and include information from track relations. A grey provider line
can have a colour in its source data but no name to identify the owner.

In **Owner**, select a single track to compare the displayed owner with
a dated **Owner snapshot**. The **Way owner** and **Way operator** rows
show separate OpenStreetMap fields. A track relation describes a group of
ways. Its owner label can explain a difference in the detail tiles, but
membership alone cannot identify the owner of this section. The map and
the snapshot may have different dates or versions.

An owner name can be missing even when there is an operator, an identifier
or a historical claim. Related tags keep their original spelling. A list
of names gives no shares or section boundaries. Generic names and malformed
owner identifiers can have a warning. On a shared road and
railway, the owner could refer to the road. These mapped records cannot
establish legal title, current operating rights or access.

A partial snapshot has gaps. A missing way match, a way with no owner
name and an unavailable snapshot have different messages. Track relation
coverage is limited even in a complete regional snapshot. A missing
relation label does not exclude a parent. If a line combines several
ways, zoom in and select an individual track.

A repeated colour can represent different recorded owner
names. The legend marks shared colours and lists names separately. Select
a track to compare owner and operator fields. An unknown owner can
reflect missing information in the layer, even on an operating railway.

On a shared road and rail way, a weight restriction may be for road vehicles.
Open the line for the original restriction and its treatment. The map can
still show independent rail capacity or a reference class. Older data may
lack road information. No displayed load establishes permission for a train.

The Axle load button follows Service and Owner. Metric keeps mapped tonnes or kilograms; Imperial keeps mapped US short tons or pounds. A converted value is added only when the mapped unit belongs to the other system.

Select an individual track in Axle load to check the origin of a number.
A mapped capacity, a legal limit and a reference class load have different
meanings. An estimate from the tile provider may come from its class table.
Check the lookup status when a record is missing. The map cannot resolve
ambiguous national classes from the provider number alone.

Where available, check Other axle tags for conditions, directions, other
classes and construction loads. The map does not apply those tags as
limits. If class tags disagree it omits the reference estimate. An
explicit capacity or applicable legal limit can still be shown. Older
lists have limited tag coverage.
