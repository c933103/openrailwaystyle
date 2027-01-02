# Service frequency data

[Documentation index](README.md)

Service view offers **Route width → By frequency**, then the periods some applied
source covers, as listed in `profiles` in `frequency-manifest.json`. With only
published headways applied, that is **Peak → Morning / Evening** and **Off-peak**;
**Overnight** and **Hour** (00–23) appear once a source covers them, and a shared
link to an uncovered period falls back to off-peak. Equal width remains the default
in standard and watch layouts; selecting an hour changes widths, offsets and click
selection together. One shared scale applies across regions and periods. Settings
persist in shared links. Unknown is not zero.

## Which routes can appear

The map distinguishes urban and named passenger lines from track
infrastructure and individual departures. [Passenger line selection](data-maintenance.md#passenger-line-selection)
uses OSM declarations, stop and track membership and, for some named
lines, linked public line classes. A name or reference and drawable OSM
track geometry are needed. Selection varies by the query actually used for
each stage. Missing tags, ambiguous numbers, conflicting identities or
missing geometry can leave a service absent even in an acquired area.
For some commuter lines with numbers that could identify a single
train, Atlas checks both directions and the complete stop order before
displaying a route.
Timetable matching cannot supply missing route geometry.

## Station departures and frequency coverage

The station departure board asks Transitous for upcoming trains. Frequency
widths use complete, calendar-aware timetable counts for dated agency-local
windows. A short departure list cannot establish peak or all-day frequency.
The worldwide assembly now matches those compiled counts to existing OSM
service sections and publishes `profiles.json.gz`; the site rebuild applies
that artifact to its cached OSM routes. Timetable geometry supplies matching
evidence only and never becomes a displayed line. A new frequency can split
a service at an existing track vertex. The tile builder keeps those vertices
even without a timetable so that attaching a profile cannot straighten a
bend or change the equal-width path. Tile coordinates still round to the
same grid at each zoom.

Matching requires compatible rail modes, a declared operator/network and
reference or name, plus coverage of the supplied timetable path by the OSM
service. A feed-scoped `gtfs:route_id` can also establish the declared identity.
Grouped OSM relations retain each relation's localized operator aliases and
route IDs within their original feed namespace.

The catalogue and OSM can use different names for one timetable feed.
Revision 6 checks the bounded [feed registry](../scripts/timetable-feed-bindings.json).
An entry is a reviewed statement about one catalogue ID, exact publisher
URL and original URL fingerprint, downloaded archive SHA-256, OSM feed
name and date range. The catalogue ID remains the identity used for
source counts and attribution. A different archive needs a fresh review.
No names are inferred from spelling, punctuation or an operator's name.
Reviewing a feed establishes the scope of its IDs only. Even an exact ID
still needs the right mode and path and a unique corroborated service.
Published records that use the review carry its ID and evidence links
and expire by its UTC end date. Direct catalogue IDs remain independent.

For example, the [OSM feed list at revision 3130821](https://wiki.openstreetmap.org/wiki/Special:PermanentLink/3130821)
records `AU-SA-Adelaide-Metro` for the exact source of
`au-sa_Adelaide-Metro`. The [agency](https://www.adelaidemetro.com.au/developer-info)
credits Adelaide Metro – Department for Infrastructure and Transport,
South Australia. The [government dataset](https://data.sa.gov.au/data/dataset/https-gtfs-adelaidemetro-com-au)
specifies [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
The map derives scheduled frequencies from the timetable and uses OSM
service geometry. A matching feed name alone cannot verify a stop,
direction or individual departure.

Names are normalized for Unicode typography; arbitrary agency IDs are not
operator names. A spelled-out agency acronym is accepted only when the feed
uses that exact acronym as its agency ID. Tram/light-rail modes share a compatible
family. Different candidates remain ambiguous. These are corroborated source
declarations, not independent certification of upstream metadata.
Whitespace-separated native and Latin name runs in a bilingual agency declaration
are also compared as complete names. This preserves the original source and does
not extract individual words, guess translations or remove corporate suffixes.
The same route, mode, complete-path and conflicting-source checks still apply.

Where a feed's agency brand differs from its formal OSM operator name, production
assembly also accepts the reviewed assertions in
[`timetable-operator-bindings.json`](../scripts/timetable-operator-bindings.json).
Each assertion pins the feed ID, exact original GTFS ZIP SHA-256, agency ID,
unchanged agency name and exact agency URL. A retained original URL fingerprint
must agree too. Dated official evidence supplies explicit operator names; these
are not guessed translations, substrings or automatically stripped suffixes.
The assertion only supplies operator context. All existing mode, reference/name,
whole-path, section, ambiguity and duplicate-source checks still run; it does
not certify stop equivalence or resolve rapid/local variants.

Reviews have an exclusive UTC expiry. Applied records retain the binding ID and
JSON-encoded evidence URLs, and expire at the earlier of their timetable limits
or the review boundary. Changed source/declaration pins and future/expired reviews
cannot establish an alias. Direct declared identities remain independent.
The bounded local registry makes no visitor/provider requests. Updating it
requires reviewing the new source pins and incrementing
`TIMETABLE_MATCHER_REVISION` so the existing maintenance job can refresh the aggregate.
The October 15 Toei assertion adds Arakawa to the held Tokyo input: 15 → 16
matched services, with 60 additional sections. Its four subway services already
matched through declared network names. That review did not establish a JR match.
See the [source replay and acceptance receipt](https://github.com/c933103/openrailwaystyle/blob/74a135663a96c07397adaaaa9e1eb6b98e2e77c0/docs/investigations/reviewed-operator-frequency-20261015.md).

Revision 5 covers two December reviews of the publisher declarations.
The [Tokyo bureau](https://www.kotsu.metro.tokyo.jp/about/service/toden.html)
also operates the Arakawa Line. Its earlier review expired and the Tokyo
Rail archive changed, so the new assertion has separate dates and a new
source hash. [MVG](https://www.mvg.de/mvg/impressum) and
[Stadtwerke München](https://www.swm.de/unternehmen/mvg) identify the
operator behind the Munich feed's `Münchner Verkehrsgesellschaft (SWM)`
declaration. The full name remains in the input. Parentheses and suffixes
are significant for every other agency.

Some GTFS files record an HTTP agency address as a text identifier.
All registry URLs and evidence links still require HTTPS. The optional
`http_declaration_sha256` pins only the HTTP spelling of the same host
and path, including the trailing slash. If present, that exact declaration
must match instead of the HTTPS spelling. No redirect, request or link
uses the HTTP identifier. A different scheme, path, original fingerprint,
archive, operator declaration or time outside the review defeats the
assertion. Never add a pin from a similar name alone. Verify the publisher,
operator, routes and section changes on the exact source archive.

### Reviews limited to one or more services

Revision 7 adds optional `services` to an operator review. Each entry needs
an exact source route ID, the same route ref in the feed and OSM, the
digest of a reviewed OSM group and a list of reviewed through relations.
Only an unconsolidated source route with
that explicit agency can use the review. A competing corroborated path
still makes the result ambiguous. A missing or changed group produces
`reviewed_service_group_changed` instead of supplying a frequency.

Before adding a service, check the actual calls, including short workings,
stop order, directions, skipped stops, boarding restrictions and calendar
variants against the station identities and tracks. Keep the original
archive private. `serviceGroupDigest` in
[`timetable-frequency.mjs`](../scripts/timetable-frequency.mjs) uses the
complete selected group from `serviceRoutes`. It hashes the ordered list of
relation IDs, versions, route types, refs, operators and every ordered member
with type, ID and role. It requires explicit stop nodes and complete, current
membership evidence. A different acquisition time on its own is harmless.
The digest binds the review to the inputs. It cannot establish the station
crosswalk on its own or detect a moved stop node if relation membership and
revision stay unchanged. Recheck source evidence before renewal.

Each affected profile retains `stop_group_sha256`. The section binding
includes it, even when another copy of the same feed has a shorter lifetime.
The tile build recalculates the digest across the group. A changed stop or
revision on a different working invalidates even an unchanged shared edge.
Ordinary declarations and other reviews retain their existing bindings.

The December JR East review covers the Keihin–Tōhoku and Negishi service
group (JK). The [operator](https://www.jreast.co.jp/company/about/outline/)
and [published timetable](https://timetables.jreast.co.jp/2612/train/150/150611.html)
distinguish services including a Saturday and holiday rapid calling at
Okachimachi. The ten OSM workings include the full local pair. All 73
directional stop sequences in the reviewed archive follow their station
order, including 10 patterns with an extra call compared with the OSM
rapids. Only the group can receive these section counts. They measure
scheduled trains traversing each section, including local and rapid trains.
They cannot establish how many stop at a particular station or provide a
separate rapid frequency. A rapid-only OSM group receives no such match.
Only ways used by a reviewed through relation can carry the combined
section rate. This excludes the two terminal sidings at Minami-Urawa
used solely by short workings. Their original OSM geometry remains
visible. A branch-specific frequency needs separate evidence.

### Applying a matched timetable

Rates attach separately to each original OSM edge. Every sampled interior point,
including midpoints between supplied interval boundaries, and both ends must
resolve to the same measurement, with compatible
alignment; counts cannot extend beyond a short working's terminus. An OSM edge
crossing a rate boundary is withheld, rather than receiving one branch's rate.
Distinct same-feed route records are not summed or collapsed. Duplicate feeds can supply a measurement once only when their original ZIP
hash, compiler input signature, agency and original route scope agree, along
with every profile, date, timezone and counting definition. Equal rates from
different archives or compilations do not prove duplicate trains: unresolved
overlap and conflicting measurements stay unavailable.
The pipeline retains its calendar, overnight, hourly and headway semantics.
Usable timetable counts take precedence, including zero. Missing periods keep
audited whole-route headways where available; empty or expired timetable
records do not hide them. Mixed profiles retain each source's period definition and credit in
the service details, and expire together at the earliest contributing
source expiry.

The inspector reads attribution from the selected map feature. Where
supplied, the source, check date, credit and licence remain readable if
the connection drops while the section is loaded. A missing licence
identifier does not mean the feed is unrestricted. The inspector links
directly to usable HTTPS terms. A masked address gets a notice instead:
the panel offers one link to the online credits page, even if several
periods have unavailable links. Other periods keep their usable links.

The credits page describes the published edition. It is not installed
with the app shell and may need a connection. After a refresh, use the
selected section's source and dates to identify the evidence behind
the displayed rate; the current website can be newer than that map.
Each section binds to its OSM coordinates, service identity and memberships;
changed bindings are withheld at the site rebuild. Coverage and conflicts are
reported in `frequency-manifest.json`.

Matching remains conservative and partial: unsupported shapes, paths outside
the OSM snapshot, unresolved operator aliases and conflicting source structures
remain gaps under #111. The spatial comparison uses 50 m sampling and a 120 m
maximum lateral tolerance, requires at least 500 m of supplied path, and rejects
very long edges, polar paths and antimeridian jumps. It does not certify exact
physical track identity or a complete station crosswalk. Sections without a current matched frequency profile are subdued; an
independently available departure board does not establish frequency coverage.
A measured zero remains an available profile and is drawn as a thin, subdued
line; unknown is not zero.

Departure boards keep the supplied `tripShortName` distinct from the route
name and the ID used to load the itinerary. A missing long route name cannot
promote an unqualified numeric route label. A numeric trip label that repeats
the short or display label is suppressed, as are apparent long numeric IDs
matching the route ID suffix. A trip ID may contain the train number. Where
trip labels differ, a shared destination and departure time are insufficient
to transfer cancellations or live platform changes. Normalization preserves
leading zeros and suffixes. Expired observations contribute no new labels.

Each departure expands its complete trip using the opaque Transitous `tripId`
retained through within-list and cross-feed reconciliation. Its selected stop
uses that trip observation's own scheduled arrival or departure, including
when another feed supplies the board's preferred presentation. The viewer uses
the documented MOTIS `trip` itinerary: origin, intermediate stops and terminus,
including stay-seated continuations and scheduled skipped stops. It shows
arrival/departure times with local dates, platforms, live changes and
cancellations; repeated stops on loops remain separate. It does not derive a
schedule from the route name or another service. Missing identities and failed
requests are reported explicitly; failures have a Retry action.

Trip requests are made only when expanded. Concurrent requests are shared;
the bounded 64-entry cache expires after one minute and evicts failed requests.
Station board request limits are unchanged. Timetable text is explicitly
selectable, and dragging text does not expand the train. The complete renderer
is included in the versioned PWA shell. The Chromium/WebKit browser check uses
the actual Atlas station click handler and local timetable fixtures; no public
timetable or tile provider is contacted by automation.

API contract: [MOTIS OpenAPI](https://github.com/motis-project/motis/blob/master/openapi.yaml),
served by [Transitous](https://transitous.org/api/).

## Displayed acquisition and availability status

The build timestamp is labeled **Service snapshot built**, not an OSM acquisition
date: rebuilding or republishing unchanged tiles does not refresh their sources.
Each recorded stage completion date is shown separately as **Last completed
stage**. Missing or malformed dates are not inferred from the build time. These
dates belong to the assembled snapshot, not a live provider-status check.

The Service legend's **Service data status** expands the recorded acquisition
stages from the same OSM snapshot assembled into the site's service tiles.
The frequency rebuild copies only compact stage facts and binds them to the
SHA-256 of its exact compressed OSM table input. Partial acquisition, deferred
or failed attempts, completed acquisition with unresolved source eligibility,
completed checks with an empty stage result, and unknown legacy evidence remain
separate. An earlier accepted snapshot can coexist with an unfinished refresh.

These are snapshot-wide stage outcomes. Broad labels such as “Rest of the world”
do not establish viewport/country completeness or explain a particular route.
An empty acquired stage is not evidence that no trains operate. Missing or
unreadable status metadata is explicitly unknown; a failed browser metadata
request is reported. No visitor-side acquisition, status polling or wider
provider requests are introduced.

Service details distinguish an available profile (including a measured zero),
expired evidence, an explicitly recorded unmatched reason, and an unknown reason.
Matcher revision 12 records which OSM service groups had no identity
candidate, unconfirmed candidates, multiple corroborated OSM alternatives
or a verified route match in the compiled inputs. A verified match takes
precedence over other rejected candidates for that group. An empty run
cannot establish any of these outcomes. Failed or uncompiled sources are
outside this comparison. See the source inventory for their separate status.

For a matched service, an individual OSM edge can still have competing
routes in one feed, independently sourced counts without proof of duplication
or inconsistent measured profiles. Each withheld edge records only its OSM
key, reason and earliest expiry. It supplies no rates or coordinates and
contributes no applied source, width or train count. An independent published
headway may remain usable. After expiry, only the historical group match is
shown. The two clocks stay independent, including in an open detail panel.

All explanations require the original complete OSM table digest. A new
competing service can change the match even when this one did not change.
A table change suppresses explanations until the next match. Positive rates
still follow the separate section and stop-group binding checks. An absent
binding alone stays unknown. Legacy absent fields
remain unknown instead of being retroactively labelled unmatched. A missing
period on an otherwise matched profile also remains unknown. Discarded expired
evidence is recorded per period; AM-only evidence never certifies PM expiry.
Recorded expired-only hourly or overnight periods remain visible in route details even when the manifest omits them from usable width selectors. No missing hourly period is invented.
Legacy route-wide expiry labels without per-period evidence remain unknown. This does not
complete the relation-identity/stop-pattern work in #111/#112 or the Ōji end-to-end
regression, and departure-board evidence remains independently scoped.

A separate status-delivery observer runs after successful main-branch service
builds. For a recorded zero-box run, it reads only the existing GitHub
service-data manifest and the published Pages frequency manifest, then requests
a site rebuild if stable displayed stage facts changed. Positive-box runs keep
the producer's existing dispatch path. Retry timestamps, error text and
diagnostic counters alone do not dispatch another build. Metadata reads are
bounded to 8 MiB and 15 seconds each; malformed data fails closed. The observer
does not change the acquisition trigger or query any provider, and its workflow
and comparison fixtures are offline-tested.

## Worldwide discovery and updates

The source registry starts with three independent discovery inputs.

- Transitous's [licence inventory](https://github.com/public-transport/transitous/blob/main/website/data/license.json), which is **not** the full Transitous source catalogue.
- All Transitous [`feeds/*.json` regional source definitions](https://github.com/public-transport/transitous/tree/main/feeds), pinned to one Git commit. These recover entries missing from the licence inventory, including `jp_japan-rail`.
- The [Mobility Database feed CSV](https://files.mobilitydatabase.org/feeds_v2.csv), pinned as the input to each catalogue generation. Transitous `mdb-id` references reconcile with Mobility Database IDs; an exactly matching original feed URL also reconciles entries. The pipeline does **not** merge feeds just because their operators, names, or geographic areas look similar.

The [Japanese GTFS registry](https://api.gtfs-data.jp/v2/feeds) supplies
additional publisher evidence. The catalogue job makes one HTTPS request
with a 45-second timeout and a 4 MiB limit. It matches a selected
`api.gtfs-data.jp/v2/organizations/{organization_id}/feeds/{feed_id}/files/feed.zip`
by both case-sensitive path components. The optional revision query stays
on the download address. It does not change the feed-level licence lookup.
The licence URL and known SPDX identifier accompany existing evidence.
Versionless CC-BY with a terms URL remains a link without an inferred version.
Conflicting identifiers remain visible, and a duplicate registry key with
inconsistent evidence stays ambiguous. Only projected rights metadata and
the original input digest enter artifacts. The API supplies no new download
addresses. New feeds still require a schedule declaration.

For these matching addresses, `gtfs_jp_terms` distinguishes `matched`,
`unmatched`, `terms_missing`, `ambiguous` and `unverified`. A missing or
unusable response sets `gtfs_jp_unavailable` to 1 and leaves a null digest.
The catalogue retains prior evidence and the ordinary source eligibility
rules in all five cases. Older reports without this enrichment can be replayed.

The [normalizer](../scripts/frequency_catalogue.py) emits the complete catalogue,
lineage entries and a reconciliation report. The report binds the exact combined
catalogue bytes to the pinned Transitous commit and source URLs, the licence JSON
SHA-256, a digest of the exact parsed feed-definition snapshot, and the Mobility
Database CSV SHA-256. The feed snapshot digest hashes a compact, key-sorted JSON
map of filenames to their content SHA-256s (UTF-8, default ASCII escaping). Both production compiler steps
require that matching report. Each shard and the assembled manifest retain this
composite `catalogue_provenance`; a combined catalogue has no single
`catalogue_url`. Assembly rejects missing/mismatched provenance across shards.
A local input without a report is explicitly `local-unverified`, while the
standalone default records only the actual Transitous licence URL it downloads.
Legacy shards remain readable with `legacy-unverified` provenance, without
inferring source identities they did not record. Each source retains links to its
originating registry and original feed URL, names, available publisher credits,
licence identifiers, terms URLs and structured usage restrictions. A missing
catalogue licence field, an unidentified/URL-only licence, or even a generic
"NoDerivatives" label **does not bar normal end-user consumption of timetable
information and factual frequency calculations**. SPDX/terms metadata is
retained for provenance and credits, **never used as a licence whitelist or
proxy for permission to run a timetable analysis**. Only a separately verified,
source-bound term explicitly forbidding this application's actual use can
restrict an individual source, and must link to the operative terms. Source
rules must bind to the exact publisher URL, not an inferred company, country
or SPDX family. Conflicting upstream claims remain inspectable.
When the catalogue supplies an HTTP(S) terms URL without a licence name,
the credits page labels the link “Source details” without implying a licence.
This policy does not purport to grant permission to redistribute GTFS archives:
Atlas publishes attributed aggregate results, not those archives.

The [worldwide workflow](../.github/workflows/service-frequency.yml) builds
one reproducible catalogue, runs offline regressions and validates inventory
eligibility. Scheduled refreshes run every Monday at **02:41 UTC**; an explicitly
requested `workflow_dispatch` can refresh earlier, retaining its optional
`service_date` input. These production events compile every entry in eight
deterministic shards. Source fixes enter production data at the next scheduled
or explicitly requested refresh, rather than triggering a full scan on merge.
Pull requests and relevant main-branch pushes validate immutable PR-head or
push-commit SHAs using the existing
compiler, geometry, streaming-reader, inventory/assembly, profile and catalogue
fixtures. The test process runs as the ordinary runner user in a temporary
network namespace with only loopback enabled for local HTTP fixtures. It does
not acquire a live catalogue, download public feeds, restore production caches
or publish snapshots. Locked dependency installation precedes this process
and disables package lifecycle scripts. Separate PR-number and push-ref
concurrency supersedes stale fixture checks without replacing or cancelling a
queued/running production refresh. Existing path filters remain precise:
docs/test-only changes can trigger PR fixtures but not the frequency push
workflow; ordinary site/unit CI is unchanged. Scheduled and explicitly requested
refreshes retain the eight-shard pipeline, budgets and inventory gates.

With regional Service selected, the existing OSM scheduler runs the main-only
maintenance job directly and skips the Overpass Service workflow. Explicit
Service or all-dataset refreshes still include the fallback workflow and its
maintenance job. A repository override to Overpass restores normal scheduling.
Both maintenance paths resolve the configured Service source and any repository
override just as the worldwide matching job does. They read the selected, pinned
table including all parts, with no Overpass requests. A read-only step computes
the matcher digest over decoded rows. Recompression alone cannot change it.
A missing, empty or unreadable selection fails the check.

On main, maintenance requests a production refresh when the aggregate is
missing, its matcher revision is old or its OSM digest differs from that table.
The jobs share one queue and skip dispatch if a production run is active.
For a changed table, allow six hours from the start of the last successful
dispatch or a day after the start of an unsuccessful one before trying again.
A later maintenance pass rechecks the then-current selection. Scheduled and
manual refreshes remain independent. Invalid metadata or a future matcher
revision fails before dispatch.

During a mismatch, each section still requires its original binding.
Table-wide match explanations are withheld. The coverage manifest reports
both normalized digests and their agreement in the top-level `matcherAlignment`
field. It is null without a bound timetable snapshot. `osmSnapshotSha256`
identifies the compressed table. These input identities are separate from the
`matching` results, which include the number of changed bindings. The credits
explain any mismatch, including when no individual section changed. Staging
binds the revision to the compressed profile aggregate. Older aggregates remain
readable during the refresh.
Processing keeps raw GTFS ZIPs in runner caches. Assembled snapshots publish OSM-bound section-count aggregates, manifest and
inventory rather than per-feed derived archives. Further source/station
reconciliation and coverage remain tracked in #111. Site maps draw only OSM
routes, and never draw raw GTFS shape copies.

The credits page and the Service manifest share a coverage explanation.
Catalogue entries count source records, not routes. Compilation does not
establish a match on the map. Even a section that still matches can lack
a usable rate when its profile is missing or expired. A recorded zero
is usable. The report describes the build, not a live train.

The reason counts below the catalogue totals are subsets, not extra
entries. They distinguish an older country or domain filter from
source-specific prohibitions and from access reviews pending a retry.
When no consistent breakdown is available, the report retains the
status totals without guessing why a source was excluded.

All entries have inspectable status and a reason code. `excluded` applies
only to an independently verified ban on this particular application use.
Website visitor terms do not filter timetable geography. Neither the service
country nor a source or publisher domain suffix determines eligibility.
The same rule applies to originals, processed copies, fallback candidates,
redirects and retained destinations. A source-specific prohibition still
applies to equivalent URL spellings and aliases. Access holds, evidence of
identity, network safety checks and retry deadlines remain independent.
Earlier inventories retain their historical `provider_policy` outcomes;
they are not reclassified as successful imports. An exclusion must
**never** mean that a licence identifier is missing or forbids publishing
derived *datasets*. `no_rail` requires a successfully inspected GTFS routes
table. `retry_pending` means the original source is currently inaccessible or
the parser/compiler needs repair (404, access denial, timed-out request,
invalid URLs, row/byte budget, memory or calendar-horizon failure, etc.).
For a date outside coverage (`calendar_horizon`), the retry reason names
the requested day and the applicable limits. The latest rail service date
and the maximum overnight extension in days are independent upper bounds.
When they cannot settle the question, the compiler checks each trip's own
calendar and reports the previous or next boundary where available.
`calendar_unavailable` means the calendar is missing, a referenced service
is absent or no retained rail service has a usable horizon. This cannot
establish an expiry date. Both diagnostics identify the examined ZIP by
SHA-256 so that a changed download can be distinguished from a changed day.
Neither case establishes a zero frequency.

This is a queue of unresolved work, **not a decision to discard that
operator**. HTTP 408/429/5xx and transient network failures receive bounded
retries; after failure of a Transitous processed URL, the compiler tries
published original source links from reconciled catalogue lineage. Successful
fallback records the original download URL and prior endpoint errors.
Every acquisition candidate and redirect must satisfy the project's provider
and exact-source reviewed-use rules. Downloads require public HTTP(S)
destinations, retain verified HTTPS host identity, and preserve normal range
and conditional-cache semantics. Local HTTP fixtures use an in-process test
injection; catalogue metadata and production CLI settings cannot enable it.
Retried sources retain their unsuccessful attempts and a recommended next
action; subsequent scheduled runs try them again. If every remote source is
unavailable but a locally cached ZIP was **successfully retrieved/checked
within the past 30 days** from a still-listed source, the compiler may
recalculate profiles offline for the requested service date. It verifies the
ZIP and service calendar, records `offline_cached` and the failed endpoints,
and **does not move the last successful source-check time forward**. Expired,
corrupt, mismatched-source or out-of-calendar caches are not treated as
current service. No fabricated rail frequencies are shown during outages.
Countries scanned, countries with **compiled** sources, and countries with
**mapped** compiled feeds are separate metrics; even mapped compiled
timetables are **not yet necessarily applied to OSM Service routes**.

The source inventory remains incomplete where source registries omit
providers, URLs require inaccessible credentials, original publishers do not
identify their actual terms, or public feeds have stale dates, 404s, invalid
GTFS, or valid large input beyond current parsing/memory limits.
Some older GTFS Japan addresses no longer appear in the public registry.
Eligibility, successful compilation and geographical coverage require
separate evidence. Current tests cover positive and negative rights cases, URL-only terms,
missing metadata, overlapping source identities, new Japanese source
discovery, provenance, and distinct pipeline failure classifications.

The [October 8, 2026 pre-fix run](https://github.com/c933103/openrailwaystyle/actions/runs/37732419672)
reported 2,039 catalogue entries: 1,220 excluded, 635 `no_rail`,
106 compiled and 78 failed, with 66 catalogue countries and 86 feeds with
mapped segments. These remain **baseline** observations, not an after-change
coverage claim. All 1,220 old exclusions were caused by the *same incorrect
licence-whitelist review reason*, but not all are proven usable rail feeds.
A rerun must reconcile every old and newly discovered source and publish
updated outcomes before #110 can close.

The public site currently uses only headways already matched to OSM routes;
absence of linked timetable data is **unknown**, not zero. The published
snapshot does not itself add timetable lines or map tiles. Details of the
service identity and time windows follow below.

The [reconciled catalogue check on 8 October 2026](https://github.com/c933103/openrailwaystyle/actions/runs/37789156615)
found 5,487 distinct sources before the latest policy and source-recovery
corrections. The initial version still excluded one source solely for a generic
licence-derived restriction; the current implementation has removed that
exclusion. The October 9 follow-up catalogue run reported 5,486 entries,
5,481 pending, five separate project-policy exclusions and zero licence-based
exclusions. These dated discovery results are not proof of compiled or mapped
rail services, and this integration does not acquire a fresh catalogue.

## Resource limits and coverage expansion

Relevant main-branch merges run offline frequency validation alongside normal
site validation, without starting production acquisition. Scheduled or explicitly
requested refreshes acquire sources; successful aggregate publication starts
another site build. PR checks never acquire or publish. The October 9 pinned discovery result had
5,481 pending candidates, compared with 819 non-excluded entries in the older
2,039-entry run. Those cohorts differ and are not a reconciled rail-coverage
count. Processing demand can grow materially; fixture-only PR validation and
retained assembly optimizations do not establish a production load reduction.
The completed [October 9 refresh](https://github.com/c933103/openrailwaystyle/actions/runs/37929168720)
used 652.7 compile runner-minutes across eight shards. Separating refresh events
avoids incidental full scans after source merges; it does not make a scheduled
scan cheaper. Explicit provider `Retry-After` deadlines are retained in the
existing best-effort shard cache as described below. General failure backoff,
origin-wide scheduling and measured production resource reductions remain
separate work. The October 9 run predates these receipt counters.

Catalogue acquisition has a 30-minute job ceiling. The Transitous clone and
sparse materialization each have a 600-second timeout with a 30-second kill
grace. Mobility CSV retrieval has a 300-second per-transfer timeout, three
retries and a 900-second retry window. Failure stops dependent compilation,
assembly and publication; it leaves the last valid published release intact.

The catalogue checks each Transitous regional file before merging entries.
A rejected document is identified by pinned revision, ordinary filename and
SHA-256. JSON errors include the line and column. Unusual names and source
text stay out of the diagnostic. Invalid encoding or syntax, duplicate
fields, non-finite numbers and a missing or malformed list of objects are
document failures. Resource limits and filesystem failures stop the build.

The main catalogue job enables `--recover-published-regions`. The local
reader still raises on rejected files by default. A valid checkout needs
no release lookup. For a malformed region the main job takes these steps.

1. Read the published `service-frequency-data` manifest by release asset ID
   and check its size and SHA-256 against GitHub. Require a reconciled
   catalogue and verified licence-index binding in that publication.
2. Check out the previous pinned Transitous revision from the fixed
   repository. Reproduce the digest of the full set of filenames and content
   hashes, including previously retained files. A repeated retention must
   still match the original commit date and exact file bytes.
3. Use only the last verified definition for each rejected file. Keep
   healthy files on the current revision and apply all current discovery,
   licence membership, terms, reference and access checks. The older source
   list supplies discovery metadata. It cannot release a hold. A valid
   replacement, including an explicitly empty list, supersedes the older
   definition automatically.
4. Preserve each selected file's actual URL, blob and digest. The report,
   shards and public inventory and manifest carry `regional_recovery` in
   addition to the current licence and registry revision. It records the
   earlier release, rejected and selected hashes, commit time and age in
   seconds at recovery. Credits identify the retained regions and source
   revision dates. These dates describe source definitions separately from
   the timetable service date.

Each history lookup has a 90-second timeout. Each Git command has a
120-second timeout within the catalogue job's existing ceiling. Missing,
unreadable or inconsistent evidence stops publication and leaves the prior
release intact. No regional file is omitted or edited.

There is one reviewed, byte-specific interpretation of a regional source
list. [Transitous change 09e3a426](https://github.com/public-transport/transitous/commit/09e3a426098c6a39a5c635a8ccd972400b161601)
inserted two complete California declarations with a period after the
second one. Ordinary JSON decoding always runs first. Only the exact
`feeds/us-ca.json` digest in `REVIEWED_INSERT` may take a second path.
Removing the single 534-byte addition at offset 6,722 must reproduce the
[parent file](https://github.com/public-transport/transitous/blob/4a3ab8155176535bd3e5b7585965b7cf7fd7dbb9/feeds/us-ca.json)
byte for byte by SHA-256. The reader separately decodes that parent and
the two complete JSON objects inside the addition. Both objects must fit
before source index 32 (zero based). It checks the SHA-256 of all 61 ordered
definitions serialized as compact JSON with sorted object keys and ASCII
escaping. The report note and job log record all three digests on use.
The original file hash, Git blob, checkout revision and source positions
remain the basis of provenance. Size, discovery, access and rights checks
still apply to every declaration. Any difference fails this path. A valid
upstream revision takes the ordinary path with no special handling.

Changes to the catalogue reader also select the existing Service maintenance
check on main. Its existing matcher version and active-run checks determine
whether to request a worldwide refresh. The push validation alone never
publishes schedules.

Production retains eight deterministic compile shards with 180-minute job
ceilings. Per-feed limits remain 600 MB downloaded, 3 GB process address space,
600 seconds for geometry compilation plus a 600-second stop-pair fallback, and
a 1,500-second outer subprocess deadline. Each source has at most eight
candidate URLs; each HTTP operation has at most three attempts with 45-second
connection/read timeouts. Retry-After waits above eight seconds defer that retrieval rather than
sleeping in the worker. Assembly retains its 90-minute job ceiling, 5.5 GB Node
heap and complete-inventory checks. The public release contains the OSM-bound section aggregate,
manifest, inventory and empty standalone tile index, not per-feed archives.

### Retained explicit Retry-After deadlines

On the existing retryable HTTP statuses (408, 425, 429, 500, 502, 503 and 504),
a positive numeric or HTTP-date `Retry-After` with a representable finite
epoch deadline becomes a per-endpoint receipt. HTTP dates must be a valid IMF,
RFC850 or asctime calendar date with a consistent weekday. RFC850 two-digit years
use the rolling 50-year rule; asctime is UTC. Malformed dates use the ordinary
backoff and do not create a receipt.
The final attempt records the hint too. An unchanged source is not contacted
before its retained deadline, including conditional GET, range reads, full ZIP
downloads and already known redirect targets. Hints up to eight seconds keep
the existing bounded in-run wait; longer hints defer acquisition without
capping the provider deadline. Missing, invalid, zero or past hints retain the
existing bounded retries; a 404 or unrelated failure is not labelled a throttle.

Receipts live at `frequency-cache/retry-after/<url_sha256>.json` inside the
existing Actions shard cache. Schema 1 contains only `schema`, `url_sha256`,
`status`, `observed_at` and `not_before` (UTC epoch seconds), with an optional
`rollback_anchor`. Identity is SHA-256 of the exact UTF-8 source URL, including
its operational query values; neither those values nor a raw URL/header are
stored in the receipt. Different query-valued sources remain separate.
Compiler, service-date or output cache-signature changes do not erase a known
endpoint deadline. A changed source URL has a distinct receipt. Requested
redirect aliases and the final endpoint are both remembered once observed.

A receipt is read with a 4 KiB limit and strict schema, status, identity and
finite-time validation. Invalid or unknown-schema receipts count as cache
misses and are discarded without echoing their contents. If the wall clock
moves behind the recorded observation (including an accidentally future
observation), the original full delay is anchored once to the new clock and
retained across processes. If the clock reaches the original observation,
its original absolute deadline applies again. This is conservative: one small
rollback can extend waiting to less than two original intervals while the
clock subsequently advances; repeated clock changes cannot guarantee elapsed
real time. Long valid provider hints are not shortened. Invalid current clocks
fail acquisition rather than bypassing a known deadline.

A valid matching previously retrieved ZIP can still be recompiled locally
while its source is held, preserving its original `checked` and `retrieved`
timestamps. Permitted alternatives are still considered. If no usable cache
or alternative exists, a held source stays `retry_pending`; a set of only
retained holds has `source_retry_after` / `retrieval` classification. A first
HTTP failure and mixed failures retain their concrete source-error category.
Access-review holds and explicit source policy checks precede receipt use.

Per-feed inventory `acquisition_metrics` reports observed HTTP request attempts,
retained deferrals, receipt record/clear/expiry/corruption/clock events,
conditional 304s, offline archive uses and compiled-cache hits. Missing counters
mean zero for completed instrumented attempts. A killed process or absent
response may lack counters. They are diagnostics, not a production savings
claim. Receipts are best-effort per endpoint within each restored shard cache,
not a durable global origin scheduler: cache eviction, an unsuccessful cache
save, a new shard or unsupported receipt version can lose a known deadline.
A numeric hint beyond the bounded parser or finite epoch representation defers
the current acquisition and increments `unpersistable_hints`; it is
not silently capped, but a later run cannot remember that unsupported hint.
There is no new credential store, access grant or generic failure cooldown.

Source-failure logs, compiled provenance/agency/route metadata, shard inventories
and final aggregate metadata redact URL userinfo, query **values** and fragments.
Endpoint paths and parameter names stay visible for diagnosis. A sibling
`<field>_sha256` is the SHA-256 of the exact original UTF-8 URL: it preserves
same-path/different-query identity and cache validation across runs. It is an
identity fingerprint, not encryption or an authorization credential. Legacy
cache URLs migrate after matching the complete current source URL; redacted
display URLs never become retrieval inputs or cache-identity comparisons.

The pinned operational `catalogue/catalogue.json` is passed between acquisition
and compile jobs as a GitHub Actions staging artifact with ordinary public
source URLs. Ordinary public query parameters can be required for retrieval;
they are not all secrets and cannot simply be removed. Staging artifacts and
the retained raw cache are separate from the aggregate-only release. This
redaction does not claim to sanitize historical artifacts or arbitrary secrets
embedded in paths/free text. Confirmed private access material requires stopping
the affected publication/acquisition path and separate private review.

The public credits page displays a label with “link unavailable” instead of
linking to a URL whose query contains a redacted value. It does not strip
the query or infer a replacement. For terms, the page can show a separate
“Additional terms” link when the same source explicitly lists a complete
HTTPS URL in both the terms list and its evidence, with the exact original
URL fingerprint and no user info, query or fragment. This is a separate
reference, not a claim that it replaces every condition of the original.
The fingerprint checks that publication preserved that reference, not
whether the document is reachable. Acquisition and eligibility are unchanged.

Before writing a new staging catalogue, explicitly recognized signed-storage
grants and URL credentials are redacted with full-URL fingerprints. An affected
schedule source remains `retry_pending` / `source_access_review`, with no
acquisition candidate until its access or a separately declared public
alternative is reviewed. An unsigned endpoint is never invented by stripping a
signature. Recognized access material in ancillary metadata is redacted without
disabling an unrelated ordinary timetable source. This is a narrow access-data
boundary, not a general ban on query-valued URLs or unknown licence metadata.

These are per-feed and per-job limits, **not** a global run byte/request budget
or cross-shard origin scheduler. Measuring the expanded workload and designing
those aggregate controls remain separate follow-up work. Existing 2 GB expanded
archive, 512 MB table, three-million table-row and ten-thousand retained-stop-row
limits also remain unresolved scalability constraints for valid large feeds.

## Geometry and service identity

The worldwide route table is read and written in batches of complete NDJSON
rows so it can grow beyond the JavaScript string limit. Snapshot files keep
their sorted order, final newline and gzip settings. The matcher separately
hashes the in-memory routes followed by the ways in insertion order, including
the brackets and commas of the original JSON array.

Grouping joins shared tracks before sampling distances between disconnected
relations of the same service. If no member of a bundle has a timetable record
or matching headway, the tile builder reuses default widths and offsets for
that bundle size. Reuse is scoped to a build, with distinct feature groups for
each zoom range, route, position and set of contributors.

Nearby lines can use the same badge and colour. After the geographic joins,
separate them only when every member has a current, complete PTv2 declaration
and an independently declared reverse direction with the same line item,
label, scope and timetable identity. A reverse can corroborate a line across
different colour values without merging those display groups. Each line
must have a distinct stable label, line item and disjoint terminals, stop
and platform objects and way memberships. If timetable IDs are supplied,
require distinct single route IDs in one feed. Even an unreturned way can
veto separation. It cannot become drawable from this evidence. Pending or
conflicting declarations cannot prove a line. Older tables without the exact
supplemental revision keep geographic grouping. This rule can still group
unrelated one-way lines or lines with sparse tags or shared stations.

For example, the [MTA subway map](https://www.mta.info/document/9531)
shows separate 42nd Street and Franklin Avenue shuttles. Both use S. See
[Manhattan](https://www.openstreetmap.org/relation/9699093/history/23)
and [Brooklyn](https://www.openstreetmap.org/relation/366809/history/51).
Matcher revision 8 refreshes the grouping used for timetable assignment.
Geometry and membership remain OSM-only.

OSM service grouping retains the lowest relation ID as its canonical display
identity and a sorted, deduplicated `relations` list in the grouped model.
Service vector tiles serialize `group_relation_ids` and `segment_relation_ids`
as JSON arrays of numeric OSM relation IDs inside scalar MVT string attributes.
The first lists the complete display group; the second lists only the eligible
relation memberships contributing to the feature's OSM way/segment. Adjacent
segments with different contributor sets are not joined into one tile feature.
The canonical relation need not contribute to the segment being inspected.

Several workings can share a service group. Where their local labels differ,
the tile uses a common reference if every member supplies it, otherwise it
lists the distinct labels. A translation must agree wherever supplied. For
different local labels it must also be present on every member. Distinct
operators, networks and references are listed in relation ID order.

When labels, translations or those fields disagree, the optional MVT string
`service_member_labels` contains one JSON row per group member,
`[relation ID, local label, translations, operator, reference, network]`.
These are processed service labels, which can omit a direction or destination.
Details show the names on this segment and any other names in the group.
They retain the local label and the requested translation beside each source.
An invalid, repeated or missing row disables this breakdown, leaving valid
source links intact. Matching and group membership use the original records.

If more than one service segment is hit, **Service segments here** keeps
the first picked line selected and lists the other hit records. Select a
record to see its own timetable evidence and source links. Two segments
with the same service name or group can have different contributors or
different frequency evidence. Only identical service attributes collapse
across tile copies. The list describes what was picked on the map, so its
length cannot give a count of routes using a physical track.

When switching renderers, Atlas tries to find the same service group and
the same contributing relations at the saved point. It reads names and
timetables again from the newly drawn map. If these IDs are unavailable,
have changed or refer to conflicting observations, select the line again.

Service details link both sets separately and label the display identity.
Legacy or malformed provenance falls back to the representative link with an
explicit unknown-constituents explanation. These identities provide provenance,
not proof of identical stops, matched timetables, rates or per-relation source
health. Frequency selection and matching are unchanged. Existing snapshots gain
these fields when their service tiles are rebuilt; no fresh provider extraction
is needed to reconstruct them from the retained relation/way table.

The compiled geometry below is kept for matching timetable routes to
OpenStreetMap routes; it is never drawn as a Service route.

The catalogue job picks one branch/metro graph for the entire scan. It
uses the Pages source settings in `scripts/data-sources.json`, including
the repository's `DATA_SOURCES` overrides. Each of the eight shards
verifies the same compressed SHA-256 before compilation. A missing or
changed artifact stops the shard. The digest remains in the feed input
signature and the source's `rail_graph_sha256`.

At assembly the same policy selects the Service table. Each selection
reads an extract's completion marker and table at a single Git commit.
An absent or unusable extract selects its Overpass fallback. When the
baseline itself is absent, the run reports that input as unavailable.
Without the graph only supplied shapes can match. Without the Service
table no timetable can attach to a service. A baseline lookup error,
invalid table or incomplete split table stops processing. Each job
records its branch, commit and digest. If the map advances between jobs,
the existing OSM section checks still determine which counts apply.

Supplied GTFS shapes are clipped to served stops and split at station projections
and source vertices. Collinear vertices within 15 cm are reconciled; differently
densified express/reverse paths can therefore share atomic intervals. Adjacent
tracks are not identified merely by proximity. Timetable paths do not identify
individual physical tracks. Station coordinates are never connected with invented
straight lines, and GTFS records never acquire fabricated OSM relation IDs.

For missing/unusable shapes, the same compiler can match ordered stop patterns
against the **already published** OSM branch/metro geometry. No new Overpass
requests are made. Rail, metro, tram, monorail and funicular infrastructure are
kept separate. Station snap errors, disconnected graphs, excessive detours and
near-equivalent alternative paths are withheld. A stop beside a track bend
can also project onto the end of the next segment. That endpoint is not a
second track if it lies on the same unbranched chain and every segment
from the nearest projection leads away from the stop. The check stops at
a junction or a segment that approaches the stop again. Nearby parallel
tracks remain distinct, even if they belong to one feature.
The existing snapshot is not a
complete mainline graph; matching therefore cannot fill every shapeless feed.
Matched OSM geometry retains its ODbL licence/attribution.
Supplied-shape and verified graph-fallback paths share the same geometric interval
partition before counting. A short working therefore adds to its shared section
without replacing a full working's count or leaking onto the remainder. This
uses the same 15 cm collinearity rule: nearby endpoints are reconciled first,
then interior stops are projected onto those intervals before shared keys are
formed. Each complete coordinate cluster stays within 15 cm. A middle point
near two mutually incompatible tracks cannot choose either one by source order:
those coordinates remain separate, and cuts are projected onto their own path,
never connected laterally at equal progress. If a served active pattern has this
ambiguous geometry, the existing route-scoped incomplete-geometry gate makes its
mapped frequency unknown. Reconciliation is scoped to the route and to workings
which can contribute to the selected windows, using the same calendar/headway
calculation as counting (including prior-day extended-hour trips). Other routes,
calendar-removed or out-of-window workings cannot move a current path or create
its ambiguity. They may supply projected interval boundaries and reuse a unique
already-established contributor interval for a zero/inactive measurement, without
moving the contributor. Final coordinates are checked against the original
served interval and its original supporting edge so clipping and successive
reconciliation steps cannot compound beyond 15 cm.
Explicit source edge ownership preserves a polyline's own dense bends; unused shape tails are
excluded. Each traversal keeps its direction and preceding served-stop time.
This does not invent intermediate stop times or deduplicate distinct trips with
equal counts.
Shape distances and snap searches use local latitude, so unrelated equatorial
and northern shapes cannot alter each other's 200 m acceptance threshold.

The compiler trims surrounding whitespace from supplied feed bounds, rail
service dates and calendar exceptions before comparing the dates or looking
up a service day. Each date must still be a real eight-digit YYYYMMDD date.
Service IDs retain their original spacing. An empty optional feed date
leaves that bound unspecified. Revision 9 requests a fresh compilation
so a rejected source or a skipped exception can be reconsidered.

Worldwide compilation uses the same IANA 2026d data as the reviewed
[time zone catalogue](timetable-matching-contract.md). Some minimal Linux
installations omit links such as `Canada/Eastern`, `US/Central` or
`Europe/Kiev`. The compiler reads the pinned database for each local
service day, keeps the agency's original identifier and rejects unknown
zones. Its cache key includes the database pin. Revision 10 requests a
fresh compilation. To reproduce the time zone environment locally, install
`scripts/timetable-tzdata.txt` with pip's `--require-hashes -r` in a virtual
environment and set `PYTHONTZPATH` to the empty string.

Calendar exceptions are streamed under the expanded table and archive byte
limits. The compiler retains the first and last added dates for each rail
service, even outside the processing window. For the selected day and up to
366 previous days it retains two bits per service and day, recording whether
an override was present and which action applied last. This keeps memory
proportional to the retained services. A removal alone cannot extend validity.
The ordinary row limit still bounds the trip table and thus the set of
service IDs. Non-rail exceptions cannot extend a rail timetable's validity.
The isolated worker memory limit and timeout still apply to the full scan.

The stop-time scan discards non-rail rows before allocation. It stores only
stop ID, sequence, departure time, shape distance, pickup and drop-off type.
All rows count towards the expanded input byte limit. The retained rail
index has a 1 GB budget within the 3 GB isolated worker, measured from the
records, shared strings, per-trip lists and dictionaries. A bounded pool
reuses repeated text. The 10,000-stop limit per trip still applies. A limit
failure rejects the feed for retry without silently truncating a trip.

Revision 11 streams the complete `shapes.txt` under the same expanded byte,
worker memory and time limits. The three million row budget for this index
counts points whose shape ID is used by a retained rail trip. A shape used
by several rail trips or by both a rail trip and a bus trip is read once.
Points from an unrelated shape cannot exhaust that row budget. Every
selected row counts before duplicate and coordinate checks. The index
stores sequence, longitude, latitude and distance along the shape, then
releases the source rows as it builds each path. Exceeding the retained
point budget rejects the feed for retry. No partial path is published.

The geometry matcher indexes the served edges of each route separately.
It uses a conservative latitude and longitude envelope to reject distant
points before checking the 15 cm tolerance. Short edges query just the
cells intersecting that envelope. Long diagonals and date-line searches
can still follow the edge through the grid. The longitude allowance
increases towards the poles and uses the same world copy as the edge.
Patterns that do not contribute to the selected window may supply extra
interval boundaries. They cannot move a current working or create a
competing-track ambiguity for it. After that decision the compiler keeps
the split intervals for replay in either direction. It can release the
temporary spatial indexes before processing the next group.

If geometry compilation exceeds its time budget, a separately bounded
timetable-only pass retains the source frequencies with an explicit geometry
timeout audit. The worker leaves the timeout handler so its traceback can
release the first pass’s trips, shapes and graph. It collects reference
cycles within the second pass’s time budget. Both passes share the existing
3 GB address-space limit. A second timeout or other failure stays in the
retry inventory and produces no new feed.
Unmatched routes retain their computed parent-station-pair frequency data and
stops in the internal matching cache, with no map geometry. If any active trip in a
route remains unmapped, the route's mapped frequency is unknown, avoiding an
undercount from its successfully matched subset.

The worldwide compiler counts these pairs from the same validated rail calls
and calendars, independently of shape withholding. Invalid active sequences
still withhold their timetable counts. Small and standalone audits keep
`unmapped_segments`. Above 32,768 rows, worldwide workers store the internal
`stop-pairs-v1` representation. Each ordered group records route, agency,
expiry and pair indexes. Each pair records both stops, required directions
and a full profile index. `unmapped_rows` recovers the original ordered
records and `unmapped_count` counts occurrences including shared pairs.
This also applies to the timetable-only timeout pass. These internal audits
provide neither map paths nor evidence of a matching OSM section.

Reusing a compiled feed requires the same catalogue ID, ZIP hash, service
date and compiler input signature. Cache reuse and artifact staging share
the strict JSON reader. Each top-level array is read one record at a time.
The cache writer updates source checks and sanitizes URL columns in a
temporary gzip. It validates the end of the stream and the pair and profile
indexes before replacing the cache. A stale identity instead requires a
fresh compile. An interrupted or invalid rewrite leaves the prior file in place.

Calendar/direction route IDs are consolidated only with the same agency,
reference/name, mode and colour **and connected served stations**. Disconnected
networks with the same name stay separate. Original IDs remain in metadata.
Timetable-to-OSM section matching uses the identity and path corroboration
described above; proximity alone never establishes a match. Remaining station
identity, source and variant reconciliation gaps are tracked in #111.
Explicit `R-Bus` replacement platforms are excluded; other misclassified replacement
services depend on upstream route typing and appear in source audit limitations.

## Counts, windows and expiry

The default reference is the next Monday, or an explicitly supplied date. AM is
07:00–09:00, PM 16:00–18:00, off-peak 12:00–14:00 and overnight 00:00–05:00 in **each agency timezone**. Each of the 24 hours also has its own half-open one-hour window, including 23:00–24:00. Prior service days supply post-midnight trips, so overnight-running systems can retain their scheduled service. These 28 profiles force a new compilation cache signature.
These are configured comparison windows, not asserted operator peak definitions.
Calendar exceptions can make the reference date a holiday. They are scheduled,
dated profiles, not live departures or a guarantee of service.

Each traversal contributes at the departure from the preceding served stop;
pass times between stops are not inferred. Repeated traversals are retained.
Calendar exceptions, all relevant prior service days (including GTFS times beyond
48 hours), half-open windows, timezone/DST boundaries and GTFS frequencies are
applied. Exact templates expand once; non-exact headways are labelled estimates.
Missing times stay unknown. Broken references, overlapping frequency intervals,
invalid dates and ambiguous/nonexistent DST boundaries fail explicitly.
One feed compilation resolves each agency's profile boundaries once for the
selected date. Geometry selection and counting share these windows and the
GTFS service-day origins for each local time zone and service date. A new
compilation resolves them again, including all daylight-saving checks.
Counting finishes one canonical route at a time, in trip ID order within
that route. Segment accumulators retain only nonzero, estimated or unknown
observations. A missing window in a valid required direction contributes
zero. An absent direction or an incomplete active route stays unknown.
Up to 2,048 completed profile tables can be reused within the feed when the
agency, required directions, withholding state and observations match.
Every segment still carries its own stops, geometry, expiry and complete
set of windows in the serialized result.
Repeated workings can reuse up to 131,072 reconciled edges per feed.
Each cached pattern is scoped to the route, shape and ordered stops with
their shape distances. An edge stores the index of its preceding stop.
Every traversal still uses its own trip's departure, service days, direction
and validity. Oversized paths are traversed in full without caching.
A reference beyond every retained rail calendar's horizon fails explicitly
instead of becoming a future zero-frequency profile. Unrelated bus calendars
and feed-wide metadata cannot extend that horizon. Within a current feed,
expired rail routes remain unknown and are listed in the calendar audit.
Constituent service-calendar validity is retained before route IDs consolidate.
Each path keeps the earliest expiry of its contributing trip patterns, so a
current branch cannot refresh an expired branch, even within one route ID.
Multi-day departures extending the final service day are included in that
horizon and expiry calculation.

Counts are divided by the window duration. Width uses the lower directional rate
when both path directions are represented; a single-direction path retains its
own rate. Details retain both directional rates. At the existing middle zoom,
1/h → 1.5px, 2/h → 2px, 4/h → 2.5px, 6/h → 3px, 12/h → 4px, 24/h → 5px and
30/h or above → 5.5px, with interpolation and existing zoom scaling. The scale is
bounded per service and never normalized to the busiest visible route.

Shared-path offsets, labels and click selection follow actual widths. Local
tram/light-rail/monorail/funicular bundles are recalculated at zoom 10. GTFS
profiles expire at the earlier of their route's calendar/feed validity in local time and the 30-day
successful source-verification interval. The original retrieval date stays separate; a confirmed HTTP 304 can verify an unchanged annual feed. Bundles expire together to keep offsets consistent.
Unknown/expired profiles use subdued baseline widths; known zero stays distinct.
Loaded tabs reevaluate expiry on their timer and on resume.

The pre-existing MTR headway table remains a separate dated estimate source.
Only its 17 audited whole-route rows match OSM geometry; section-specific rows stay
unmatched. Their published AM/PM/non-peak categories have no invented clock windows.
It has no hourly or overnight observations; those selections remain unavailable for this source.
No OSM relation count is interpreted as a train count.

## Reproduce

Pin Transitous source definitions and the Mobility Database CSV, then
reconcile metadata before compiling. The published workflow automates
this sequence. For an existing locally assembled catalogue:

```sh
python3 scripts/frequency_catalogue.py \
  --licences /path/to/transitous/website/data/license.json \
  --feeds-directory /path/to/transitous/feeds \
  --transitous-ref PINNED_GIT_SHA \
  --mobility-csv /path/to/feeds_v2.csv \
  --gtfs-jp-feeds /path/to/gtfs-jp-v2-feeds.json \
  --output /path/to/catalogue.json \
  --report /path/to/catalogue-report.json

python3 scripts/global-service-frequency.py --catalogue /path/to/catalogue.json \
  --catalogue-report /path/to/catalogue-report.json \
  --cache /path/to/gtfs-cache --output /path/to/frequency-output \
  --date 2026-10-12 --rail-graph /path/to/published/branch-lines.ndjson.gz
node scripts/assemble-global-frequency.mjs /path/to/frequency-output \
  /path/to/published/service-routes.ndjson.gz
```

`--inventory-only` records eligibility without requesting feeds; `--shard N
--shards 8` reproduces a worker. All eight inventories must be present before
assembly. The manifest fixes catalogue/input hashes and actual outcomes.

For a published snapshot, `python3 scripts/load-frequency-snapshot.py` followed
by `node scripts/rebuild-service-frequency.mjs` rebuilds the OSM service tiles
with matched timetable counts and published headways, verifies each OSM section
binding and writes the manifest (including covered periods) and source credits.
The snapshot's feeds add no lines. `npm run build` and
`npm test` validate the app. `--fixtures` is reserved for the browser regression
checks that only existing OSM services draw, with matched fixture counts applied
where the OSM snapshot corroborates their identity and paths.

## Pinned source-reference resolution

Reference names and legacy `.gtfs.zip` catalogue keys are not evidence of a
static timetable. `frequency_references.py` independently resolves Transitous
`transitland-atlas` declarations against the exact Transitland Git commit stored
in the pinned Transitous tree, and `mobility-database` declarations against the
already supplied Mobility export. The metadata job fetches that immutable commit
with a shallow, blob-filtered checkout of `feeds`, verifies `HEAD`, and hashes the
files actually parsed. It never follows `--remote`, executes an upstream fetch
program, or calls a provider to resolve a reference. A failed checkout or malformed,
empty or over-budget metadata input is recorded as unavailable; its references
remain explicit and unresolved.

The old row universe, filenames, stable IDs and shard ownership are preserved.
The filename remains a compatibility identity key; a new `source_resolution`
object, schema 1, supplies the actual acquisition decision:

- `state`: `schedule`, `non_timetable_format`, `unresolved` or `ambiguous`
- `specs`, `identity_state`, complete `declarations` with exact reference IDs,
  pinned source-list/file URLs, JSON pointers, original file/blob and declaration
  hashes, upstream skip/reason, endpoint roles and declared format metadata
- `ordinary_static_declarations` retains independent same-name static URL sources,
  including their exact definition pointers, hashes, upstream skip metadata and
  access state; unsupported transport options never establish public access
- `selected_static_declaration` and nullable `processed_filename` with its
  evidence basis; neither an unresolved reference nor upstream skip alone
  establishes a processed archive
- `acquisition_alias_of` and `alias_source_sha256` for a matching existing direct
  acquisition owner; both historical catalogue identities remain present

Only the selected static endpoint enters acquisition lineage. Realtime and GBFS
endpoints remain separate evidence, never GTFS fallback URLs. An override retains
any inherited authorization requirement; its URL alone does not prove public
access. Authenticated Mobility lineage is not independent public-static proof.
Withheld original identities remain excluded even when a separately published
processed archive or distinct public static primary is usable. Original and
`url-override` identities remain distinct. Authorization descriptions retain only
the type, parameter name and public documentation; no credential value, custom
request body, encrypted payload or arbitrary HTTP options is copied. Unsupported
transport options remain `transport_options_required`/`review_required`, separately
from actual `authorization_required`; they never lower TLS requirements. Existing
access-grant holds and one-way redaction remain in force. Upstream `skip` describes
Transitous behavior; it is not an Atlas licence or provider-policy exclusion.
Published GTFS metadata can independently establish an existing usable timetable
when a companion reference is unavailable. A uniquely resolved public static
reference also remains usable when its missing companion explicitly declares
GTFS-RT; an untyped missing companion still requires metadata resolution.

### Endpoint-role precedence and disagreements

The pinned official resolver maps `static_current` to GTFS,
`realtime_trip_updates`/`realtime_vehicle_positions`/`realtime_alerts` to GTFS-RT,
and `gbfs_auto_discovery` to GBFS. The project implementation follows those roles.
A narrowly supported legacy mismatch is recorded explicitly: an Atlas record
labelled `spec=gtfs` whose recognized roles are **exclusively** realtime is typed
as GTFS-RT with `spec_precedence=endpoint_roles_legacy_rt_label`. Both the original
label and the mismatch remain in the declaration. This is supported by the pinned
[`gohrt.com` HRT RT declaration](https://github.com/transitland/transitland-atlas/blob/e2c827fdc0540577eb8e0d668d80ce290a948498/feeds/gohrt.com.dmfr.json)
and [`syncromatics.com` Kenosha RT declaration](https://github.com/transitland/transitland-atlas/blob/e2c827fdc0540577eb8e0d668d80ce290a948498/feeds/syncromatics.com.dmfr.json),
and by the inspected
[Transitous resolver](https://github.com/public-transport/transitous/blob/afcc88b467259bae36c25964dbb1db165d2afb31/src/transitland.py).
This refinement replaces the initial proposal's blanket spec-disagreement hold:
it prevents those RT companions from hiding independently evidenced static feeds,
without converting a conflicting reference into a static candidate.

Other explicit format/role conflicts remain unresolved or ambiguous, including
Mobility declarations whose explicit spec disagrees with the export data type. Missing
current endpoint roles do not become a new verified static source; the Microsoft
Shuttles declaration is one such case, while its separately published static
source remains available. Missing metadata, duplicate Atlas IDs, invalid overrides,
unknown companions and different static references collapsed under one name
cannot be resolved by a name/suffix guess. Acquisition schema validation reconciles
all static identities and differing declaration options before honoring a selected
reference; a malformed selection cannot hide another static source. Identical declaration occurrences keep
all pointers. Different options under one reference identity are visible conflicts.
Four regression groups retain the original collapsed-name evidence: Burlington
GTFS+RT, TransIt GTFS+authorization-held RT, Milwaukee GTFS+RT, and Slobozia's two
distinct GBFS references. Slobozia's two identities are not assigned to a guessed
city/operator.

### Outcomes, aliases and compatibility

Format-aware inventory schema 3 preserves all identities. `non_timetable` with
reason `non_timetable_format` reports a verified format, never `no_rail` or a
licence exclusion. Unresolved/ambiguous metadata uses `retry_pending` with
`unresolved_source_reference`/`ambiguous_source_reference` and an explicit metadata
resolution next step; neither receives provider requests. Existing policy/access
checks take precedence and remain unchanged.

Exact-source aliases use `source_alias`/`duplicate_static_source`, retain the
existing direct owner and its cache, and produce no duplicate request or compiled
contribution. This requires the exact original URL identity and a compatible
static source whose complete original candidate set is identical, without a
distinct ordinary source or active processed candidate. Discovery requires the
owner to pass its own policy/access/resolution checks; otherwise the alias is held
with an explicit ambiguity result. A shared operator,
host, redacted display URL or similar path is insufficient. Complete-inventory
assembly validates target existence, complete source fingerprint sets, compatible
policy/access/resolution state, direct ownership and
absence of self-references/cycles; aliases cannot own compiled output or bypass a
target's restriction. Historical target results are not copied onto aliases.

Reconciliation report schema 4 and provenance schema 2 bind both repository pins,
all actual input digests and explicit metadata availability. Old schema-2 reports
and old inventories remain readable without retroactively claiming reference
resolution. The report's `legacy_transitous_candidate_sources` replaces the old
misleading `transitous_schedule_source` counter. Assembly retains separate format
and alias status/reason counts; compiled/no-rail totals and the all-shards/row-count
invariant remain unchanged. The published manifest stays schema 3 and no standalone
timetable tiles are introduced.

Parsing caps are 4,096 directory entries, 4 MiB per file, 32 MiB total, 50,000
records, 64 KiB per record, 4,096 characters per projected string and 64 source
declarations per legacy row. Failure never publishes a partial reference index.
The normalizer has no provider network code. Production cadence, eight-shard
structure, Retry-After receipts, byte/time budgets and PR/main-push offline gates
are unchanged.

### October 9 frozen evidence

The [full before/after ledger](https://github.com/c933103/openrailwaystyle/blob/74a135663a96c07397adaaaa9e1eb6b98e2e77c0/docs/investigations/catalogue-reference-ledger-20261009.json)
compares the exact held 5,489-row catalogue with baseline main
`741b5e858710fb20fa55533eacd330142ad1c271`, using Transitous
`afcc88b467259bae36c25964dbb1db165d2afb31` and its Transitland gitlink
`e2c827fdc0540577eb8e0d668d80ce290a948498`. The gitlink is reproducible metadata;
Transitous production uses `--remote`, so it does not establish their actual
production resolver revision. The original Mobility export was not reacquired:
this frozen overlay uses its already-normalized static lineage, while controlled
fixtures separately test Mobility RT/missing/duplicate cases.

All 5,489 IDs remain. All 2,836 existing direct-owner rows and both existing access
holds remain byte-equivalent under the same compact row serialization. The overlay
adds 1,876 declaration records across 1,454 rows. It records 131 non-timetable rows,
11 aliases, 32 unresolved and two ambiguous reference outcomes; 38 changed
discovery outcomes lie outside the focused 141-row cohort and every one is listed.
The ledger distinguishes these proposed discovery outcomes from the historical
runtime results. It also lists all 332 changed candidate lists by original-URL
hash, all 11 unique owners and the exact spec/role disagreements.

Within the [focused attribution](https://github.com/c933103/openrailwaystyle/blob/74a135663a96c07397adaaaa9e1eb6b98e2e77c0/docs/investigations/catalogue-reference-attribution-20261009.json),
145 declarations correspond to 141 legacy rows: 132 GBFS declarations across 131
rows, ten static GTFS declarations, and three RT companions. The updated discovery
produces 131 explicit non-timetable rows, seven existing-source aliases and three
unmatched static candidates. Ten recovered source links do not mean ten new feeds.
No provider endpoint, production refresh or held archive was used for this replay;
no new coverage, successful availability or production savings is claimed. The
historical 5,489-row published scope and 652.7 compile runner-minute baseline remain
historical measurements.

The later access-proof review supersedes the earlier 228/227 candidate-change
checkpoints. It withholds authenticated originals alongside usable published
processed feeds, and holds 23 additional Mobility references plus Metro
Christchurch when no distinct public candidate is evidenced. Christchurch retains
its GTFS declaration and source identity, but its unsupported header transport
setup is `review_required`; only the parameter name
`Ocp-Apim-Subscription-Key`, never its value, explains the evidence. The ledger
records all per-row withheld fingerprints, surviving candidates and the exact
checkpoint comparison. These are metadata-based discovery holds, not new runtime
access results or a no-rail classification.

The 330-to-332 refinement also binds authorization to the original declared URL
when an override exists: SF Bay Area and SFMTA retain their independently
published processed candidates while the authenticated originals are withheld.
This is separate from the two pre-existing access-held rows, which remain
byte-equivalent. Schema validation compares actual endpoint URLs as well as
recorded fingerprints, rejects contradictory access states and malformed lineage,
and does not let selection hide an unknown non-companion. New aliases also reject
legacy owners with authenticated Mobility metadata; the owner rows and their
existing discovery policy are not rewritten by that compatibility check.

For new-schema rows, original acquisition URLs must be covered by explicit static
endpoint, ordinary-source or published/Mobility evidence; an unrelated row.source
cannot borrow a different source's proof or a stale display fingerprint. Unknown
upstream skip metadata cannot establish an active processed archive, although
independent published processed proof and verified public originals remain usable.
Non-companion reference conflicts retain strict ambiguity precedence; a missing
reference with independent public proof or a held/conflicting RT companion does
not erase that independently usable primary.

Reference evidence also uses one bounded allowlist shared by the Python catalogue
and compiler and the JavaScript assembler (`frequency-reference-schema.json`).
Ordinary static proof requires its source type, GTFS spec, URL and fingerprint,
explicit Boolean skip state, and complete definition URL/pointer/digest. Missing
or malformed proof cannot authorize an original or processed acquisition.

At staging and publication boundaries, invalid reference graphs are projected onto
known fields. Complete safe declaration provenance and authorization type/parameter
name/info URL remain available; unsupported nested fields are discarded. Repaired
graphs are explicitly unresolved, with selection, alias and processed proof
cleared. Existing URL redaction and original-source fingerprints still apply,
including authorization documentation URLs. The same projection covers every
outcome, compiled source attribution, and staged shard inventory copies as well
as the merged inventory/manifest. It does not rewrite historical archives.
New intermediate artifact derivatives additionally use the publication-only
legacy projection and disposable staging described below; operational legacy
acquisition and owner selection retain their existing behavior.

Controlled cross-language fixtures exercise malformed ordinary proof, nested
unknown fields, held outcomes, staged copies, URL redaction and idempotence. The
5,489-row pinned replay and its full candidate/discovery ledger remain byte-identical
to the access-proof checkpoint above. This is offline validation, with no new
provider request or production availability/coverage claim.

Publication proof on a reference row requires both complete normalized lineage
and separately supplied membership context. Transitous records bind their filename,
delivery and exact pinned licence origin to the row. The producer derives a
secret-free schema-1 index from the actual licence input bytes: pinned source URL,
input SHA-256, and filename/array pointer/canonical record SHA-256/exact original
source SHA-256 per record. It does not publish raw licence records, source URLs or
credential values. The raw input hash remains historical evidence.

The report binds the exact catalogue and index bytes, index count, input hash and
pin. Production passes the generated index through the existing catalogue-job
Actions artifact to discovery and compile with `--publication-index`. The consumer
checks the catalogue/report first, then the bounded index and each row's
`source_resolution.publication_evidence`. The trusted boundary is the explicit
producer/report/artifact handoff, not a serialized verified flag. A caller replacing
all supplied inputs controls their own input trust; this is not an independent
upstream signature or source-authenticity guarantee. Compile workers receive only
the relevant record as a separate trusted parent argument, never as row authority.

Index limits are 4 MiB, 20,000 records and unique filenames/pointers; the producer
bounds the raw input at 32 MiB and individual canonical records at 1 MiB. Duplicate
JSON fields and non-finite numbers are rejected. Invalid/missing index, mismatched
report or absent membership withholds publication-dependent proof. Old schema-2/3
reports remain readable but cannot supply this new authority. Catalogue-only mode
ignores audit verification assertions. Independently public ordinary/resolved
static sources remain usable without publication context. An empty source can
prove a processed archive when real membership matches; a redacted original URL
cannot become downloadable merely because its retained digest matches the index.
Mobility proof still requires its complete generated record and explicit public
authentication metadata. Legacy/direct-owner handling is unchanged.

The same bounded projection covers recognized lineage on reference rows, including
Transitous feed definitions and resolved Transitland identities. Malformed lineage
retains safe fields but puts the row on an explicit hold, so stripping an unknown
field cannot manufacture acquisition proof. Rows without `source_resolution` keep
their existing handling. Assembly reconciles projected alias and owner graphs
before accepting a `source_alias`; an owner link that would disappear on publication
is rejected instead of being counted as a usable alias.

Both languages use the explicit URI grammar in the shared descriptor, rather than
relying on differing permissive parser behavior: bounded ASCII HTTP(S) URIs,
ordinary hostnames or punycode, canonical IPv4, bracketed IPv6 and ports 0–65535.
Non-ASCII URL components require percent encoding; short/noncanonical numeric
hosts, invalid escapes, whitespace, backslashes and out-of-range ports are held.
The query count and the size of its redacted representation are bounded too.
Unsupported metadata remains unresolved, never a rail/licence exclusion. The
frozen 6,332 reference URL fields already fit this grammar, and the full catalogue
and ledger remain unchanged in the controlled replay.
For reference evidence and its recognized lineage only, publication also renders
accepted URIs with the shared grammar. It removes userinfo, fragment and query
values without invoking a second hostname parser. This preserves cross-language
publication stability and original fingerprints; it is still syntactic metadata
handling, with public-address/TLS/access checks enforced separately at acquisition.
Other legacy publication handling is unchanged; the IPv6 compatibility exception
is described below.


#### Resource identity and the publication-membership correction

Exact original URL fingerprints remain audit identities. Display sanitization,
request-resource identity and upstream authenticity are separate concepts.
Reference authorization holds additionally compare the same lexical HTTP resource
key used by acquisition: scheme/host case, trailing hostname dot, default port,
empty path versus `/` and fragment omission. Path/params and query bytes/order
remain distinct, as do HTTP and HTTPS. Userinfo is never erased to mint a public
request identity. No DNS, redirect or provider-specific equivalence is inferred.
These holds filter every returned candidate, including the processed endpoint;
a genuinely distinct verified processed alternative remains available. When a held
query URL has already been redacted, compatible visible resource/query-name shapes
remain unresolved access uncertainty, with an explicit missing-original-identity
reason. This does not equate hidden values: fully raw distinct query-value
controls remain separate.

Aliases require both matching original fingerprints and compatible visible
canonical endpoint components. Recoverable raw URLs must match their recomputed
hashes; already query-redacted URLs also need compatible visible components.
Matching display text alone does not equate hidden query values. A copied owner
hash cannot equate another host, path or visible query. These checks affect alias
acceptance, without changing the existing acquisition owner's rows or policy.

Legacy publication preserves an already publication-safe, supported IPv6 URL
byte-for-byte when the shared reference display would leave it unchanged. This
avoids compressing an expanded literal and detaching its recoverable display from
the exact original fingerprint. URLs needing redaction still use the existing
redactor. Historical rewritten displays do not gain raw-identity authority, and
alias validation, acquisition, access holds and reviewed terms are unchanged.

On the frozen inputs, the secret-free index contains 2,040 records, including one
NeTEx record that does not itself establish GTFS membership. Exactly 1,120 reference
rows gain membership evidence. All 5,489 IDs/order, 2,836 direct-owner rows and two
existing access-held rows are preserved. The complete candidate/discovery ledger
is unchanged: 332 candidate-list changes versus main, 176 discovery changes with
38 outside the 141-row cohort, and all 11 aliases. These are offline results, not
new provider availability, timetable coverage or measured live savings. The earlier
byte-identical catalogue statements describe the preceding checkpoints; this
correction intentionally adds the 1,120 membership records.


Without the separate context, this same frozen catalogue intentionally changes
148 candidate lists and holds 115 additional publication-dependent rows; 5,191
rows remain pending, 151 retry-pending, 131 non-timetable, 11 aliases and five
excluded. This is an offline catalogue-only compatibility measurement, not a
production change. A missing index does not rewrite legacy owners or existing
access holds, and independently evidenced public sources remain available.

#### Reference holds through retrieval and cache reuse

A reference row's declared access holds apply before DNS/connect at every redirect
hop, including range metadata, full downloads and conditional requests. The same
exact/canonical/uncertain resource checks used for candidate selection apply here.
A held destination is an explicit access-review outcome, not a licence exclusion
or observed HTTP denial. Independently public alternatives remain available.

Successful reference acquisition writes a bounded internal `request_provenance`
cache receipt (schema 2, `resource_normalization: http-resource-syntax-v2`):
candidate fingerprint, terminal resource fingerprint,
artifact kind/digest, and at most 64 deduplicated checked hop records. Each record
contains only a sanitized display URL and exact/resource/visible-resource hashes.
Reference cache metadata reads have a 1 MiB cap and strict JSON parsing; malformed
bytes are never echoed. No raw query values, credentials or headers are retained.
Rail archives bind their
full ZIP digest; successful no-rail decisions bind the inspected routes metadata.
Failed retry chains are not attributed to the accepted representation.
Every range/full response must retain the same terminal resource before its bytes
are consumed. Equal ETags at different terminals cannot join representations.

Conditional and If-Range validators are sent only to their bound terminal resource.
A changed-terminal 304 cannot certify old bytes; an independently fetched public
representation may establish new provenance instead. Same-terminal 304 revalidation
retains the historical hop evidence and adds checked current hops. Current holds
are checked against every retained intermediate and terminal identity before cache
revalidation, offline fallback or compiled-output reuse.

Old or malformed reference receipts do not manufacture destination proof. An old
cache with access-held alternatives stays on disk but cannot be reused without
sufficient destination evidence. This is explicit cache-provenance uncertainty,
not a claim of a new unauthorized request during offline reuse. A reference cache
without a receipt is destination-unverified and cannot be
reused, including when the row has no declared access hold. Normal permitted
refresh or public fallback can establish a new receipt; unsuccessful refresh
keeps the old bytes without advancing `checked`/`retrieved`. Legacy/direct-owner
behavior remains unchanged. No raw archive
purge or rewrite of historical destination evidence is introduced.

Assembly also validates an alias's own semantic public-static proof after safe
projection: a complete selected resolved GTFS declaration, consistent roles/access,
no conflicting static identities/options, and no hold affecting its resource.
Held real-time companions and genuinely distinct held ordinary sources do not
invalidate a supported public primary. Empty/unproven alias declarations, active
processed-source contradictions and access-held aliases are rejected. Owner rows
and historical no-rail outcomes are never copied to aliases.

Alias-owner authentication compatibility treats finite parsed JSON numeric zero
(`0`, `0.0`, `0e0`, negative zero, or a literal that underflows to zero)
equivalently across Python and JavaScript. Existing
public string/null markers remain supported; booleans, arrays/objects, nonfinite
and nonzero numbers do not establish a public owner. This check does not rewrite
owner bytes or change legacy acquisition or reference-proof authentication rules.
Parsed-value compatibility is not authentication of external metadata.

#### Versioned reference resource identity

Reference holds, cache receipts, terminal validators and alias visible-binding
checks use the same `http-resource-syntax-v2` comparison contract in Python and
JavaScript. The ordered steps follow [RFC3986 syntax normalization](https://www.rfc-editor.org/rfc/rfc3986#section-6.2.2)
and [IPv6 address spelling](https://www.rfc-editor.org/rfc/rfc5952#section-4):

1. Parse the existing supported grammar, retaining scheme/host case normalization,
   effective-port, trailing-dot and fragment handling. Canonicalize a valid IPv6 literal
   to compressed lowercase address spelling, without DNS resolution.
2. Reconstruct the transport's path including nonempty final params. Its existing
   empty final params delimiter handling stays unchanged.
3. In one nonrecursive pass over path and query separately, decode only ASCII
   unreserved percent-encoded octets and uppercase other valid `%HH` triplets.
   Malformed escapes receive no current resource identity.
4. Remove only complete `.`/`..` path segments after that pass. Preserve repeated
   slashes, trailing-slash distinctions and non-dot segments such as `..;x`.

Encoded reserved delimiters stay encoded. `%252f` and `%252F` remain distinct;
query order, repeated parameter order, `+` versus `%20` and distinct values stay
distinct. Dot removal never applies to queries. There is no DNS/CNAME or
provider-specific equivalence. Original URL hashes, request/Host bytes and
publication displays are unchanged; normalized compatibility alone cannot replace
the original-hash checks required for alias ownership or establish authenticity.

Schema-1 receipts retain their prior lexical identity rules. Strict old shape,
candidate/display/hash, artifact and current source-policy validation must pass
before compatibility;
unknown versions/normalizers and malformed receipts remain invalid. Valid old
receipts are destination-unverified when the row has held static identities.
Without holds, a valid public historical archive can remain usable offline, but
does not supply conditional freshness authority, advance `checked`/`retrieved` or
mint a schema-2 receipt. Fresh checked acquisition establishes the current version.
Hidden query values are never reconstructed. Unsuccessful held/invalid reuse
leaves the archive and historical receipt intact.

The old lexical key also remains explicitly in existing global reviewed-terms
matching. This preserves legacy owner policy rather than silently broadening
those matches as part of reference identity normalization.

Reference resource admission also applies the existing catalogue host grammar
to both the original ASCII hostname and the effective resolver hostname, before
DNS/connect. Numeric-looking hosts must be canonical four-octet IPv4 literals;
padded, octal, hexadecimal, short, integer and numeric trailing-dot spellings are
unsupported. Fullwidth numeric IDNA aliases are rejected rather than translated
into an authorized endpoint. Canonical IPv4, valid bracketed IPv6 and supported
DNS names remain available, including numeric prefixes such as `123.example.test`.
No DNS-based equivalence or address reinterpretation establishes access.

Candidate and every checked endpoint must pass that admission in both schema-1
and schema-2 reference receipts, before their version-qualified hash validation.
Unsupported-host historical receipts remain unresolved even without another
declared hold, rather than gaining public-offline authority. Existing supported
v2 keys and schema markers are unchanged. A historical candidate that no longer
matches supported current candidates records explicit cache-identity uncertainty
without reconstructing a raw URL or fingerprint from its display. Supported
public fallback remains usable; unsuccessful reuse preserves old archive/receipt
bytes. Global legacy/direct-owner transport and reviewed-terms matching are
unchanged by this reference-only admission correction.

Reference metadata/proof URLs use a credential-free authority grammar. Userinfo
(including username-only or escaped forms) is unsupported, and the resource
parser requires an explicit path/query boundary after the authority. This keeps
raw staged alias validation aligned with Python acquisition admission; an
invalid graph retains an unresolved hold after safe projection. Literal or
encoded `@` in path/query and fragment-only public URLs remain supported.
Historical/current receipt admission already rejects credential-bearing
authorities; supported identity hashes and schema markers are unchanged.

Before reference cache revalidation or offline reuse, every retained candidate,
intermediate and terminal must also satisfy current provider and exact-source
policy. This check precedes schema-1 compatibility. An available raw candidate
must match its recorded display/resource binding; a query-free endpoint retains
its existing lexical-policy identity. Hidden query values are never reconstructed.
If safe visible evidence cannot exclude a relevant current denial, reuse remains
policy-unverified. Supported public receipts remain reusable when every policy
restriction is demonstrably excluded, and permitted fresh alternatives remain
available. Confirmed cached restrictions use `source_cache_policy_restriction`;
unknown policy eligibility uses `unresolved_source_cache_policy`. These are
retriable cache outcomes, not observed requests, HTTP failures or feed exclusions.
Existing global lexical reviewed-terms semantics and legacy-owner cache handling
are unchanged. No original archive or historical receipt is purged or rewritten
when reuse fails.

### Disposable intermediate artifact staging

Compilation keeps the operational `frequency-cache` and `frequency-output/feeds`
cache contract. Those inputs, the bound catalogue/report/publication index and
historical artifacts are separate from new upload-artifact derivatives. Source
URLs and full-URL fingerprints are never reconstructed from display URLs or
fed back into acquisition.

The compiler and assembler share a publication-only legacy-lineage field schema.
It retains normalizer identity/status/authentication scalars and valid original
fingerprints, alongside the existing URL display projection. Malformed recognized
identity/authority shapes fail publication instead of becoming apparently valid
metadata. Legacy plain-text source strings outside the existing URL-token grammar
remain readable without conferring acquisition authority. Existing reference
declaration/proof validation is unchanged. A
monotone `publication_alias_eligible: false` keeps a pre-publication alias rejection
through display transformations, including a binding lost during the first render; it grants no acquisition authority, and absence
or true never bypasses the usual owner/binding checks. Valid legacy URI displays
keep their existing behavior, including Unicode URLs. Timetable identifiers that
look like URLs are unchanged.

`scripts/stage-frequency-artifact.py` writes only into a fresh disposable stage.
A successful shard requires the actual compiler-step success, the expected
catalogue digest/date/shard membership and validated source ID/archive digest/date
for each referenced feed. Only those feed derivatives, inventory, validated
report/index and a fixed-schema receipt enter the successful shard artifact.
Unreferenced restored feed files remain in the operational input and are not
uploaded as shard contents.

Assembly downloads shards into separate directories. The `assembly-input` stage
compares each receipt and sidecar to an independently downloaded canonical
catalogue handoff before flattening; same-named files cannot hide a disagreement.
The normal assembler then runs on the new flattened derivative directory.
Snapshot expected metadata follows the same Python-producer then JavaScript-
assembler publication sequence, using a fixed local Node invocation with
64 MiB JSON input/output bounds, a 512 MiB Node heap and a 600-second timeout.
Strict field comparison remains in place, including original hashes and holds;
legitimate Unicode/default-port/authority displays are not replaced by a new
cross-language URI canonicalization rule. Final
snapshot staging preserves every shard inventory/receipt, aggregate inventory,
manifest, matched `profiles.json.gz` and the current complete tile output
(`tiles/index.json` containing `{"tiles":[]}`). The profile stage verifies its
compressed digest, OSM binding, section/rate schema and publication-safe metadata,
with a 512 MB expanded limit, 2 GiB Node heap and bounded timeout. It emits an
owned canonical gzip, updates the manifest digest, and includes both in the stage
receipt. Original input bytes remain unchanged. Future tile-format extensions
must extend the staging contract in the same change. The release package contains
only manifest, inventory, matched profiles and tiles; per-feed intermediate
archives stay outside it.

Failed, cancelled or skipped producers produce only a separate diagnostic
artifact, outside the successful shard download glob. Missing, partial and
stale/mismatched inventory states are explicit. A sanitization/staging failure
returns a failed step and never exposes a partially built successful stage. No raw
input directory is used as an upload fallback. Fixed-schema diagnosis retains
statuses, reason codes, retry instructions and bounded redacted source attempts;
raw exception strings and rejected metadata values are not diagnostic payloads.
Worker validation failures identify the affected feed only when its ID belongs
to the independently verified catalogue. The same fixed reason code and safe ID
appear in the job log, so a failed stage no longer requires downloading its
diagnostic artifact merely to discover the validation category.
Statuses, reasons, actions and attempt categories use explicit producer vocabularies
(with bounded HTTP status codes); unrecognized values become fixed unknowns.
Receipt producers and consumers enforce exact field sets, current catalogue/date/
shard/ID-set bindings and file-name/hash sets. After assembly rewrites inventories,
their earlier receipt hashes remain provenance only; unchanged feed and sidecar
digests are still verified before snapshot publication.

The stage handles one national feed at a time in a separate bounded process.
Defaults cap compressed and expanded bytes at 3,000,000,000 each, address space
at 3,000,000,000 bytes and wall time at 600 seconds. Gzip headers are limited to
64 KiB; one member is required, with no concatenated members or trailing bytes.
The decoder counts expansion incrementally and the writer creates a new
deterministic derivative without inherited header metadata. The expanded JSON
is parsed and rewritten one top-level array record at a time; a national feed's
complete geometry/profile object tree is never accumulated. Strict duplicate-key,
finite-number, UTF-8 and JSON grammar checks apply to every record, including
unknown fields. Source binding and required array checks still apply to the whole
document. One exceptionally large record can still exhaust the unchanged memory
budget. Decoded timetable, geometry, profiles,
route/trip/agency identifiers and licence/rights content stay unchanged outside
the declared publication metadata/URL fields. These finite budgets can reject an
oversized or malformed input and do not certify all production feeds fit.

The trusted workflow supplies the producer outcome, and cache restore does not
include inventory checkpoints. CLI outcomes/receipts are not cryptographic
invocation proofs. Same-bound historical feeds can be staged without being
misrepresented as newly acquired. No provider request is part of staging.

Refresh `38126301219` (reference date `2026-10-12`) failed shard 7 staging with
`feed_memory_limit`; its diagnostic receipt marks the compiler successful and the
682-entry inventory complete (60 compiled feeds). That receipt predates per-feed
failure IDs, so it does not establish which feed exhausted memory. A bounded
offline reproduction with 40,000 geometry/profile records (9.7 MB expanded JSON)
failed the former whole-document parser under a 96 MB address-space cap and
passes record streaming under the same cap. This demonstrates the allocation
defect without claiming a replay of the unavailable failed production feed.

The seven successful shard artifacts and canonical catalogue from that run must
remain unchanged. Offline validation checked all seven receipts, catalogue
bindings and current file hashes: 4,807 outcomes including 306 compiled feeds;
the original partition assigns the remaining 682 entries to shard 7.
A recovery must use their original catalogue/report/index,
date and eight-shard partition, obtain and stage only missing shard 7, then pass
all ordinary receipt/sidecar, complete-inventory, assembly and snapshot checks.
Rerunning the original failed job uses its original code, so it cannot apply a
later staging fix. A fresh unrestricted worldwide refresh is unnecessary for
recovery; publication remains unverified until a complete recovered run succeeds.

## Offline matching prerequisite

The [timetable identity evidence and matching contract](timetable-matching-contract.md)
provides bounded, opt-in capture and a pure fixture-tested decision contract. It
is not enabled in production and does not apply timetable frequencies to OSM or
change route geometry. Compiled or geometry-bearing feed counts are not verified
OSM-match counts.
