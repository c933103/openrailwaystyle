# Data sources and maintenance

[Documentation index](README.md) · [Project overview](../README.md)

## Sources and attribution

The quiet base-map layers, colours and design originate in this repository. Its global base source is `https://tuiles.enliberte.fr/planet.pmtiles`. Detailed railway data comes first from the [Atlas railway publication](rail-snapshot.md). The alternate provider is the independently hosted [OpenRailwayMap vector service](https://openrailwaymap.app/), whose [usage policy](https://github.com/hiddewie/OpenRailwayMap-vector/blob/master/USAGE.md) permits clearly attributed public applications without registration. The site loads only the current view and has no offline downloader or tile prefetcher. Attribution remains visible on the map and on the ? help page (with its licences and terms of use). The site does not copy the provider’s GPL rendering code; its new railway styling is independently authored against the documented tile fields.

The repository code is licensed under [Apache 2.0](../LICENSE). Map data and third-party assets retain their own licences and attribution requirements. Lifecycle and street-running GeoJSON databases are distributed under ODbL; see their manifests and downloads on the **?** help page. Terrain sources are credited in [terrain-credits.html](../styles/terrain-credits.html), and language-boundary sources are detailed in [label regions](labels.md#geographic-regions-and-boundary-sources).

## Worldwide railway tiles

The [railway publication](rail-snapshot.md) follows the existing regional
assembly and publishes a verified, versioned OSM database separately from
the Pages artifact. It uses the same working copies as the other extracts.

## One Overpass dataset at a time

The Overpass-based datasets below (lifecycle, level crossings, street-running, escalators and elevators, aerialways, historic areas, station points, branch lines, urban services, and traction facilities and signals) are started by one workflow, [osm-updates.yml](../.github/workflows/osm-updates.yml), every six hours from 03:23 UTC. It runs the due workflows one after another, never in parallel: the public Overpass server asks regular users not to run several scripts at once, and GitHub starts scheduled runs hours late or skips them, so separate schedules could not keep the workflows apart. Each dataset keeps its own workflow, branch, checks and publication.

Every builder step of these workflows runs with `--import ./scripts/overpass-meter.mjs`, which counts what the builder downloads through `fetch`, per host, and prints one `OVERPASS_USAGE {"script":…,"bytes":…,"requests":…,"hosts":{…}}` line to the log and the step summary when it exits, failed runs included. Bytes are those read, after content decoding, plus the rest of the declared `Content-Length` of a body the builder did not read to its end (an error it rejected unread, a cancelled stream); `unread` counts such responses and `unmeasured` those among them without a declared length, which make the total a lower bound. That is how the download is checked against the guidance for the public instance on the [Overpass API wiki page](https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances): less than 10,000 queries and 1 GB a day, processed in no more than 10 minutes, for one-off use, and for something set up to use it regularly those numbers divided by 100 (less than 100 queries and 10 MB a day), summed over every dataset. The check uses the logs of real runs, not a benchmark. Each host's entry also has `changes`: the requests and bytes for augmented diffs and the required reads of affected crossing rows. Those row reads and full crossing regions both use a pinned `[date:…]`, so the builder marks just the follow-ups in local request options. The meter reads the query from the form body or URL `data` field and changes nothing about what is sent.

The meter also stops a run from asking a host that does not answer. After 3 requests in a row to one host fail without any answer (a refused, reset or timed-out connection), that host is not asked again until 60 seconds of monotonic elapsed time after the last failure. Wall-clock corrections cannot shorten or prolong this cooldown. Requests in between fail at once with the same `fetch failed` that a dead connection gives, so every builder handles them as it handles an outage: it keeps its data and asks again later. After the pause, one request goes through. Another failure starts a new pause; any answer, even an HTTP error, ends it. The requests not sent appear as `skipped` in the `OVERPASS_USAGE` line.

**Upstream usage per day** (`upstream-usage.yml`, daily at 05:47 UTC and by hand for any date; `scripts/upstream-usage.mjs`) sums these lines for one day, 05:00 to 05:00 UTC; by default the day that ended at least 24 hours before, so every job of it has finished (each has at most 6 hours). A job still running is listed and the report marked incomplete, never left out silently. It reads every workflow run of the day, every attempt of every job, and each job's log through the GitHub API (`actions: read`), and asks no data provider. The report gives requests, megabytes, change-update requests and megabytes, and held-back requests per host and per workflow. It sets overpass-api.de's total against the one-off guidance and its change updates against the regular-use guidance, the measurement #330's freshness choice rests on. A record from the meter before it counted change updates has no `changes`: its host's change updates are reported as unknown (counted in `unsplit`), never as zero, and no regular-use share is given for that host. Older crossing logs with only the diff split keep their measured minimum but suppress the exact regular-use share until the window contains only fully classified crossing logs. Review the actual weekly crossing cohort and the workflow totals before choosing a freshness option. Full fetches after a change failure, one-off selection migrations, and other scheduled full queries are included in the totals, not in the change-update share; compare that traffic separately. Job logs that cannot be read are listed. JSON `complete` is false for unread logs, unfinished jobs, unmeasured response bodies or records missing valid measurement metadata. Record-level `unreadBodies`, `unmeasuredBodies` and `unknownRecords` remain separate from unread job-log IDs; they cannot be assigned to individual hosts. Unmeasured bodies make the recorded byte total a lower bound; known declared lengths retain the existing estimate. `completenessScope: available-meter-evidence` does not certify that all provider traffic was instrumented. The window selects workflow creation times, not individual request timestamps. The report goes to the step summary and an artifact kept 90 days.

The reason is that a dataset stays due in `osm-updates.yml` until a run succeeds. On 2026-11-02, during an outage, the lifecycle snapshot was started 5 times and asked overpass-api.de about 97 times per run, getting almost no data. Every builder's own retry wait before its last attempt is at least the pause (heritage waits 120 s), so a decision still rests on a request that was actually sent. Lifecycle, stations, crossings, power facilities, signals and heritage split a region only on a sign that its query was too large, never on a failure without an answer. `OVERPASS_STOP_AFTER` and `OVERPASS_COOLDOWN_MS` change the two numbers, for tests.

`scripts/osm-update-plan.mjs` decides what is due from each workflow's last successful run on `main`, whatever started it (a rebuild after a builder change refreshes the data too):

| Dataset | Due |
| --- | --- |
| Lifecycle | Monday and Friday from 03:00 UTC |
| Level crossings, street-running, escalators and elevators, aerialways | Sunday from 03:00 UTC |
| Historic areas | The 3rd of each month from 21:00 UTC |
| Station points, branch lines, urban services, traction facilities and signals | Every run |

A due time that passes without a successful run (a late, skipped or failed run) is caught up by the next one. A dataset also runs when one of its builder files changed since the commit its last successful run used; such a push to `main` starts the scheduler at once. The dataset workflows have no schedule or push trigger of their own, so they never run in parallel with it. Two kinds of change are left out on purpose and need a manual run: a dataset's own workflow file, and widely shared files such as `styles/map-model.mjs`, which every asset-version bump touches. A failed dataset does not stop the others. A manual run of the scheduler can update one dataset, or all; each dataset workflow can also still be run on its own. The traction run (energy supplies, means of power delivery and signals) keeps completed region responses and brings each up to date with its changes once a week, so most runs make a few small change requests; it republishes `traction-data` and redeploys the site only when something other than the manifests' build times changed.

Three shared modules import a browser helper with a cache key. The scheduler ignores a change confined to that key in the leading import of `styles/bathymetry.mjs`, `styles/tile-bundles.mjs` or `styles/power-facilities.mjs`. It compares the rest of each file, including the import target and bindings. Changing the colour palette, bundle format or selection rules still triggers a rebuild.

When those keys are the only changes to the watched files in a push, the scheduler can avoid a duplicate round of downloads. Every planned dataset must have succeeded since the latest six-hour boundary (03:23, 09:23, 15:23 or 21:23 UTC). A weekly or monthly dataset can still need a rebuild if a previous builder change has yet to publish. The scheduler keeps those rebuilds in order with their original inputs. It can then skip the already current jobs as a group, keeping the railway download and its consumers together. An overdue schedule, a pending change to an every-run builder or missing push history keeps the full plan. Scheduled and manual runs retain their usual cadence and choices.

## Regions: one tree for every dataset

Every worldwide Overpass dataset is fetched by the same region tree (`scripts/world-regions.mjs`): the eight 90-degree quadrants of the world, each split into quarters (south-west, south-east, north-west, north-east) as far as a dataset needs. A dataset only chooses how coarse to start in each quadrant (`worldRegions(size)`, the size the same everywhere or chosen per quadrant): power methods, electricity signals and energy supplies start with whole quadrants; level crossings, signals, historic areas and station points with 45-degree quarters; the lifecycle snapshot with whole quadrants in the south and quarters in the north. A region the server cannot answer is split into its quarters, and each dataset remembers its splits, so a small dataset makes few requests and a dense one as many as it needs. The coverage checks (`tilesWorld`, `regionDepth`) are shared too. Railway ways, branch lines and service routes use country stages instead (below), whose rest-of-the-world remainder is again eight quadrants of this tree.

## Geofabrik coverage gaps

The planned extract pipeline (#330) reads Geofabrik region extracts instead of asking Overpass for whole-world crawls. The eight Geofabrik continents do not add up to the whole world. **Measure Geofabrik coverage gaps** (`osm-gaps.yml`, run by hand) measures where they leave it uncovered, before any dataset relies on them.

- **Inputs.** It reads Geofabrik's region index (`index-v1.json`, with each region's boundary polygon) and Natural Earth 1:10m land and minor islands.
- **Method** (`scripts/measure-osm-gaps.mjs`).
  - The gap is the world minus the union of the continent polygons. A polygon drawn past ±180° is folded back into the world.
  - It reports the gap polygons and the land inside them, with area and extent.
  - It also reports the overlaps between continents, which the extract assembly must deduplicate.
  - A continent missing from the index fails the run rather than appearing as a gap.
- **Output.** The report goes to the step summary and the `osm-gaps` artifact. Nothing is pushed or published. Its download is logged per host by the same meter as the data builds.

The same workflow also plans which Geofabrik files the extract pipeline would download (`scripts/plan-osm-regions.mjs`, step B1 of #330):
- **Size rule.** A region is kept whole when its PBF is at most 8 GiB, so one GitHub runner (14 GB of disk) can download and filter it. A larger region is replaced by its usable children. Sizes come from HEAD requests, one region at a time, for the **dated** files (`<region>-YYMMDD.osm.pbf`), as `mainline-reference.yml` uses. The date is the workflow's `source_date` input, or two days ago (UTC). Geofabrik keeps daily dated files for about a week. A `-latest` URL is not used: Geofabrik redirects it, the largest files to outside mirrors. Only HTTPS on `download.geofabrik.de` is asked, and any redirect stops the plan.
- **Coverage on land.** Coverage is counted in land cells: Natural Earth 1:10m land and minor islands on a 0.1° grid (`scripts/land-raster.mjs`). Geofabrik's polygons carry sea buffers of different widths, so their areas do not show what land they cover. The land is read from the same public-domain files as the gap measurement: 2 requests to GitHub.
- **Aggregates.** Geofabrik lists groups such as `us`, `us-west` or `alps` beside the countries or states they combine. Siblings are taken from the most land down. One whose land lies at least 90% inside the siblings still kept is not used; once dropped, it no longer counts as cover. Of two identical regions, exactly one is kept.
- **Gap filling.** A split can lose land that Geofabrik lists elsewhere: `russia` is under neither `asia` nor `europe`. Uncovered land is filled greedily from any other region in the index, the one adding the most uncovered land first, and descended like the continents when over the limit. A region whose own land is already at least 90% covered, or that adds fewer than 100 land cells, is not used.
- **Oversized regions.** A region over the limit with no usable children is kept and marked `oversized`. It is never dropped, and the plan is invalid.
- **Split gaps.** Each split reports the area, and the land, of its parent that its children leave uncovered.
- **Remainder.** Everything the planned regions do not cover is the remainder. It is later covered from Overpass (B0b). Its land is reported per 10° tile. More than 50,000 km² of remainder land makes the plan invalid: Overpass carries small islands, not countries.
- **Overlaps.** Planned regions sharing more than 1% of their land with another are listed. That is a warning, because the extract assembly deduplicates them.
- **Output.**
  - `plan.json` and `plan.md` go to the `osm-gaps` artifact and the step summary. Each region records its land km² and whether it came from the descent or a gap fill.
  - An invalid plan is still written, with `valid: false` and its problems, and the job fails. Nothing may take a plan whose `valid` is not `true`.
  - Nothing is downloaded beyond the index, the land files and the HEAD requests.

**Geofabrik region extracts** (`osm-extract.yml`, monthly on the 15th at 04:41 UTC for the regions, weekly through the Overpass scheduler for the gap tiles, and by hand, steps B2 and B3 of #330) keeps one filtered extract per planned region, the working copies the extract builders read. The site takes a dataset's extract build when `scripts/data-sources.json` selects it.
- **Plan.** It makes the region plan as above and loads the working copies' index (below). `scripts/extract-run.mjs matrix` refuses a plan whose `valid` is not `true`, a region over the limit, more than 256 regions (one matrix), or more than 100 GiB in all, before any download.
- **One job per region**, largest first, at most 2 at a time (`scripts/acquire-region-extract.mjs`):
  - **Requests.** To `download.geofabrik.de`, over HTTPS and never redirected: HEAD and the `.md5` sidecar, then the file. They are logged per host by the meter.
  - **Unchanged files are not downloaded.** When the size and MD5 equal those of the file the region's working copy was made from, and the filter is the same, the job records `unchanged: true` after 2 requests.
  - **Checks before keeping the download.** The HEAD size must be the planned size and fit the disk with 4 GiB to spare. The download is stopped past that size or at the time budget, and kept only when its MD5 matches the sidecar. The budget comes from the job limit: an 8 GiB region (the plan's cap) at the slowest speed measured, 0.53 MB/s (netherlands on 2026-11-10: 1.31 GiB in 2,631 s), needs about 270 minutes, so the job may take 360 (GitHub's maximum) and the script 340 (`REGION_TIME_BUDGET_MINUTES`). The download stops 20 minutes before the script's budget runs out, leaving time for the checks and the filter (at most 281 s measured, germany), so the download's 320 minutes cover down to about 0.45 MB/s, and a stopped region still records why and how many bytes arrived. The file's `osmosis_replication_timestamp` must fall on the planned day or one day either side.
  - **Filter.** One `osmium tags-filter` with the union of every dataset's selection (`scripts/extract-filter.mjs`), then `osmium check-refs`. The raw download is deleted as soon as it is filtered, or when any step fails.
  - **Checks against the working copy.** A region whose replication timestamp is older than its working copy's, or, with the same filter, with more than 5% fewer objects, is rejected and keeps its working copy.
  - **Record.** `extract.json` holds the sizes, SHA-256 of both files, the object counts, the timestamps, and the download and filter times. It and the filtered file go to an artifact kept 7 days, a hand-over to the publish job only. A failed region uploads `failed.json`, the reason.
  - **One retry on a new runner.** Geofabrik refuses some runner addresses outright: on 2026-11-28, 16 of 147 jobs were refused on every server address at their first request, while other runners downloaded in the same second. When a request never got a connection (refused, unreachable or a connect timeout; `connect: true` in `failed.json`), the job hands its matrix entry to the `refused` job. After the first pass, the `retry` job runs each such region once more on a new runner, through the same steps (`.github/actions/extract-region`) and limits, two at a time; its result replaces the first attempt's artifact. A failure after the connection was made, or a second refusal, is not retried: the region keeps its working copy until the next run.
- **Infrastructure ownership.** The region and gap filters include both `route=tracks` and `route=railway` relations even without a separate railway key. The lifecycle builder checks the type, owner and member roles for the [inspector](rendering.md#ownership-evidence-on-selection). The broader filter changes both fingerprints. Verify the regional and gap inputs before assembly. The owner lookup can be absent on older releases.
- **Filter selection.** The filter is intended to select at least what the Overpass queries do, subject to the Unicode limitation below. `tests/extract-filter.test.mjs` reads every key the current queries test and fails when one is neither selected nor listed as a refinement. A refinement is a key that only narrows objects already selected, such as `usage` on railway ways. osmium matches values with case. For the `usage` and `landuse` railway hints, the filter selects all ASCII case combinations of short substrings, including mixed-case hints such as `rAiLwAy`. This can also select unrelated values containing those substrings; the resulting size and filter cost are unmeasured. Non-ASCII case equivalence in Overpass is not proven covered, so full Unicode parity remains an open limitation. The polar basemap stays on Overpass: its roads, buildings and water would bring most of each region's data.
- **Report.** The last job lists every region measured, unchanged and not measured, with totals, in the step summary and the `extract-report` artifact.
- **Working copies** (`scripts/extract-release.mjs`; the publish job, on `main` only, the one writer). They are the assets of the `osm-extract` pre-release: one `region-<id>-<date>-<sha256 prefix>.osm.pbf` per region, and `index-<generation>.json` naming each region's current file with its source date, OSM timestamp, source size and MD5, SHA-256, object counts and filter.
  - **Regions refresh independently.** A region measured and checked in this run takes its new file, after the publish job checks again its size, SHA-256, filter and timestamp. Every other region, unchanged, failed, rejected or not measured, keeps its working copy, whatever its age. A region the plan no longer holds keeps its file until every planned region has one.
  - **Nothing is replaced in place.** The region files go up first, then the index naming them; assets no kept index names are deleted after that, the previous index kept as well. Loading takes the newest index whose files are all present, so a run that stopped half way leaves the previous index in use. A delete that fails twice is left, with a warning, for the next publication. No release yet is the first run only when the release list agrees, and an unreadable store stops the run, as for the railway-ways store.
  - **Size.** The filtered world is about 0.57 GiB, the largest region 69 MiB (first measurement, #330). At most two files per region are kept at a time, about 300 assets for 147 regions, under GitHub's 1,000 per release.
  - The index records the oldest and newest OSM timestamps, the regions without a file, and those made with an older filter, which are downloaded again on the next run. It also carries the polygon of each region's file, for the assembly. A file taken or found unchanged in a run gets the plan's polygon. A file kept from before keeps the polygon it had, or has none, because a newer plan's polygon may cover more than that file does.
- **Gap tiles** (#330, B0b). The parts of the world no planned region covers, the plan's remainder (almost all sea; about 2,700 km² of land), come from Overpass with the same selection.
  - **Tiles.** `scripts/gap-tiles.mjs` cuts the remainder by the shared 45° region tree. A tile whose polygon has more than 200 vertices is cut into its quarters until it fits, so no polygon is ever simplified and no area is lost. Holes in the remainder, islands a region already covers (on the 2026-11-05 plan: 5 holes in 3 of 28 tiles), stay in the tile: each query takes their nodes and ways out of its part (`(.p; - .h;)`), so their data is not sent again from Overpass; the region's file holds every way that touches it in full. A relation is taken out only when none of its members inside the part lies outside every hole: the region's file holds only the members inside its polygon, so a relation reaching from an island out to sea (on the 2026-11-11 index, the Papahānaumokuākea monument, from `us/hawaii` into gap tile `0_-180_45_-135`) stays in the tile, and `>>` brings its members at sea. Until query 2 (`GAP_QUERY_VERSION`), every relation touching a hole was taken out, and such members were in no file. The query's version is part of the gap filter's identity (`GAP_FILTER_HASH`), so a tile asked with an older form is listed as an older filter until it is asked again. A tile split for size keeps its holes in the quarters. A test checks, by planar area, that the tiles cover exactly the remainder and nothing else; the spherical km² measure is not additive when a polygon is cut along a parallel, so it cannot.
  - **Selection.** `overpassFilters()` in `scripts/extract-filter.mjs` writes the extract filter in Overpass QL, one key filter per object type and one per key tested by value: 23 filters. A test checks on a corpus built from the expressions that it selects exactly what the osmium filter selects.
  - **Requests** (`scripts/acquire-gap-tiles.mjs`, job `gaps` of `osm-extract.yml`). One `[out:xml]` request per tile, with `(.g;.g >>;)` for complete downward recursion, including nested relation members and their descendants, and `out meta`, 10 s apart and never in parallel, at most 400 requests and a 1 GB consumed-body budget per run. Body chunks count as they arrive, including failed reads; reaching the byte limit cancels the stream without retrying. The final transport chunk can cross the limit and is counted in full. A tile is split into quarters only when Overpass says the query itself ran out of time or memory. A busy or unreachable server is asked again after 2, 5 and 10 minutes (or its Retry-After), then the tile keeps its copy.
    **Instances.** Overpass-api.de first. When it does not answer 2 tiles in a row, the next tiles go to the next instance on the list, overpass.private.coffee (its operator and terms are in [external services](external-services.md)); the run stops only when every instance has failed that way. Never two at once, and the run's budget is shared. Each tile records the instance that answered it (`url`). `OVERPASS_URLS` (comma-separated, HTTPS only) replaces the list. Added after connections from the runners to overpass-api.de timed out for hours on 2026-11-09 and 11-10.
    **Waiting for an answer.** Each request may take up to its 6-minute limit. Node's fetch would otherwise stop waiting for the response headers after 300 s (undici's default), which cut off a busy instance on 2026-11-11. Requests carry an `Agent` from the `undici` package (8.11.2) with its headers and body timeouts at the request's limit; Node's fetch accepts it only from the undici major version Node bundles, so on a Node whose bundled undici differs, requests keep the default and the run prints a warning.
    Run limits: tiles without a working copy are asked first, then those made with an older filter or gap query, then the oldest, so a run cut short does not leave the same tiles behind each time. Two tiles in a row that got no answer to any of their requests (4 each, over about 17 minutes) stop the run: the server is down, not busy, and the remaining tiles keep their copies. The job's time budget (`GAP_TIME_BUDGET_MINUTES`, 170 of the job's 180 minutes) ends the run with its outputs and its `OVERPASS_USAGE` line written: no request starts unless its whole 6-minute timeout fits, and a retry that no longer fits ends the run. Each tile and each failed request is logged with its time, and a request that got no answer records the reason fetch gave (for example `UND_ERR_SOCKET: other side closed`).
    Header-time pauses and HTTP retry backoffs share the calendar-validated Retry-After parser. Malformed dates keep the ordinary backoff; valid RFC850 and asctime dates retain their intended UTC delay. A run keeps its request and byte limits and stops on an excessive pause.
  - **Working copies.** Each tile is stored like a region, as `gap/<tile box>` in the index, with its own filter hash (`overpass:…`), so it is never compared with a Geofabrik region. A tile never fetched is listed in `missing`, never taken for complete. A run without gap tiles keeps the stored ones.
  - **Selected Geofabrik regions.** Set `region_ids` to exact comma-separated plan IDs, for example `south-america,australia-oceania`. The run still validates the full geographical plan but acquires only those regions and makes no gap-tile requests to Overpass. It requires working copies for the unchanged set of planned regions, preserves all other working copies and their boundaries, and rejects use with `gaps_only`. Use the full run when plan membership changes.
  - **Gap tiles alone.** A run started with `gaps_only` downloads no region. It plans the regions (the Geofabrik index, Natural Earth land from GitHub, and one HEAD per region looked at), then fetches and publishes the gap tiles; every region keeps its working copy. Use it to fill tiles a run left without a file, without downloading the world again.
  - **Weekly pass.** The monthly schedule fetches Geofabrik regions only. The Overpass scheduler starts a full `gaps_only` pass every Wednesday from 03:00 UTC, in sequence with its other datasets. A builder change can also make a full pass due. A successful manual pass without `region_ids` counts. A regional refresh and a targeted retry leave that weekly clock alone.
  - **Partial pass.** The publisher records which tiles were accepted with data, accepted empty, failed, skipped or rejected. The `gapRefresh` record in the working-copy index names both the full pass and the latest pass. Its pending list includes a tile with a retained file if the refresh missed it. A failed request keeps its previous boundary, timestamp and filter, or stays in `missing` if it never had a copy. An assembly report and each published extract's `source.json` carry the outcomes and retained dates. Coverage still depends on actual files and filters. The oldest input still sets the extract's OSM timestamp.
  - **Recovery.** On a scheduled turn at least six hours after a partial publication, the scheduler checks the latest main dispatch that could have fetched gaps. It queues a retry only for that publication, after any recorded provider pause. It uses the regular serial queue and its existing limits. A gap pass with accepted outputs counts even if separate regional work failed. The retry takes unfinished tiles plus any new or changed selections from the current plan. A superseded retry fails before making a tile request. If a retry makes no progress, it publishes no replacement and the scheduler waits for the regular full refresh. A partial retry that did publish progress can get another turn for the remaining work. Missing run history cannot authorize extra requests.
  - **Outages and rollout.** A `gaps_only` run that fetched nothing fails and publishes no index. A missed full pass remains due. GitHub does not emit a `workflow_run` event for a run started with another workflow's `GITHUB_TOKEN`. After publication that run therefore starts `extract-rollout.yml` with its run ID. A person-started run uses the usual `workflow_run` event.
- **Assembly** (`scripts/assemble-extracts.mjs`; **Assemble Geofabrik region extracts**, `osm-assemble.yml`, run by hand) makes one OSM file from the working copies, whatever their dates. It reads only our own release. No dataset reads the result yet.
  - **Deleted in a newer region.** A newer region R and an older region Q may overlap, and both may have been filtered the same way. Then an object of Q lying wholly inside R's polygon would be in R's file if it still existed with those tags; when it is not, it is removed from Q. A node that a remaining way of Q still uses is kept. An object reaching outside R stays until its own region refreshes. Regions made with different filters, or a newer region without a polygon, are not compared, and the report lists them. The nodes inside the polygon come from `osmium extract` with the `simple` strategy, the ways and relations using them from `complete_ways`.
  - **The highest version wins.** `osmium merge` keeps one copy of each version; `osmium time-filter` keeps the newest. The region files keep each object's version and timestamp (checked on the first stored files).
  - **Missing references.** `osmium check-refs` counts ways whose nodes are missing. They are reported, not dropped.
  - **Report:** `<output>.json` holds the object counts, size, deletions per region, the pairs compared and skipped, the missing references and the time.

## Data source per dataset

The site takes each dataset from one branch (`site.yml`, step "Choose each dataset's source", `scripts/data-source.mjs`; #330 step 8). There are two possible sources:

- its **Overpass** build: `rail-data`, `traction-data`, `axle-data`, `street-data`, `station-points-data`, `crossing-data`, `conveying-data`, `aerialway-data`, `heritage-data`, `branch-data` or `service-data`;
- its **extract** build from the Geofabrik working copies: `<dataset>-extract-data`, where the dataset is one of `lifecycle`, `traction`, `axle-load`, `street-running`, `station-points`, `crossings`, `conveying`, `aerialways`, `heritage`, `branch-lines` or `service-routes`.

`mainline-data` is already built from Geofabrik extracts and is not switched.

How the choice is made:

- **The setting.** `scripts/data-sources.json` names every dataset with `"overpass"` or `"extract"`. A switch is a reviewed pull request that changes one entry, so the pull request's own `site.yml` run builds and checks the site on the new branch, browser checks included, before anything deploys. Reverting the commit switches back. A file that does not name every dataset, or names one or a source the script does not know, fails the build, and the last deployment stays.
- **Emergency override.** The repository variable `DATA_SOURCES`, a JSON object for some datasets (for example `{"heritage":"overpass"}`), overrides the file for the datasets it names, so a dataset can go back to Overpass without a commit. Unset, it changes nothing. The step summary says for each dataset whether its setting came from the file or the variable; remove the variable once the file says the same.
- **The extract build must say it is complete.** A dataset set to `extract` takes its extract branch only when the branch exists and its `source.json` is `{"schema":1, "dataset":"<dataset>", "source":"extract", "complete":true, "osmTimestamp":"<ISO time>"}`.
- **Fallback.** Otherwise the dataset takes its Overpass branch: when the branch is missing, the lookup fails, or `source.json` is missing or wrong. The step summary names each dataset's branch, and each fallback with its reason.
- **Format.** Both builds publish the same format, and the staging step's own checks apply to whichever branch is chosen. An extract branch that says it is complete but fails those checks stops the deploy, and the last deployment stays. Checking each dataset's content before switching comes with its extract builder.
- **The Overpass workflows stay runnable** (`workflow_dispatch`) with their stores, so the fallback always has data to catch up from.

**Extract builds so far.**

**Branch and metro lines.** `osm-assemble.yml` builds them from the assembled extract with `scripts/build-extract-branch-lines.mjs` and, on `main`, publishes them to `branch-lines-extract-data`.
- **Elements.** `scripts/extract-elements.mjs` reads the extract in the shape of an Overpass answer: ways with nodes, geometry and bounds, and relations with members. A test checks this field for field against real Overpass answers.
- **Same conversion as the Overpass build.** The selection (`isBranchWay`), the conversion and the writer (`branch-lines-files.mjs`) are the same, so the same lines give byte-identical tiles. Only the table's `stage` differs: it is `extract`, because the world is built at once rather than in region stages.
- **Memory.** The reader rejects a way on its tags before making its geometry, and each kept way becomes its line at once. It hands over each kept element as a copy: strings parsed from a line can be slices of the whole chunk of osmium's output, which a kept tag would otherwise hold. On germany (23,881 lines) the table holds 17 MB (146 MB before the copy) and the build peaks at 226 MB (763 MB when every way was held first, 392 MB before the copy), with the same files. The step keeps a 6 GB heap; the world's run in that heap took about 2 minutes.
- **Complete assemblies only.** The build refuses an assembly whose report lists missing way nodes.
- **Whole world, or not complete.** The assembly report carries the index's regions and gap tiles that have no file (`missingRegions`), and those whose file was made with a filter, or gap query, other than the current one (`olderFilter`, judged by the assembling code, not by the index's own list). When either list is not empty, or the report does not say, the build is still published for comparison, but its `source.json` says `complete: false`, so the site's switch keeps the Overpass build.
- **Dates.** The manifest is dated by the oldest region it was built from (`oldestSource`).
- **Not used yet.** The site keeps the Overpass build until `scripts/data-sources.json` selects `branch-lines`, which is a separate decision after the two builds have been compared.

**Urban rail services.** The same workflow then builds them with `scripts/build-extract-service-routes.mjs` and, on `main`, publishes them to `service-routes-extract-data`. The branch lines are published first, so a failed service build does not hold them back.
- **Candidates and selected lines.** Both sources use `isServiceCandidate`, track membership, `tableBuilder` and `service-routes-files.mjs`. The extract considers candidate pairs across the assembled regions. An incremental copy can lack one direction or retain a different revision. Compare selected relations, drawable paths and dates separately. The serialized evidence also identifies the acquisition source and pass.
- **Two passes.** An OSM file lists ways before relations, so the first pass reads the route relations and the second only their member track ways. Each way's geometry evidence is made as it is read.
- **One stage.** The table's stage is `extract`; there is no state file, since each build starts from nothing.
- **Observed as of the oldest region.** Every element is observed as of the assembly's `oldestTimestamp`, the time every region vouches for.
  - An element edited after it (it came from a newer region) is not certified as of that time. Its geometry is still drawn, and it is listed under `waysWithUnknownProvenance` in the manifest, as an Overpass element newer than its answer would be.
  - The gap closes as the regions' dates come closer.
- **Memory.** On germany (51,419 track ways) the table is 188 MB and the peak 928 MB, while tiling. The step runs with a 6 GB heap; the Overpass build tiles a world table of about 275,000 ways within Node's default heap.
- **Selection and fallback.** The checked-in default selects the complete `service-routes-extract-data` branch. Pages and the timetable matcher honour the same setting and override. A missing or unusable completion marker selects the held `service-data` branch. Set `{"service-routes":"overpass"}` in the override for a deliberate rollback.
- **Limits.** Check both ends of the regional observation window. Completeness covers the requested extracts and gap tiles. Some member paths remain unresolved and individual ways or relations can predate their counterparts in the incremental copy. The map uses the available OSM geometry even without a timetable. A changed section loses its previous frequency until a matching publication supplies fresh evidence. A new timetable alone cannot add tracks.

**Station points.** Then `scripts/build-extract-station-points.mjs` builds them and, on `main`, publishes them to `station-points-extract-data`.
- **Same selection, records and tiles.** The selection is the Overpass query's: `railway=station|halt|tram_stop`, or `public_transport=station` with a rail mode. The kept elements (`stationElement`), the records (`stationRecords`) and the tiles (`stationOverviewData`) are the Overpass build's.
- **Current stations.** The raw candidate set includes future and former
  stops so later changes can reactivate them. In the absence of a direct
  active railway station, halt or tram stop, public transport mode flags
  alone cannot override a station-specific lifecycle declaration. This
  includes historical rail stops, old values such as `disused_halt`,
  `railway=dismantled`, and prefixes such as `construction:railway=station`
  and `razed:public_transport=station`. An inactive track, a proposed
  platform or a historic building alone cannot exclude an active stop.
  This filter is applied before making the active station overview and
  search source. The map may also use independent detailed tiles and
  external search results.

  For example, [Glassboro](https://www.openstreetmap.org/node/9884243024/history/3)
  includes both mode flags and `proposed:railway=station`. The
  [project FAQ](https://glassborocamdenline.com/frequently-asked-questions/)
  also identifies the proposed line. [Sayarlı](https://www.openstreetmap.org/node/130194636/history/10)
  has [disused station evidence](https://wiki.openstreetmap.org/wiki/Tag:disused:railway%3Dstation).
  These rules describe operating status as mapped. They do not verify
  service at every station.
- **Centres.** Overpass gives a way or relation its `out center`. `scripts/osm-centre.mjs` computes it the same way:
  - the middle of the bounding box of a way's nodes, or of a relation's node and way members (member relations have no effect, as the Overpass QL documentation says);
  - latitudes held as whole 1e-7 degrees offset by 91, the two edges averaged as doubles, printed to 7 decimals.
- **Checked against Overpass's own records.** The world assembled from the 2026-11-10 index was compared with the Overpass records of the 2026-10-11 to 11-02 cycle.
  - Every record at the same OSM version is identical: 181,074 nodes, 7,302 ways and 511 relations.
  - The exceptions are 28 ways and 2 relations with a node or member edited after Overpass answered.
  - A relation with only relation members has no centre, in Overpass too, and is not a record.
- **Two reads.** The first reads every tagged object for the stations. The station relations' node and way members are then cut out with `osmium getid --add-referenced`, and only that small file is read with its untagged nodes. The world took about 3 minutes locally.
- **Completeness, dates and use** are as above; the manifest carries the fields the site checks, with the assembly's regions as the completed ones. It is not used until `scripts/data-sources.json` selects `station-points`.

**Level crossings.** Then `scripts/build-extract-crossings.mjs` builds them and, on `main`, publishes them to `crossings-extract-data`.
- **Same table and files.** Both builders select explicit road and pedestrian crossing nodes. The former use `railway=level_crossing` or `railway=tram_level_crossing`. The latter use `railway=crossing` or `railway=tram_crossing`. This does not select a rail junction, stop or street-running track on its own. The `minor` flag delays display where at least one railway way passes through the node and every such way meets `MINOR_TRACKS`. A crossing without a shared way keeps its earlier visibility. Its track class is unknown.
  - An optional eighth column of `crossings.tsv.gz` preserves the two tram-specific values separately from the equipment JSON. The older road and foot classification stays in column four. An unreadable equipment field cannot change the crossing type. The manifest's `tramCrossings.road` and `tramCrossings.pedestrian` are subsets of its road and pedestrian totals. A manifest without that breakdown gives no assurance of coverage for those tags.
  - The seventh column of `crossings.tsv.gz` and the `track_link` property on individual features report shared-node evidence. The builder counts each group in `manifest.trackLinks`. An earlier table or tile without this field has unknown evidence. The combined overview dots carry no individual evidence.
  - A way qualifies when its `railway` value is `rail`, `narrow_gauge`, `light_rail`, `subway`, `tram`, `monorail`, `funicular`, `miniature` or `preserved` and it has none of `proposed=yes`, `construction=yes`, `disused=yes`, `abandoned=yes`, `razed=yes`, `demolished=yes` or `removed=yes`. A preserved track qualifies as track even when the operating status is unknown. A lifecycle prefix can describe a previous alignment. The test requires a shared node even when a nearby track has the same coordinates.
  - `track` means all shared railway ways qualify. `mixed` means only some qualify. `other` means railway ways share the node but none qualify. `unlinked` means no way carrying a plain `railway` key shares it. These values describe the mapping at the snapshot dates. Service, road access, elevation and whether a physical crossing remains need separate evidence.
  - The tags are the crossing tag keys with a value, written as Overpass's CSV writes them: a value holding a comma, a line break or a double quote is put in double quotes, its own quotes doubled (`escape_csv` in Overpass's `output_csv.cc`), and `parseRows` keeps those quotes. So the Overpass table stores `"km 18,145"`, and so does this one.
  - The world's region boxes end below 90° N and 180° E, so a crossing exactly there is in neither table.
  - Both builders write the table, tiles and index with `crossingFiles` (`scripts/crossing-data.mjs`).
- **One read.** An OSM file lists nodes before ways, so the crossings are known when the railway ways through them are read. Ways are read without geometry (`readElements` with `geometry: false`): only their node ids count, so a way through a node the extract lacks still counts. The world took about 3 minutes and 2.3 GB locally.
- **Checked against the Overpass table.** The world assembled from the 2026-11-10 index was compared with `crossing-data` of 2026-11-01, whose regions date from 2026-10-16 or 2026-11-01.
  - 1,227,458 of the 1,231,044 crossings in both are identical.
  - Every crossing only in the extract has a node edited after its region's time.
  - Every differing row but 16 has a node, or a railway way through it, edited after that time. In those 16 the extract has no railway way through the crossing. In 2 of them the ways lost their `railway` tag after that time; for the other 14, no way through the crossing is left in the extract at all.
- **Completeness, dates and use** are as above. It is not used until `scripts/data-sources.json` selects `crossings`.

**Railway signals, energy supplies and power methods (traction).** Then `scripts/build-extract-traction.mjs` builds the traction dataset and, on `main`, publishes it to `traction-extract-data`, in the `traction-data` layout, except that the power GeoJSON goes out as its gzip copies only (`power/*.geojson.gz`). The site reads only those, and `source.json` requires only those (`TRACTION_FILES`). The extract's expanded power methods are over GitHub's 100 MiB file limit as raw GeoJSON (107.27 MB on 2026-11-25). The publish step also names any file over that limit and stops before the push.
- **Signals** (`scripts/build-extract-signals.mjs`). The selection is `combinedSignalQuery`'s: `railway=signal` nodes without `railway:signal:direction`, and those with one that have `railway:signal:electricity` other than `no`.
  - `signals/` holds the features of `signalFeatures`, written with `signalFiles` (`scripts/signals-data.mjs`), which `build-signals.mjs` uses too.
  - `power/electricity-signals.*` holds the features of `electricitySignalsGeoJSON`, published by the same validated writer (`publishElectricitySignals`), with the source named. Its coverage is the world's 32 start regions, counted with their edges as an Overpass bounding box counts them.
- **Energy supplies** (`scripts/build-extract-power-facilities.mjs`). The selection is `powerFacilityQuery`'s, element by element: hinted power facilities and tanks, and railway supplies, each value matched as a whole semicolon-separated value, in any case, with POSIX space around it.
  - The elements are shaped as its `out body geom` answer gives them: a way with its geometry and bounds; a relation with its node members' positions, its way members' geometry, and the bounds of both. The relations' members are cut out with `osmium getid --add-referenced` and read in a second pass, as for station points.
  - `power/power-facilities.*` holds the features of `powerFacilitiesGeoJSON`, with `power/manifest.json` as `build-power-facilities.mjs` writes it (coverage: the eight 90° regions).
- **Power methods** (`scripts/build-extract-power-methods.mjs`). The selection is `powerMethodSelection`'s, element by element:
  - ways with an `electrified`, `propulsion` or `traction` means, under any lifecycle prefix;
  - anything tagged `railway=charging_station`;
  - chargers (`amenity=charging_station`, `man_made=charge_point`) that carry a railway hint: a rail mode, a railway track or supply value, or `usage` or `landuse` for railways.
  - Values are matched as for the energy supplies. Charging relations are shaped the same way (`shapeRelations`, shared).
  - `power/power-methods.*` and `power/methods-manifest.json` hold the features of `powerMethodsGeoJSON`, published by the same validated writer as the Overpass build (`publishPowerMethods`), with the source named. Its coverage is the 32 start regions.
- **Only from a complete assembly.** The electricity-signal, energy-supply and power-method manifests certify a whole world, so they are written only when the assembly covers every region and gap tile.
- **`source.json` from what is there.** It lists every file of `traction-data` that the output lacks, and is complete only when none is missing and the assembly is complete. With the power methods, a complete assembly gives every file, so `traction-extract-data` can be selected like the other extract branches.
- **Checked against `traction-data` of 2026-11-06.** The world assembled from the 2026-11-10 index was compared feature by feature. Signals took 91 s and 0.6 GB locally, power methods 150 s and 0.9 GB, energy supplies 143 s and 0.3 GB.
  - Signals: 23,929 identical; 6 differ, 101 only in the extract, 17 only in Overpass.
  - Electrification signals: 17,846 identical; 17 differ, 68 only in the extract.
  - Energy supplies: 17,044 of 17,108 identical; 63 differ, 26 only in the extract, 1 only in Overpass.
  - Power methods: 84,150 of 84,825 identical; 664 differ, 86 only in the extract, 11 only in Overpass. For 70 of the differences only a node of the way was edited after the box's time, the way itself earlier.
  - Every difference has the element, or one of its nodes, edited after the time of the Overpass box holding it, or (only in Overpass) an element the extract no longer holds.

**Escalators, moving walkways, elevators and aerialways.** Then `scripts/build-extract-conveying.mjs` builds both datasets and, on `main`, publishes them to `conveying-extract-data` and `aerialways-extract-data`, in the `conveying-data` and `aerialway-data` layouts.
- **One read of the ways.** The selections are `CONVEYING_QUERY`'s and `AERIALWAY_QUERY`'s, element by element:
  - ways with a `conveying` tag other than exactly `no`, or `highway=elevator`;
  - ways whose `aerialway` is exactly one of the subclasses of `AERIALWAY_KINDS`, case-sensitive, as Overpass matches the regular expression.
  - The elements are kept as `out tags geom` gives them (type, id, tags, geometry) and converted by `conveyingGeoJSON` and `aerialwaysGeoJSON`.
- **Same files.** Both Overpass builds and this one write with `writeLineSnapshot` (`scripts/conveying-files.mjs`): `elements.json.gz`, the ODbL GeoJSON, the tiles, `index.json` and `manifest.json`. `osmBase` in the manifest is the assembly's oldest region time, the date Help shows.
- **Floors and completeness.** From a complete assembly, fewer than 10,000 conveying features or 5,000 aerialways stop the run, as in the Overpass builds. Each `source.json` is complete only when the assembly is.
- **Checked against `conveying-data` of 2026-11-12 and `aerialway-data` of 2026-11-15.** The world assembled from the 2026-11-10 index took 82 s and 1.0 GB locally.
  - Conveying: 44,496 identical; 39 differ, 5 only in the extract, 69 only in Overpass.
  - Aerialways: 23,915 identical; 217 differ, 19 only in the extract, 14 only in Overpass.
  - Each difference was traced through the Overpass branch's own history. In all but one, the extract's feature, or its absence, is the one an earlier Overpass snapshot held, and the Overpass snapshot that changed it came after the region's time (2026-11-07 21:21 UTC; 2026-11-03 for the africa file).
  - The one exception is an aerialway way whose version in the extract (edited 2026-11-07 19:58) existed only between two Overpass snapshots.

**Street running.** Then `scripts/build-extract-street-running.mjs` builds it and, on `main`, publishes it to `street-running-extract-data`, in the `street-data` layout.
- **One read of the ways.** The selection is `STREET_QUERY`'s, element by element: ways with `embedded=yes` (exactly) or any `embedded_rails` value. The elements are kept as `out tags geom` gives them and converted by `streetFeatures`.
- **Same files.** The query, the conversion and the writer (`writeStreetSnapshot`) are in `scripts/street-running-files.mjs`, shared with `build-street-running.mjs`. `osmBase` in the manifest is the assembly's oldest region time.
- **Floor and completeness.** From a complete assembly, fewer than 100 features stop the run, as in the Overpass build. `source.json` is complete only when the assembly is.
- **Checked against `street-data` of 2026-11-15.** The world assembled from the 2026-11-10 index took 73 s and 0.3 GB locally: 15,707 identical; 274 differ, 32 only in the extract, 23 only in Overpass. Traced through the Overpass branch's history as above, every difference is a feature that an earlier Overpass snapshot held and a snapshot after the region's time changed.

**Historic areas (heritage).** Then `scripts/build-extract-heritage.mjs` builds them and, on `main`, publishes them to `heritage-extract-data`, in the `heritage-data` layout (bundles, `index.json`, `manifest.json`), without the Overpass build's per-region `elements/`.
- **Selection.** Both sources acquire ways and relations with `heritage` at any level, alongside historic sites and cultural protected areas. Only ways and relations of type `multipolygon` or `boundary` can supply an area. They must match `historic=archaeological_site|battlefield|district`, `protect_class=22` or a positive designation as described [below](#historic-area-snapshot).
- **Shapes.** As its `out geom` answer gives them: a way with its geometry; a relation with its member ways' geometry, read in a second pass from the members cut out with `osmium getid` (`shapeRelations`, as for the energy supplies). Converted by `heritageFeatures`.
- **Same files.** The Overpass build and this one write with `writeHeritageSnapshot` (`scripts/heritage-files.mjs`). The manifest's coverage is the world's 45-degree regions, each with the assembly's oldest time and the areas an Overpass box there would hold; `oldestSource` is the date Help shows.
- **Completeness.** From a complete assembly, an empty world stops the run, as in the Overpass build. `source.json` is complete only when the assembly is.

**Axle load.** Then `scripts/build-extract-axle-load.mjs` builds the lookup and, on `main`, publishes it to `axle-load-extract-data`, in the `axle-data` layout (`axle-load.json`), with `manifest.json` and `source.json`.
- The base selection matches `build-axle-load-list.mjs`. It takes railway ways with `railway` exactly one of `AXLE_RAILWAYS` and any `axle_load`, `maxaxleload` or `railway:track_class`. The values are trimmed, as the Overpass CSV rows are. Keep the highway field on the same row as each legal limit so a shared way can be distinguished from a railway-only way. See [axle-load interpretation](axle-load.md).
- The shared axle and loading-gauge selection includes rail, narrow gauge, light rail, subway, monorail, funicular, tram, miniature and legacy preserved track. A tram stop or platform alone does not qualify. A declared capacity or gauge is evidence on the mapped way. It cannot establish present service, usable clearance or permission to operate. Older releases may omit the last three modes.
- The Overpass job reuses a validated axle part only for the same query text and column count. The 28-day interval still applies to a complete axle snapshot. On the next eligible acquisition, a changed track selection refreshes each part, including Finnish membership. The previous complete snapshot remains available during a provider pause.
- Both builds use `axleLookup` (`scripts/axle-load-lookup.mjs`) for those fields. `updated` is the assembly's oldest region time.
- The extract also includes `observations` inside that file. On the same railway types it preserves qualified and alternative fields containing a complete `axle_load`, `axle:load`, `axle_weight`, `maxaxleload`, `track_class`, `track:class` or `route_availability` component. Each record links the way ID to its OSM version and exact key/value pairs, even on ways without base fields. In the manifest `ways` counts base records, `additionalFields` counts ways in this supplementary list and `supplementalOnly` counts its ways outside the base list. Only base records count toward the publication minimum. The two lists share the same download and generation.
- **Finland.** Overpass marks a way with a track class Finnish when it lies in Finland's `admin_level=2` area. The extract has no boundaries, so this build uses the region plan's `finland` polygon (Geofabrik's, from the index the run assembled) and marks a way with a node inside it. Geofabrik's polygon reaches a little beyond the border. Without that polygon in the index, the run stops.
- **Floor and completeness.** From a complete assembly, fewer than 100,000 ways stop the run (the Overpass lookup had 425,848 on 2026-11-07). `source.json` is complete only when the assembly is.
- **Checked against `axle-data` of 2026-11-07.** The world assembled from the 2026-11-10 index took 105 s and 0.35 GB locally: 425,841 ways identical, none different, and the same 8,278 Finnish ways. 30 are only in the extract, all new ways whose versions date from 2026-11-07 04:18 to 19:42, after the Overpass lookup (00:44). 7 are only in Overpass: old way ids that the assembly no longer holds as `railway` ways.

**Planned, construction and former railways (lifecycle).** Then `scripts/build-extract-lifecycle.mjs` builds them, `scripts/pack-snapshot.py` packs the tiles, and, on `main`, the result is published to `lifecycle-extract-data`, in the `rail-data` layout (`manifest.json`, `loading-gauge.json`, and the archive and table in 80 MB parts).

Both lifecycle builders use `waySpeed` for the same shared-way limit
rules as the Atlas mainline and branch tiles. Keep the highway and
speed fields from the same OSM way together through selection, grouping
and tiling. A state remains eligible even if the only speed belongs to a
road. See [shared alignment handling](rendering.md).

The same pass builds `speed-tags/0.json.gz` through `speed-tags/63.json.gz`
from versioned track ways before lifecycle or geometry filtering.
The shared `TRACKS` inventory includes miniature and preserved railways.
An entry with no speed keys records a track in the input without a mapped
limit. Older snapshots may have no row for a miniature railway.
Retain the seven `stage=yes` flags and each nonblank `stage:railway` value
independently. Earlier dictionaries lack the prefixed fields. Site assembly
collects positive observations into the optional `lifecycle` list in
`shared-speeds.json.gz`, alongside its existing shared road list. Rebuild
both from the same partitions. Neither a missing way nor an absent list
establishes an operating railway.
`manifest.json` records the partition and way counts under `speedTags`.
Each JSON partition identifies its extract index, coverage and source dates.
The triples are positive way ID differences, OSM versions and zero-based
indexes into a dictionary of tag pairs. Select the file by way ID modulo 64.
Atlas distributes these files with the site under ODbL 1.0, © OpenStreetMap
contributors via Geofabrik and the assembly's Overpass gap coverage.
Older releases and the separate Overpass lifecycle branch can omit them.
Keep them with their original snapshot. The [Max speed contract](rendering.md)
describes the limits of this comparison with the line layer.

The `control-tags` directory uses the same partitioning. `controlTags`
in the manifest counts the versioned records and the subset with
recognized tags. The same nine track modes as the speed selection and
accepted lifecycle ways are eligible. Record a flagged track once,
including an ambiguous stage where the flags disagree. Each record starts
with the snapshot stage. The remaining key/value pairs are original OSM
observations. The field groups in `styles/control-tags.mjs` cover protection,
operating methods, automatic operation and supporting context. Preserve
prefixes and qualifications. Keep unprefixed train control declarations
and `lzb` observations separate. The radio network is supporting context
only. Record ambiguous local railway keys without expanding them or
inferring the equipment in use. A control key on a signal box alone cannot
describe an adjacent track. The files are optional on older releases
and the separate Overpass source. Publish all 64 from one snapshot.

The extract also writes `stage-gauges/0.json.gz` through
`stage-gauges/63.json.gz` for every way accepted by the lifecycle
builder, before line simplification. This table uses the same ID
partitioning and version checks. The first pair gives the Atlas stage.
Subsequent pairs preserve all original keys containing a complete
`gauge`, `loading_gauge` or `structure_gauge` component and their
values, including dates and source notes. The table carries no geometry.
Check the independent `stageGauges` counts in the manifest against the
selected lifecycle ways. Copy the parts from this snapshot together.
Older releases and the Overpass fallback can lack this table. The same
OpenStreetMap attribution and ODbL terms apply.

The optional `capacities` section adds axle-load, maximum-load, class and
qualification tags on those same stage ways. Each record carries the way
ID, matching OSM version and unique original key/value pairs. A missing
section means the producer did not report this evidence. A valid section
without an entry for a covered way means the way lacked those keys.
Validate these rows before publication. The gauge dictionary and the
4 MiB compressed and decoded limits per part are unchanged.

An explicit whole-way `yes` for a lifecycle state excludes a track from
the current axle and loading-gauge lists, even if its primary railway tag
still describes a track. A prefix alone may describe the old alignment
of a reopened line. A conflict can prevent assigning a single stage.

- The extract and new regional queries select ways with a lifecycle state in `railway`, a track type in `<state>:railway`, or a supported railway type with `<state>=yes`. The [lifecycle projection](#railway-lifecycle-snapshot) resolves these candidates. Each way is converted by `toGeoJSON` as it is read to bound memory.
- **Same files.** Both builds write with `writeLifecycleSnapshot` and check the 남부내륙선 regression with `lifecycleRegression` (`scripts/lifecycle-files.mjs`). The manifest's one part is the world at the assembly's oldest region time; `oldestSource` is the date Help shows.
- **Loading-gauge list.** The same read uses the track modes and exact way filter of the axle-load lookup. A trimmed `loading_gauge` goes into the original profile stream. Local references, dimensions and combined-traffic codes can occur by themselves. Encode them in a separate optional `qualifiers` stream keyed by way ID. The manifest reports the two counts separately, with overlap. See [loading-gauge evidence](loading-gauges.md#way-tags) for the fields, inspection limits and a comparison of both builders. Checked against `rail-data` of 2026-11-17: 209,274 of 209,675 ways identical; 400 only in the extract, all edited from 2026-10-30 on (the Overpass list is older); 1 differs, edited on 2026-11-03; of the 16 only in Overpass, 15 are no longer in the assembly and one became `razed:railway` on 2026-11-01.
- **Polar caps.** `rail-data` also carries the polar caps (`polar/`), which this build does not make: their OpenStreetMap features (water, ice shelves, runways, places and Carto detail beyond 85°) are outside the extract filter, and widening it for them would add most of each region's data. So the assembly takes them unchanged from the newest `rail-data` (`snapshot.yml`'s `build-polar.mjs`) and publishes them with the rest. The manifest names them (`polar`: `from`, the `rail-data` `commit`, the number of `files` checked, and when they were `copied`). Every file the two caps' indexes need must be there and nonempty, or the build stops and writes no `source.json`: both indexes, each cap's relief and features, every contour band's and Carto tile the index lists, and the depth and satellite images when the index describes them (the satellite image is optional in `build-polar.mjs`, and must match the SHA-256 in its index). With them, `source.json` is complete when the assembly covers the world. Without them (no `rail-data`, or no caps on it), it stays not complete and lists them under `missing`, and the site keeps `rail-data`. They stay Overpass data. `snapshot.yml` renews them on `rail-data` every four weeks, but this copy changes only when the next extract assembly publishes `lifecycle-extract-data`; until then it keeps the caps of the commit its manifest names.
- **Checked against `rail-data` of 2026-11-17** (parts from 2026-09-22 to 2026-11-10). The world assembled from the 2026-11-10 index took 191 s and 5.9 GB locally (with the loading-gauge list): 753,645 of 776,329 ways identical. The rest were traced with the assembly's own edit times: a way or one of its nodes edited after the Overpass part that holds it, or an Overpass part newer than the region file. The 2,158 ways only in Overpass that the assembly no longer holds as railway objects lie in parts older than the region files, except 37 in parts newer than them, 35 of which have ids above the extract's highest.

**Fallback drill.** It shows that a dataset set to `extract` falls back to its Overpass branch and that the site still builds, without breaking any extract branch.
1. Run `site.yml` by hand with the `drill` input, a JSON list of datasets set to `extract` in `scripts/data-sources.json` (or by the variable), for example `["street-running"]`. Before the first dataset is switched, run it on a branch whose `scripts/data-sources.json` sets that dataset to `extract`; only `main` deploys.
2. The step summary must show each drilled dataset on its Overpass branch with the reason `fell back: drill: …`, and the build and browser checks must pass. On `main`, the deploy must pass with that dataset's Overpass data.
3. Nothing needs undoing: the input applies to that run only. A drill on a dataset not set to `extract`, or on an unknown one, stops the run, because it would show nothing.
4. Record the run on #330.

**From assembly to the live site.** The oldest OSM date still describes freshness; it is not used as a change detector. Complete selected extract branches bind the sorted region digests, regional timestamps and boundaries, builder, and independently copied polar files. A rebuild with the same inputs is not a new generation. After normal Pages staging, the live-byte and browser checks must pass before the deployment writes a receipt in the `deploy` job. Assembly compares with the newest publication attempt; a newer unverified or ordinary deployment makes the receipt unknown rather than allowing an older verified generation to suppress recovery. A verified generation must account for each exact extract commit that was actually staged. If assembly or deployment failed after updating data refs, invoke `osm-assemble.yml` on `main` with `pages_only=true` to check and resend the held generation without running osmium or redownloading the inputs. First inspect any already-running Pages attempt. A full ordinary scheduled refresh still needs end-to-end verification. The Overpass fallback, polar source and refresh cadence are unchanged.

## Railway lifecycle snapshot

The regional writer visits each tile once in depth-first order. It releases
the rendered geometry after encoding and keeps source paths available for
subdivision until the last child. This bounds the retained tile geometry
during the worldwide build. The source collection, zooms, buffers, detail
recovery and publication checks stay unchanged.

Atlas distinguishes a historical prefix on a reopened railway from a
positive state flag on the way itself. For the nine supported railway
types, a single explicit lifecycle flag such as `construction=yes` or
`demolished=yes` moves the track out of the operating branch and metro
projection. The lifecycle layer keeps the track type, state and geometry.
If flags compete, a prefixed railway type differs or the flag could describe
a shared highway, Atlas withholds the way from both projections. When flags
occur, the extract manifest reports `extract.flaggedTracks` and the subset
`extract.ambiguousFlags`. Neither count verifies the actual operating date.

The alignment reader also accepts direct railway values of `dismantled`,
`destroyed`, `historic` and `planned`, and those prefixes or `was:` with a
specific track type in the railway key. The ordinary railway rules have
priority. An active primary track with a historical prefix stays active
unless independent flag evidence says otherwise. A plan uses the proposal
class, the other alternatives use the former class, and the tile retains
the literal evidence in `lifecycle_source`. Station or platform subtypes,
building outlines and contradictory modes cannot establish a new alignment.
Some ways put another lifecycle state, `yes` or `railway` where a
mode would normally appear. For the additional untyped candidates,
look for a directly linked track type, positive gauge in millimetres,
positive track count, track reference or a railway service role such
as a siding. A road service label alone cannot qualify. A different
stage's unconnected type, a name, owner or operator alone is insufficient.
Two distinct former states give a `former` observation. A conflicting
plan, construction or current use cannot supply that stage. The literal
chain stays in `lifecycle_source`. The classifier never uses gauge to
infer the mode.

A literal asterisk in `<state>:railway` leaves the mode unspecified.
Apply the same independent track evidence and facility checks to these
ways, even when they have no primary railway value. A track reference
of `*` cannot supply that evidence. For example, a siding can qualify
while an unlabelled outline that touches it remains unclassified. When
the way itself gives a former stage and a different former prefix has a
placeholder, keep the explicit stage and show both tags. A conflicting
plan or positive flag cannot establish a single state. A historical
prefix alone has no effect on a reopened track.

Only new full regional responses gain the literal equality selectors.
An incremental update keeps the cached full response's exact query.
The extract selection already retains lifecycle prefixes.

The exclusion of non-track objects also applies to the original lifecycle
states and flags. The converter checks station, platform, turntable and
area tags, including on open platform edges. It checks bridge and former
building footprints for ring closure. A closed way alone does not prove
an area. An open bridge span or a line that once had a different use can
still carry an alignment. Other layers keep their own facility records.
The same selection feeds the stage-specific gauge, axle, control and owner
records. Older applications validate every entry in the main dictionary.
An optional `former` section therefore has its own count, dictionary,
delta-coded IDs and, for gauges, capacity records. Its IDs must be disjoint
from the main section. The manifest way total includes both counts. An old
application can still read the original observations. The extract already
keeps primary and prefixed railway keys.
Applications and older downloads without these observations can differ.

Full regional downloads and the extract include these flag selectors.
The regional selectors cover rail, narrow gauge, light rail, subway, tram,
monorail, funicular, miniature and preserved ways. Older Overpass selections
keep their exact queries for incremental updates. The oldest lacks flag
selectors and the first two omit miniature and preserved types. Even the
earlier nine-mode query lacks the alternative alignment selectors. Only a
full refresh can discover unchanged ways outside a cached selection.
The regional layer hands off to the detailed provider at zoom 12. That
provider may use different observations or lifecycle rules.

Both snapshot builders visit finer tiles even if simplification removes
all lines from a coarser tile. A short section can first appear at a
higher zoom. At zoom 10 the builders check each path against the usual
4,096-unit tile grid and the 8,192-unit grid used internally by MapLibre.
Only paths that collapse to one point on the usual grid and retain distinct
vertices on the finer one enter a supplemental index. Both indexes have
the same geographic buffer. A tile with extra paths uses MVT v2 and
extent 8,192. Doubling its original integer coordinates preserves all
existing positions, including those that would coincide if rounded again.
The publication check accepts that extent only at zoom 10.

When any input path collapses on the usual grid, the snapshot manifest
includes `regionalPrecision`. It counts paths recovered on the fine grid
(`finePaths`) and paths that collapse on both (`collapsedPaths`). These
are path counts before clipping, so tile copies do not inflate them. A way
split around a missing node can contribute several paths. Older manifests
without this field do not certify full coverage. The GeoJSON source retains
the original coordinates, including paths too short to draw on either grid.

The maintenance build (`.github/workflows/snapshot.yml`) extracts disjoint world regions sequentially, subdivides dense regions when necessary, deduplicates OSM way IDs, retains name translations, and produces a PMTiles archive plus an ODbL GeoJSON database. It refuses to publish an incomplete extraction and checks the north–south extent of 남부내륙선.

The manifest records each region’s OSM timestamp and feature count. The `rail-data` branch stores the published files; ordinary site builds unpack the archive into compressed static vector tiles without rerunning extraction. A compact tile index skips empty areas. This avoids GitHub Pages’ unreliable compressed archive range responses; the browser decodes whole tile files instead.

The raw Overpass responses are kept in the `overpass-cache` release (the Actions cache expires after a week unused), so a rebuild after a change to `scripts/lifecycle.mjs` needs no Overpass queries. Failed region builds also save their completed updates, change log and `.previous` recovery files there, but only if the prior release was successfully downloaded and merged. A failed or corrupt restore cannot authorize replacing that archive with a partial cache. A complete worldwide assembly can create the first archive. Cancelled jobs leave the durable archive unchanged because a cache write may have been interrupted. Each run attempt also has its own immutable Actions cache key, so retrying a failed job can preserve additional progress. These recovery archives are not published map snapshots: complete assembly and validation still gate `rail-data` and deployment. This changes no provider request, query, source, retry or acquisition schedule.

A run on Monday and Friday, started from 03:23 UTC by the scheduler above (night across Europe, where most users of the public Overpass server are), brings every cached region response up to date with only its changes since its own database time: an Overpass augmented diff of the region's query, and the difference when the query changed (`updateElements` in `scripts/overpass-adiff.mjs`). Unlike the earlier `changed` filter, augmented diffs also report ways deleted from OSM or no longer tagged as planned, construction or former, and a way whose nodes moved, so a line that opens or is deleted disappears from the snapshot within a few days, and no region is re-downloaded on a timer. A region Overpass does not answer keeps its data and catches up next run. A region whose changes cannot be used (over the time limit, unreadable, removing over 5% of its ways) is downloaded in full by that run's region steps. Each region file records its query. Files cached before that were all made by the current query, which has not changed since the cache began on 2026-09-22. Each region update also logs its changes with their time (`delta.json`, `recordChanges` in `scripts/snapshot-delta.mjs`): a way shared with a region whose update failed takes the logged state wherever it is newer than that region's copy, deletions included, and an entry is pruned once every region is newer.

A region downloaded in full is split into its quarters, and the split remembered (`.split`), only when Overpass reports an executed-query time or memory limit, in a JSON remark or an HTTP 5xx body. A network failure, HTTP 429, 503 or a busy gateway leaves it whole: after three attempts the run stops and the next run asks for it again, so an outage never leaves the world in more pieces. Every request, full or for a cached region's changes, also waits out a `Retry-After` from Overpass's previous answer (seconds or an HTTP date, on elapsed time) when it is longer than the 15-second, 60-second or 5-second interval. The wait's end is saved for the run's later region steps (`provider-pause-<run>.json` in `.snapshot-cache`, left out of the `overpass-cache` release and of the refresh), so the next step does not ask before it either. A wait over 15 minutes, the limit the polar step in the same job uses, is not waited out: nothing more is sent to Overpass in this run while that much of it remains, and every region keeps its data for the next run.

The fallback loading-gauge query in `scripts/build-loading-gauge-list.mjs` takes the same union as the extract. It requests comma-delimited CSV with a final count and checks the fields and unique way IDs before replacing the cache. A legacy two-column cache can still supply the original profile colours at zoom 0–6. Its supplementary tags are unavailable.

A run is about 40 queries and 10 MB, within the Overpass API wiki's guidance for regular applications (under 100 queries and 10 MB a day); a region file larger than 5 MB still goes whole, so an occasional run is larger. Map visitors never query Overpass.

Each run publishes the snapshot and redeploys the site; the manifest records each region's OSM date and the time changes were applied up to. `rail-data` is replaced by a single commit on each publish, so the repository keeps only the current snapshot.

For faster global refreshes, use planet/regional dumps or your own Overpass instance rather than querying public servers more often.

## Polar caps

Web Mercator tiles, which every map source here uses, end at 85.05° N and S; on the globe the two caps beyond (about 550 km from each pole to the edge) are drawn from data prepared in a polar projection (`scripts/build-polar.mjs`, published with the railway snapshot): water, ice shelves, runways and place names from OpenStreetMap, and relief shading and contours from NOAA ETOPO 2022 (60 arc-second).

Atlas Map and Carto use the finer contour bands: 100 m land / 20 m seabed from equatorial zoom 9, and 50 m / 10 m from zoom 11 (with corresponding independent feet-based intervals). The 2×2 and 4×4 tiles are requested only where viewed. Satellite and Hybrid use the existing polar water, ice shelves, depth and relief as a shaded cartographic fallback beyond the imagery boundary; these colours are derived terrain, not satellite photography. Hybrid draws the same live-style vector overlays as Atlas Map. Its polar overlay visibility evaluates the production Map policy against current user settings separately from Hybrid's intentional hiding of ordinary Mercator basemap layers; transport and relief toggles still apply, as do the authored zoom ranges and paint. Map, Carto and Hybrid load the existing static 4×4 OSM detail tiles from equatorial ground zoom 10. Carto draws building footprints from ground zoom 13. Atlas Map uses the ordinary camera zoom for paint, layer min/max zoom, layout visibility and contour filters; ground zoom selects only its polar assets. It samples the current authored paint and layer order for airport areas, buildings/outlines, runways/taxiways, contours and waterways; roads and paths follow the live transportation layers. Detailed facility labels appear from ground zoom 12 when place labels are visible. Contour draw ranges retain each elevation and minor/major classification, evaluating depth-dependent opacity from the live style, including its feet-to-metres conversion. The four contour GPU meshes and existing off-view byte/count budgets remain unchanged. Switching to Satellite or leaving both caps cancels pending detail requests and releases detailed meshes. With relief enabled, Satellite draws only the existing coarse seabed contours and Antarctic positive-elevation surface contours at 0.25 opacity; labels and OSM detail remain with the other backgrounds. Antarctic surface contours describe the ETOPO surface, including ice, rather than ice thickness or subglacial bedrock. Metre-precision detail encoding preserves small station buildings.

Optional `${cap}-satellite.jpg` assets come from NASA GIBS Blue Marble's
historical 2004 composite, with the product/source, EPSG projection, SHA-256
and image extent recorded in each cap index. The builder requests 1024-square
WMS images in EPSG:3413 (north) and EPSG:3031 (south), over ±1,048,576 m.
The viewer maps its existing polar grid into that WGS84 stereographic image.
A missing/invalid image keeps the shaded cartographic fallback and does not
prevent terrain publication. Satellite imagery is sampled only when selected;
its optional index entry preserves compatibility with previous snapshots.
The 1024-pixel image covers about 2,097 km: it adds no local survey detail.
Water-depth shading and mapped ice shelves remain separate cartographic
layers over the image. The immutable composite is reused from the builder's
cache; visitors fetch only the project's published image, never NASA directly
for the cap asset. The separate Web Mercator fallback uses NASA at runtime.

These are the existing caps **beyond 85.05°**, not replacement tiles for the entire Arctic or Antarctic. Restoring isoline density does not increase DEM resolution: ETOPO's **surface** product is still sampled on a 1.5 km polar grid. This includes the ice surface in ice-covered terrain and seabed at negative elevations; it must not be described as subglacial bedrock or a detailed local survey. Each index records the source/product/grid metadata. Separate ice/bedrock terrain products require the terrain-source work described elsewhere.

The lifecycle workflow still prepares these assets on its regular schedule and on maintenance changes to `main`. Its manual fallback remains available. The independent [polar pilot](../.github/workflows/polar-caps.yml) runs only through an explicit `polar` selection in the serialized OSM scheduler. Keep the existing lifecycle path until a fresh independent publication, fallback and deployed OSM bytes for both poles have been verified.

Both use `scripts/build-polar.mjs`. Each of two cap responses and eight Carto sectors must have a valid UTC `osm3s.timestamp_osm_base` less than `POLAR_OSM_MAX_AGE_DAYS` old (default 28 days). Cache file dates never establish OSM freshness. The independent pilot also checks each response against the matching source date in the pinned data commit's `Polar-OSM-Inputs` trailer. The original seed has unknown source dates. Invalid, partial, future, expired or regressing cache entries require a validated replacement. A download that predates its published sector also fails, even if the overall oldest timestamp would advance. Failure retains the prior complete pair. Elevation and imagery keep their separate cache policies.

For a staged collector release, include `[hold-pages]` in the merge commit message on `main`. GitHub still runs validation and browser checks. Only that push's Pages deployment is held. Use the scheduler's explicit `polar` selection after the merge. A validated change on `polar-data` starts its own Pages run with the exact generation. The hold does not affect scheduled maintenance, later pushes or manual runs.

The pilot pins and checks the current `polar-data` pair first. If both the Actions cache and legacy archive are unavailable, the metered clean build uses up to ten Overpass queries and two NOAA reads, at most four attempts each, with both images taken from the pinned pair. Valid raw inputs can be reused after an interrupted run. The pilot artifact includes `polar-osm.json` with the oldest base, each input's UTC timestamp, cache/download disposition, and candidate hashes. A null west longitude identifies a cap query. Other values start a 90° sector. A cache hit is no evidence of a new acquisition. Identical output retains the previous commit and skips Pages, even when every input was downloaded. Check the pilot locally with `node --test tests/*polar* tests/osm-update-plan.test.mjs tests/overpass-meter.test.mjs`.

## Street-running snapshot

The workflow [street-running.yml](../.github/workflows/street-running.yml) runs weekly on Sunday, started by the scheduler above, and can be run manually. It builds a validated worldwide Overpass extract of explicitly mapped shared roadway, then publishes the complete tiles atomically to `street-data`. `street-data` also keeps `elements.json.gz`, the OSM elements the features are made from, which the site does not copy. A run asks only for their changes since their `osmBase`, however old, and for the difference when the query changed (`scripts/overpass-adiff.mjs`, `updateElements`); the change requests share six minutes. The features are converted from all elements on every run, so changed conversion code needs no download. The full download is the fallback. Failed refreshes retain the last published snapshot.

The two builders keep all source elements for future change detection. The
current shared-roadway projection excludes `railway=disused`, `abandoned`,
`razed`, `removed`, `demolished`, `proposed` and `construction`, even
when a road retains a positive `embedded_rails` tag. A positive way-level
flag for any of these states also conflicts with an active rail mode.
A prefixed historical tag alone does not settle current use. The manifest
reports otherwise qualifying ways excluded for these conflicts in
`withheldInactive`. Missing counts in older snapshots mean unknown.

Street-running requests carry provider `Retry-After` pauses across successful
headers, interrupted bodies, selection changes and full fallback. Seconds and
HTTP-date pauses begin at header receipt and use monotonic elapsed time. Existing
two-minute retry/fallback waits remain minimums. A pause that cannot fit the
six-minute change window defers that change request; the full fallback still
honors the pause. A full eleven-minute request and any required pause must fit
the existing 45-minute acquisition envelope, otherwise the run stops and leaves
the published snapshot intact. Query definitions, retry limits, coverage filters and publication checks stay
unchanged; complete final data needs no wait when
there is no next request. Unused HTTP-error bodies in both change and full
requests are cancelled without awaiting cleanup; a pending or failed cancellation
never replaces the HTTP status or changes the provider pause and retry schedule.

Each website build copies `12/`, `index.json`, `manifest.json` and `street-running.geojson.gz` into `styles/data/street-running/`. The manifest and ODbL GeoJSON download are linked under About. Visitors do not make Overpass requests. See [rail-road rendering](rendering.md#rail-road-interfaces) for qualifying tags and display zooms.

## Escalator, moving-walkway, elevator and aerialway snapshot

The workflow [conveying.yml](../.github/workflows/conveying.yml) runs weekly on Sunday and when its builder changes (both started by the scheduler above), or manually. `scripts/build-conveying.mjs` makes one worldwide Overpass query for every way with `conveying=*` (not `no`) or `highway=elevator`, with no length threshold (taginfo: about 36,000 and 8,300 ways in October 2026). It refuses an extract under 10,000 ways. Tiles are zoom 14 only, where the lines first draw, unsimplified at 8192 units per tile (about 0.3 m at the equator); MapLibre rounds tile coordinates to that grid, so coarser tiles would lose short pieces even when overzoomed. The extract keeps only the values views colour by: `owner` with its owner colour, and `maxspeed` in km/h (mph converted). Only `main` publishes the tiles, index, manifest and ODbL `conveying.geojson.gz` to `conveying-data`; a failed refresh keeps the last snapshot. `conveying-data` also keeps `elements.json.gz`, the OSM elements (tags and geometry) the features are made from; the site does not deploy it. A run with published elements asks only for what changed since their database time, however long ago (`osmBase` in its manifest): an Overpass augmented diff of the query that selected them (`query` in the manifest), applied element by element (`scripts/overpass-adiff.mjs`). When the query has changed, the new query's ids at the database time of those changes show the difference: stored elements it no longer selects are dropped, and only the elements it newly selects are downloaded, by id, at that time. The new query runs alone, so no set or default set of the old one can reach it. Elements the conversion cannot use mean the full download, not a failed run. The features are converted from all elements on every run, so changed conversion code needs no download. The manifest records `update`. A full download remains only for a first run without elements, a query whose output form changed or with an output before its last, a failed or unreadable request, or changes that would remove over 5% of the ways.

Aerial cableways and lifts have their own workflow, [aerialways.yml](../.github/workflows/aerialways.yml) (Sunday and when its builder changes, both started by the scheduler above, or manually), so either snapshot can refresh without the other. `scripts/build-aerialways.mjs` uses the escalator build's bounded acquisition (at most three requests and their waits in one 52-minute budget) for every way with `aerialway=cable_car|gondola|mixed_lift|chair_lift|drag_lift|t-bar|j-bar|platter`. It refuses fewer than 5,000 and writes zoom-12 tiles (where they first draw; they are long lines) with their names, `owner`, owner colour and `maxspeed`. Like the escalator build, `aerialway-data` also keeps `elements.json.gz` (not deployed). A run asks only for the changes since their `osmBase`, however old, and for the difference when the query changed. The features are converted from all elements on every run, so changed conversion code needs no download. The full download is the fallback. Only `main` publishes them to `aerialway-data`; the site build stages it into `styles/data/aerialways/`, or an empty index until the first snapshot.

`styles/conveying.mjs` reads the tags: an escalator is `highway=steps` with `conveying`, a moving walkway is any other way with `conveying`, and an elevator is a `highway=elevator` way. One plain `forward`, `backward` or `reversible` value gives arrows; `yes` or mixed values give none. A backward way is stored reversed, so each arrow points along its line. The tiles carry only `kind` and `arrows` (plus the OSM id).

Each website build copies the snapshot into `styles/data/conveying/`; until the first one exists it writes an empty index and the map draws none. In every view the lines show from zoom 14 and the arrows from zoom 16, one per mapped piece (both ways for a reversible piece). They are not clickable. Visitors do not make Overpass requests.

## Level-crossing snapshot

The extract is the default for level crossings. The scheduler leaves the Overpass fallback alone while the extract is selected. When requested, [crossings.yml](../.github/workflows/crossings.yml) publishes its table and tiles to `crossing-data`. The regional and by-ID queries partition the same nodes into the seven possible combinations of track evidence and display flag. They emit a marker before every group, including empty groups, and a final end marker. A truncated or misordered response fails.

A crossing with a tram-specific tag retains that declaration regardless of
the class of adjoining tracks. Conversely, a conventional crossing on a
tram way keeps its conventional tag. Only the two tram-specific tags enter
the zoom-15 supplement. At that zoom, individual points are within about
11 cm of their mapped positions at the equator before rendering. The
supplement shares the existing index. A legacy index contains no such
tiles and causes no speculative requests.

Each row also carries the crossing tags used by the details panel in `styles/crossing-tags.mjs`. The table stores them as JSON. The unit separator (U+001F) separates CSV columns since tag values may hold tabs and line breaks. A line that does not start a row continues the previous value. A row with an extra separator keeps its position, kind and track evidence with its tags marked unreadable.

- A change of query or row parser requires one full rebuild when this fallback is next requested. The `extraction` identity in `regions.json` includes the query and `crossing-rows.mjs`. The track evidence cannot be recovered from an old table or a staged leaf with only the display flag. The first run fetches 45° regions one at a time and remembers splits after timeouts.
- Subsequent weekly updates use Overpass augmented diffs of crossing nodes and railway ways. Deleted crossings are removed. The builder checks changed crossings and former and current nodes of changed or deleted ways by ID in groups of 2,000, halving large groups. A node leaving one region is removed only if it is no longer a crossing anywhere.
- Every request of a run describes one database time, the run's start minus an hour, which is the time saved for each region: change requests end there (`[adiff:"<since>","<until>"]`), and the rows read again and full region downloads are of that time (`[date:]`). The stored table is therefore exactly the state at its saved time, so a crossing created after it and deleted before the next run is never kept. A server whose data does not reach that time yet counts as unavailable for that region. A region's changes, its quarters included, are applied to the table only when every request for it succeeded, so a region deferred midway publishes none of them. A region keeps only the crossings inside it among those it reads again: one elsewhere, reached through a way that also runs in this region, is left to its own region, whose changes report the same way. A crossing that moved out of a region loses its row there (unless the region it moved to has already stored its current row); that region's own changes add it.
- Each 45° region's changes are asked from that region's own time (`changes` in `regions.json`; `since` is the oldest), oldest first. A region Overpass stays unavailable for (five failed attempts) keeps its time and is asked first next run, while every other region's changes are published; after two such regions in a row the rest wait too. A change request that runs out of time or memory is split into quarters. A run with a deferred region still ends red, so the scheduler retries it in six hours rather than a week; a run where no region could be fetched publishes nothing.
- HTTP capacity, generic gateway and client-timeout failures retry the same region instead of creating extra geographic requests. The builder makes at most five attempts, waiting at least 1, 2, 3 and 4 minutes before retries. A longer `Retry-After` is respected across region changes too; a wait over 15 minutes stops the run rather than retrying early. Permanent HTTP errors (including 400, 401 and 403) stop after one request. Explicit executed-query timeout/memory errors and incomplete CSV responses retain the bounded subdivision path. The existing 200 MB run cap counts decoded response bytes while streaming, including successful, failed and interrupted bodies, and cancels an oversized response before parsing or publication. This is a per-run safeguard, not a shared daily or server-processing budget; it does not establish that a further full rebuild complies with every provider limit.
- A table under 900,000 crossings, or more than 5% smaller than the last, is not published; the last snapshot stays.

Full rebuilds stage each successfully parsed leaf (including empty leaves) and
each subdivision decision in the separate `crossing-rebuild-work` branch. The
workflow saves validated staging after ordinary acquisition failures, using the
existing `contents: write` permission; the existing `actions: write` permission
remains for site deployment. This follows the facilities workflow's failure-time
preservation and the station workflow's separate work-branch pattern. The website
never reads staging. Incremental changes and rolling refreshes do not use it.

The checkpoint binds the exact endpoint, query, parser/tag-source hashes, table
version, bbox topology, acquisition traversal prefix and payload checksums to the previous published
`crossing-data` commit (or its verified absence). A changed published commit
invalidates the old epoch, so a successfully published acquisition cannot be
relabelled as new data. Restoring validates every leaf before provider requests.
Owned corrupt, stale or incompatible generations are discarded as a whole;
unrecognized ownership, malformed state files and unexpected paths fail closed
without replacing their content. Branch writes use the exact restored commit as
a force-with-lease and reconcile uncertain pushes against the exact new commit.

An epoch has no age limit (until 2026-11 it expired after 14 days). A rebuild
interrupted by a long Overpass outage resumes from its staged leaves, rather
than discarding them and starting the worldwide crawl again (#330: data is
never discarded for its age). This is safe because the next incremental update
starts from the epoch's original watermark, so every change made during the
acquisition window is applied. An epoch is still discarded when its identity
(query, source, parser, schema or previous snapshot) changes, or when its
timestamps lie in the future. A resumed build may therefore contain an
observation window of days, or of months after a long outage; it is not a
simultaneous worldwide observation.
The original one-hour-overlap `since` watermark remains unchanged, and
`acquisition.startedAt`, `observationStartedAt` and `observationCompletedAt` record
the acquisition window. `manifest.generated` records the current build time;
`version`/`tableVersion` describe the table schema. These are separate concepts.
Observation timestamps are local request/response times: this CSV supplies no
pinned OSM database/source revision, so schema v3 and build time do not establish
source freshness.
The next incremental update still starts from the original watermark.

Staging has hard limits: 4 MiB state, 4,096 leaf/split records, 16 MiB compressed
per leaf, 128 MiB compressed total, 128 MiB decoded per leaf and 512 MiB decoded
total, with bounded decompression. The failed October 16 acquisition logged
about 56 MB of cumulative provider downloads, including retries/errors; that is
not a recovered payload-size measurement. Parsed JSON can be larger than CSV,
so decoded limits allow expansion while individual Git blobs stay below 16 MiB.
Only one epoch is reachable at the work-branch tip; Git may retain old unreachable
objects. Source branches contain code, compact tests and this contract, not
downloaded payloads or bulky run logs.

Each local payload and state file uses a temporary-file rename. Durable remote
progress is flushed only by the post-acquisition workflow step: cancellation,
hard timeout, abrupt runner loss or a failed checkpoint push can still lose work
since the last durable checkpoint. No older missing responses are reconstructed.
The count guards and success-only atomic `crossing-data` branch publication stay
in place. Merging changes to these scripts or their workflow into `main` triggers
the existing real acquisition workflow; an eventual merge is not offline-only.

Each website build copies the tiles (`5/` overview, `9/` detail and `15/` for tram-specific crossings at street zooms), `index.json` and `manifest.json` into `styles/data/level-crossings/`; the ODbL table `crossings.tsv.gz` is offered from the `odbl-tables` release (below). Before the first snapshot exists the site deploys without them. See [rail-road rendering](rendering.md#rail-road-interfaces) for how they are drawn.

## Historic-area snapshot

The basemap's `park` layer holds only national parks, protected areas and nature reserves, with the class taken from the free-text protection title, so historic areas cannot be picked out of it. The workflow [heritage.yml](../.github/workflows/heritage.yml) builds a worldwide table of OpenStreetMap areas (closed ways and multipolygon or boundary relations) tagged `historic=archaeological_site`, `historic=battlefield` or `historic=district`, `protect_class=22` (cultural protected areas), or a positive [heritage registration](https://wiki.openstreetmap.org/wiki/Key:heritage). It publishes tiles for zooms 10–12 and sparse detail at zoom 18 to `heritage-data`, one commit replaced each time. The map overzooms the zoom-12 tiles beyond that. `scripts/build-heritage.mjs` and `scripts/heritage-data.mjs` do the work:

- Regions are 45° squares, split into quarters only when the server reports an executed-query timeout or memory limit. A local client timeout, including one while reading the body, retries the same region; it does not prove that the query ran or was too large.
- A busy or failing server (HTTP 5xx, 429, no response or a cut-off body) is retried after 30 s, 1 min and 2 min. If it still fails, the run fails: nothing is published, the previous snapshot stays, and the next run asks again. Such a failure says nothing about the region's size, so the region is not split; splitting during an outage only multiplied requests (2026-11-03: every failing region became four, each retried again). This is the rule the other builders follow since #331. A region whose server keeps failing (run 37254966281) therefore fails the run rather than being split.
- Each run starts from the regions the published snapshot covered (`coverage` in its `manifest.json`): a region split last month is asked for in its parts, with their split depth, not whole again. A run that fails keeps the regions it completed, downloaded in full or brought up to date by their changes, in the Actions cache, under a key for the published snapshot it started from (`heritage-regions-v2-<snapshot commit>-<run>-<attempt>`). The next run, or re-run, from the same snapshot reuses them (each only for the same query), so a retry asks only for what is missing. On 2026-11-04 four failed runs downloaded 105 MB, each starting again from the first region. There is no age limit. Once a newer snapshot is published, the key changes, so older responses are never used over newer published data. A run that could not read the snapshot shares its cache only with its own re-runs. A successful run saves nothing; the next run starts from the published elements. Coverage that does not tile the world exactly, or a missing snapshot, falls back to the 45° squares. A rejected query (other 4xx) still fails the run.
- The snapshot also keeps each region's elements (`elements/`, with the region's query and database time), which the site does not deploy. A region with them takes only its changes since that time, an Overpass augmented diff, however long ago; when its query changed, only the difference (`updateElements` in `scripts/overpass-adiff.mjs`). Only a region without stored elements, or whose change request fails, is downloaded in full, and `HERITAGE_REFRESH=1` forces that. A changed way without geometry is refused rather than dropped from the map. Change requests count towards the 1.5 GB cap.
- A registration can use `yes` or a level from 1 through 10. Every item in
  a semicolon list must be positive after trimming and case folding.
  Only level 1 indicates World Heritage. The builder keeps more specific
  historic classes and reports other designated areas separately from
  World Heritage. An operator, reference or conflicting list alone does
  not establish a designation. This reads OSM claims without checking
  them against an official register.
- After changing the query, the incremental build must fetch the newly
  selected objects as well as changes. An old regional index with the
  narrower filter cannot supply the new scope. Both the regional extracts
  and the gap tiles must use the new filter before switching sources.
- A response with an Overpass remark (partial data) is rejected. An empty world is not published.
- The geographic `complete` flag and the ability to build an outline are
  independent. Both builders report `geometryCoverage` in the manifest
  before tiling. Each selected way or relation counts once, using the same
  last drawable copy across overlapping regions as the map. An explicit
  `area=no` on the selected object withholds its fill across the whole
  snapshot, even if another copy has a closed ring. A member way can still
  bound a separately designated relation. Objects with no footprint are
  split into `waysWithoutArea` and `relationsWithoutArea`. When present,
  `explicitNonAreas` is a subset of these two counts.
  `linearWays` separately counts ways withheld for conflicting line tags
  within `waysWithoutArea`. A closed track, path or fence alone does not
  define a protected interior. Following [OSM area guidance](https://wiki.openstreetmap.org/wiki/Key:area),
  `area=yes` or an independent mapped area such as a building, land use,
  fort or museum can establish a footprint on that same way. Ambiguous
  wall outlines may be omitted. A conflicting copy suppresses the fill.
  Open ways may correctly describe linear features. `flaggedAreas` counts
  retained footprints with boundary warnings. The `relations` list identifies
  absent or flagged relations by OSM ID and records unjoined boundary
  segments, missing ways, unassigned holes and nested boundary members
  when found. A nested relation or a stray ring cannot establish an
  exclusion by itself. These checks do not validate every polygon or
  establish a legal boundary. The source-date panel reports the two totals.
  Older snapshots may record only the number of unassigned holes.
- Both regional and extract builds join multipolygon and boundary relations from `outer` and `inner` ways. An empty or absent role retains the outer-ring fallback. Other roles such as `label` and `subarea` cannot form a separate footprint or close an incomplete boundary. A member mapped separately as a historic area remains eligible in its own right. The smallest enclosing outer ring owns each hole, including a pond on an island inside a larger lake. Rings spanning the antimeridian share a longitude window. The builder checks the complete inner boundary where an outer edge reaches its bounding box. A point contact can form a hole. A shared edge becomes an indentation. A crossing or stray ring remains unassigned.
- When present, `unassignedInnerRings` in the manifest counts closed inner rings without an enclosing part among the selected areas. This count excludes unclosed fragments and relations without any closed outer way. It does not certify the validity of all source polygons. The original regional elements retain member roles.
- Each area keeps its OSM id, its kind and the `name` keys the label languages read; other tags are dropped.
- At native zoom 12, an area needs at least one exterior ring with positive
  signed area after rounding in tile coordinates. If none survives anywhere,
  both builders retry its polygons at extent 8192, the renderer's internal
  precision. Reject collapsed, pinched or intersecting results. Keep existing
  drawable areas in their original positions, doubling their integer
  coordinates in shared tiles. Zooms 10 and 11 keep their existing
  simplification. The optional manifest field `precision` counts unique
  area IDs recovered on the finer grid and those still unresolved. A visible
  part does not establish that every island, clipped copy or hole survived.
- When a whole ID still has no drawable shell, both builders retry the
  original polygons at zoom 18 without simplification. Only validated
  polygons enter these additional tiles. The `precision.detail` counts
  describe this second attempt. The index lists any `detailTiles` in the
  same zoom-8 bundles. The ordinary source continues overzooming zoom 12.
  A separate zoom-18 source shares its display settings, labels and bundle
  cache. Missing keys in an older snapshot yield empty detail tiles.
- The run is monthly (the 3rd, from 21:23 UTC, started by the scheduler above), on a manual run, and when the builder changes on `main`. The 1.5 GB per-run cap counts consumed response-body bytes as they arrive, including failed or interrupted full and change requests. The final transport chunk can cross the cap and is counted in full; consumption then stops and cancels the stream without awaiting cleanup. Exhaustion prevents another delay, request or full-download fallback. The previous publication and completed-region cache remain intact. This is a per-run limit, not a shared daily provider allowance.

The tiles are published in bundles (`styles/tile-bundles.mjs`): one file per zoom-8 tile, holding every zoom 10–12 tile under it, gzip-compressed together.
- The first worldwide build had 70,530 areas in 142,087 tiles: 49 MB in 142,087 files, plus a 2 MB index every visitor downloaded first.
- As bundles the same tiles are 3,131 files and 11.6 MB, with a 28 KB index. The largest bundle is 396 KB.
- A map view at zoom 10–12 needs one to four bundles. Each bundle is fetched whole, because GitHub Pages applies byte ranges to its gzip-encoded responses, so a range-based archive such as PMTiles would read wrong bytes.
- The page keeps the last 24 bundles it decoded. A bundle request is shared by all the tiles that need it.

Each website build copies the bundles, `index.json` and `manifest.json` into `styles/data/heritage/`.
- Until the first snapshot exists the site deploys with an empty index and shows no historic areas.
- The map still reads a snapshot in the earlier one-file-per-tile layout (manifest version 1), whose index lists `tiles` rather than `bundles`. A site deployed between this change and the next build therefore keeps showing historic areas.

## Railway ways: one download for three datasets

Branch lines, urban service routes and power-delivery methods select many of
the same ways (a fifth of the service routes' track ways are branch lines;
nearly half of the power-method ways are in one of the other two).
`scripts/railway-ways.mjs` asks for all three in one request per stage region,
each element once, and gives each dataset the view its own query returned.
`scripts/build-railway-ways.mjs`
([railway-ways.yml](../.github/workflows/railway-ways.yml)) runs that query
through the branch lines' stages and pacing (one stage per run, 220 MB per run
and 900 MB a day, a refresh every two weeks, splits recorded) and keeps each
region's raw response: `regions/<stage>/` holds the last complete pass,
`next/<stage>/` a pass in progress, which replaces it only when complete.

A complete stage due for its refresh is not downloaded again: each stored
region takes the changes since its database time, two Overpass augmented
diffs (`railwayWaysQueries`: the route relations, then the ways up to the
same time, since Overpass documents augmented diffs for one output), applied
to its stored elements (`updateElements` in `scripts/overpass-adiff.mjs`).
When the query changed, each part also takes only the difference: the new
query's ids at that time, with the newly selected elements downloaded by id.
Both incremental and full passes write to `next/<stage>/`. A stopped
incremental pass leaves the accepted archive intact. When resuming an older
in-place pass, the builder carries over completed rows whose queries still
match. It cannot recover previous bytes already replaced by the old builder.
Before applying changes, it verifies that the stored boxes cover every
latitude band of each part without gaps or overlaps. Invalid layouts and
incomparable queries require a full pass. If a query changed mid-pass, the
old query's rows lose completion credit until refreshed.

Unstarted stages and due or interrupted passes take turns in order of their
latest attempt or completion, whichever is later. After a failed region the
next change pass starts with another pending region and returns to the
failed one. A stop after some progress is partial. An attempt with no
progress is deferred. The service manifest distinguishes those attempts
from the retained completion date, including older stores that labelled a
stopped change pass acquired. Only a complete pass advances the date and
replaces the accepted regions. An empty successful response still counts
as a queried region.

- Only the server's own report that a query ran out of time or memory splits a
  region. Gateway errors, a busy server and stalled or cut-off transfers retry
  the same region and defer it, since they say nothing about its size and a
  split is kept for later passes.
- Every dataset's view must accept a response before it is stored.
- A stage complete in the store must have every region its pass recorded:
  reading it stops with an error otherwise, rather than passing for a stage
  that lost its data.
- The store is a cache that can be downloaded again, so it is kept as the
  assets of the `railway-ways-store` release (as `traction-facilities-cache`
  is), not as git history (`scripts/railway-ways-release.mjs`). Nothing is
  replaced in place: each run uploads new generation-named assets, the stage
  archive it changed (`stage-<stage>-<generation>.tar.zst`) and then its state
  (`state-<generation>.json`, naming every stage's archive). Loading takes the
  newest state whose archives are all present, so a run that stopped half way
  leaves the previous generation in use; older generations are deleted after
  the new state is up, keeping the previous one. A deletion GitHub refuses
  (HTTP 502 in run 41808912606) is asked again once, then left with a warning
  for the next publication: it never fails the run, which would leave the
  dataset due and start another Overpass download.
  Upload errors from transient HTTP/network failures are reconciled before a
  bounded retry: an already-present asset is downloaded and SHA-256 checked
  against the local bytes, an absent asset is retried up to twice, and a
  conflicting or unreadable result stops publication without replacement.
  A failed railway-ways run retains its unpublished output as a seven-day
  Actions artifact for recovery, rather than discarding the fetched stage.
  That artifact is evidence, not an automatically accepted published generation.
- GitHub has answered 404 for this release while it existed (run 41644692570),
  which gh reports as "release not found", the same words as a release never
  made. Such an answer is asked again after 15 s, twice. Before a missing
  release is taken for the first run, the release list must not name it; a
  listed release that cannot be read stops the run, because an empty store
  would start every stage again from Overpass.

The scheduler above starts it every six hours, before branch lines and service
routes. Their workflows load the newest usable generation
(`railway-ways-release.mjs load <directory> RAILWAY_WAYS_STORE`) and are built
from it with no Overpass request; when it cannot be loaded (no release yet, or
GitHub unreachable), the run warns and downloads as before. Power methods keep
their own world-quadrant download until every stage in the store is complete
with its current parts (`leaves.key`, `stageLayoutKey` in
`scripts/download-stages.mjs`); the stages cover the whole world through the
rest-of-the-world remainder below (`STAGES_COVER_WORLD`).
`traction-facilities.yml` loads the store for them.

Branch lines can already be built from the store: with `RAILWAY_WAYS_STORE`
set to a copy of `railway-ways-data`, `scripts/build-branch-lines.mjs` makes no
Overpass request (`scripts/railway-ways-branch.mjs`). Each stage complete in
the store replaces the lines it owns; a line belongs to the first stage whose
regions return it; stages not yet in the store keep their lines; a stage that
would lose over a fifth of its lines keeps them. Without the variable it
downloads as before, which stays the fallback.

Service routes can be built from the store too: with `RAILWAY_WAYS_STORE` set,
`scripts/build-service-routes.mjs` makes no Overpass request. Each stage
complete in the store and not yet taken (`storeCompleted` in its state) goes
through the same pass and completion as a downloaded one (the route and way
evidence, the 20% guard, geometry health), with the stored region's time and
query as its provenance. Without the variable it downloads as before.

## Branch-line snapshot

OpenRailwayMap's zoom 0–6 tiles hold main lines only (`usage=main`), so branch lines (`usage=branch`, for example most JR local lines) appeared only from zoom 7. The workflow [branch-lines.yml](../.github/workflows/branch-lines.yml) keeps a worldwide table of operating branch lines (`railway=rail` or `narrow_gauge`, `usage=branch`, not service track), and of metro lines (`railway=subway`, not service track), which the provider's tiles hold only from zoom 10, simplified to about 50 m, and publishes it with tiles to `branch-data` (branch lines at z4–6, metro lines at z7–9), one commit replaced each time. `scripts/build-branch-lines.mjs` converts the tags to the fields of OpenRailwayMap's railway tiles (speed, current, gauge, loading gauge and train protection systems), so each view colours them as it colours the detailed tracks. The first three distinct protection systems occupy adjacent colour bands; the full recorded list remains available for inspection.

- Regions are fetched in stages, in this order: Japan; the Koreas, Taiwan, Hong Kong, Macau and Guangdong; the rest of China; Russia; Europe A–G (below); India; the rest of Asia; the US and Canada; the rest of the Americas; the rest of the world. The shared definitions are in `scripts/download-stages.mjs`. The rest of the world is the remainder of all the others: the globe in eight tiles, each taking everything in its box minus what every other stage's part selects where its box overlaps the tile (`remainderSelection`). Nothing can fall between the stages: places outside every stage box (Mauritius, Réunion, Cape Verde, Greenland, Antarctica), in no country or one no stage names, a country's territory beyond its stage's box, and the open sea are all in it; an element another stage selects from beyond the tile can come twice, which merging tolerates. Parts that share one box share one area set, and a part with exclusions of its own is subtracted as a named difference. Europe uses a separate country-area request for each country, rather than a continent-sized bounding box. Turkey, Cyprus and the Caucasus fetched in Europe A are left out of the later Asia downloads. All of Kazakhstan, including its European portion, is downloaded in Asia.
- One stage per run, every six hours (started by the scheduler above), each run capped at 220 MB of downloads, with a 15-second pause between requests, and no run starts once 900 MB were downloaded in the last 24 hours (manual and push-triggered runs count too): under the public Overpass server's guidance of about 1 GB and 10,000 requests a day. A stage too large for one run continues in the next; a query that times out is split into quarters. The regions a complete pass fetched are recorded with the stage (`leaves` in `state.json`), and its next refresh starts from them, so a request already known to time out is not repeated every two weeks (`scripts/download-stages.mjs`, shared with the service routes). A change to a stage's parts starts it from the parts again.
- Both branch and Service fallback acquisition distinguish an explicit provider-capacity, busy-worker or full-queue diagnostic from an executed query timeout, even when the HTTP status/title says Gateway Timeout. Admission refusals retry the same region up to five times and then checkpoint it unchanged; a refusal after progress retains the remaining region and partial status. Classification uses the complete already-budgeted diagnostic, while displayed excerpts remain bounded. Local `AbortSignal.timeout` failures also retry the same region: a client transport deadline does not prove the server executed an oversized query. Deadline failures after streamed bytes retain that byte accounting. Explicit query execution limits keep the existing subdivision behavior.
- Both branch and Service acquisition count HTTP error bodies toward the run and rolling daily allowances. A response cut off by the remaining allowance preserves its original queued region, unless a successful response itself exceeds the full configured run allowance before any region is accepted or split. Reduced daily balance and earlier failed-response bytes are not evidence that a region needs subdivision. Before each retry, an exhausted allowance defers the unchanged region without another backoff delay or request, including when a complete error body ends exactly at the limit. Genuine query time/memory failures and confirmed oversized successful responses retain their existing subdivision rules; neither the limits nor the refresh cadence are increased.
- Both branch and Service fallback requests preserve `Retry-After` seconds or HTTP dates from every response, including successful headers whose bodies later fail. The pause applies to retries and the next region, while the existing 15-second quiet interval and 1–4-minute retry backoffs remain minimums. A pause and the next five-minute request must fit the configured acquisition window (100 minutes by default); otherwise the current queue and accepted data are checkpointed for a later run without another request. Timer delays are rechecked using monotonic elapsed time. Local railway-store assembly makes no provider request and remains unchanged. This is a per-run pause, not a durable cross-run cooldown or proof of provider-wide daily-budget compliance.
- Branch and metro schema 12 adds KTCS variants and Kavach. It retains schema 11 voltage and frequency lists and the [train protection at other stages](rendering.md#protection-at-other-stages) introduced in schema 10. When the `version` in `state.json` changes, the downloader queues each region again in order. It keeps published lines, previous completion dates for deletion checks and budget history during this refresh. Some regions may therefore lack the new fields until their turn completes. The extract builder applies the same conversion to all regions in one pass.
- Once every stage is in, a run refreshes the stage checked longest ago when it is two weeks old, removing deleted and retagged lines; a refresh that would remove more than 20% of a stage's lines keeps them instead (an incomplete response is the likelier cause) and is tried again at the stage's next refresh.

| Europe stage | Coverage |
| --- | --- |
| A | Turkey, Cyprus (including Northern Cyprus and Akrotiri/Dhekelia), Georgia, Armenia and Azerbaijan |
| B | Spain, Portugal, Andorra, UK and Ireland; also Gibraltar, Guernsey, Jersey and Isle of Man |
| C | Iceland, Denmark, Norway and Sweden; also Faroe Islands and Svalbard/Jan Mayen |
| D | Finland (including Åland), Estonia, Latvia, Lithuania, Belarus, Ukraine and Moldova |
| E | Italy (with San Marino, Vatican City and Malta), Slovenia, Croatia, Bosnia and Herzegovina, Montenegro, Serbia, Kosovo, North Macedonia, Greece, Bulgaria and Romania |
| F | Metropolitan France (with Monaco), Belgium, Netherlands and Luxembourg |
| G | Germany, Poland, Czechia, Slovakia, Austria, Switzerland, Liechtenstein, Hungary and Albania |

The Russian North Caucasus is already included in the preceding Russia stage.
Spain's Canary Islands and Portugal's Azores and Madeira stay
with their countries; overseas France and Greenland stay outside these Europe
groups.

The download-layout migration is independent of the feature-schema version.
An interrupted old Europe queue is replaced by A–G, while its previously drawn
data remains available until the replacement groups complete and a fresh world
pass has checked the northern African territory the old bounding boxes also
included. Branch ways move
to their new group as they are fetched. Urban services retain both committed
and partially fetched old-Europe memberships until the smaller stages have
committed. The world stage adopts the African data before the old parent is
retired; retirement also applies the 20% deletion guard.
The revised grouping restarts only A, B, E, F, G, Asia and world, whose request definitions changed. Their committed and partial data stays in fallback entries separated by original stage, so Kazakhstan can move from A to the later Asia stage and small countries can move from G to their neighbouring group. The 20% deletion guard applies to each original stage separately, with service routes and ways checked independently. Retirement also waits for a fresh Asia pass, confirming Kazakhstan coverage. Unchanged stages, geometry and the rolling daily download budget are preserved; obsolete part indices cannot resume after the definitions change.

Each website build copies the tiles, `index.json` and `manifest.json` (stages, counts, last run) into `styles/data/branch-lines/`; the ODbL table `branch-lines.ndjson.gz` is offered from the `odbl-tables` release (below).

## Urban rail services

The Service view follows mapped passenger services along their member tracks.
The [service workflow](../.github/workflows/service-routes.yml) publishes a
regional OpenStreetMap table and tiles at z7–12 to `service-data`. Light rail,
trams, monorails and funiculars start at z10. The extract builder uses the
same classifier. An infrastructure line can carry more than one service.
A single named or numbered departure does not establish a line.

### Passenger line selection

[`service-selection.mjs`](../scripts/service-selection.mjs) separates the
candidate query from the decision to display a route. Both the shared
railway store and the standalone query fetch route declarations before
their filtered track ways. The extract input includes train, railway and
funicular relations in addition to the established urban modes. Only
`type=route` is considered. The following are evidence rules, with known
coverage limits.

- Metro, light rail, tram and monorail routes and trains explicitly tagged
  commuter or urban retain the direct route path. A name or ref is needed.
- For other representations require an itinerary with a candidate track
  member and at least two distinct stop nodes or two distinct platforms.
  One stop with its platform supplies only one observation.
- Trains can show urban use by service or passenger class. A metro-network
  tag additionally needs a line code scoped by an operator or network.
  Funiculars need a public transport declaration plus urban or network
  evidence. Tourism alone cannot establish urban use.
- A train linked to an independently classified passenger line needs a
  name, operator or network scope, and a code or public transport version.
  A railway relation needs a name and public transport version as well as
  linked line evidence. For a high-speed line whose independent class does
  not distinguish service from infrastructure, also require a named OSM
  operator. This is weaker evidence than a direct passenger-route class.
- A coded train route can also identify a passenger line across two
  directions. Look for public transport version 2 declarations with a
  shared letter-and-number code, operator and network (both labels and
  Wikidata IDs), matching colour and reversed endpoints. Require at least
  two common non-repeated stops or two common non-repeated platforms
  in reverse order. Intermediate calls may differ. A single direction,
  a loop with ambiguous calls or a purely numeric reference cannot
  establish a line this way. This will miss some genuine lines with
  platform-specific calls, name variations or sparse tagging.
- A numeric reference that looks like a train number needs stronger
  evidence. For explicit commuter or urban train service, require the
  same PTv2 scope and reversed endpoints, matching service and line
  identity, and all stop positions in exactly the reverse order.
  Require at least three different stops and no repeated call. Neither
  trip identifiers nor lists of departure numbers qualify. Recheck the
  peer after a stage changes. Version 4 records `reciprocal_commuter_code`
  only with both accepted declarations. Versions 2 and 3 keep their
  previous evidence rules.
  [Senica to Kúty](https://www.openstreetmap.org/relation/16254711/history/10)
  and [the return](https://www.openstreetmap.org/relation/16254712/history/10)
  share all six stop positions. [ŽSR timetable 116](https://zsr.sk/sluzby-verejnosti/pre-cestujucich/cestovny-poriadok-2026-2027/_/attachment/inline/e2172fc3-60af-42a5-8003-f4a85dc2cc1c%3A57fb99ff8356c93f34e94dee2fa9b6c81d58671e/KCP%20116.pdf#page=1)
  covers this section of the Kúty to Trnava route. The individual trains
  have separate numbers, including 2651 and 2603.
- A [GTFS trip ID](https://wiki.openstreetmap.org/wiki/Key:gtfs:trip_id)
  identifies a trip. For subway, tram, light rail and monorail, two different
  trips may identify a shared route even on separate tracks. Require distinct,
  accepted public transport version 2 relations. Each needs a track and at
  least two distinct stop or platform members. Require reversed endpoints
  and matching mode, reference, colour, operator and network names and IDs,
  feed and GTFS route ID. Where given, line IDs must also match. No GTFS
  schedule or shape enters this check. The original trip decisions stay
  inactive until the pair is verified. Each accepted revision needs a
  single consistent supplemental observation. An earlier conflict stays
  in the evidence history and cannot veto a verified newer revision.
  The derived selection records the
  peer revision as `reciprocal_urban_route`. Recompute it when reading or
  changing the table. Older version 2 reciprocal train evidence stays usable
  under its existing criteria. It cannot establish an urban trip pair.
- Reject freight and explicit non-passenger evidence. Hold uncorroborated trip
  identifiers, possible train numbers and contradictory decisions out of the display.
  A long numeric reference can be ambiguous even on an urban service.
  A network, GTFS route ID, colour or service name on its own does not
  settle the classification. No GTFS shape supplies missing geometry.

The classification and its relevant inputs are retained with the source
view. `manifest.selection` counts decisions on observed declarations and
records older rows as unassessed. A regional `selection` marker applies only
when all contributing region queries were current and the pass was
accepted. A null marker means that the wider query is unverified. A
completed stage can still omit services. This candidate query does not
inventory every train or unlinked named service worldwide.

The table recomputes directional support from accepted declarations with
complete member lists, source times, revisions and retained eligible track.
Pending observations never supply this support. Each decision keeps the
peer's relation, revision, timestamp and verified snapshot if available.
As with other positive observations, mixed-date extracts can show a
declaration newer than the oldest contributing region. Its chronology
remains unknown. A conflict or loss of accepted track withdraws the
support, even when the earlier revision is still retained for reconciliation.

[The class index](../scripts/service-line-index.json) is a Wikidata CC0
projection. Its global query asks for direct instances of public transport
routes, cross-city routes, passenger train services or high-speed lines
with an operator and a line colour. It does not match place names. Incomplete
Wikidata statements and missing or ambiguous OSM links limit coverage.
To refresh, run the recorded query at the recorded endpoint, save the JSON
response and date, then run
`node scripts/build-service-line-index.mjs results.json "$DATE" > candidate.json`.
Review changes in class counts, selection, request sizes, data coverage and
query digests before replacing the checked-in snapshot. Do not redirect
output over the input file. Application and CI builds make no Wikidata
requests.

[Regression tag projections](../tests/fixtures/passenger-services.json)
carry the OSM relation IDs and revisions from the 23 December 2026 working
copies and the OSM API (1860557 v88 and 5361845 v110). © OpenStreetMap
contributors, ODbL. Tests supply synthetic track geometry. Check the
[Yamagata](https://www.jreast.co.jp/en/multi/routemaps/yamagatashinkansen.html)
and [Jōetsu](https://www.jreast.co.jp/en/multi/routemaps/joetsushinkansen.html)
lines and [metropolitan routes](https://www.jreast.co.jp/e/routemaps/pdf/map_a4ol.pdf)
against JR East's published maps.

In Munich the [outbound](https://www.openstreetmap.org/relation/17356167/history/5)
and [return](https://www.openstreetmap.org/relation/17356169/history/6)
night tram relations each identify a different trip. They share one feed,
one route and reversed termini. Their stop and platform IDs are disjoint.
MVG publishes [outbound](https://www.mvg.de/aushangfahrplan/N17_H_ROM_6.pdf)
and [return](https://www.mvg.de/aushangfahrplan/N17_R_HER_2.pdf) timetables.
This supports the line identity. It gives no guarantee that either OSM trip
ID is present in the current timetable.

For a line code without a direct passenger-line link, compare
[382440](https://www.openstreetmap.org/relation/382440/history/564)
and [1311413](https://www.openstreetmap.org/relation/1311413/history/604)
with the recurring ICE 41 service listed by
[Deutsche Bahn, page 2](https://assets-ri.extranet.deutschebahn.com/db_fernverkehr/2026-03-18/d486be89-72c1-44e2-8bed-14ef45f72805Details%2BBauarbeiten%2Bzwischen%2BN%25C3%25BCrnberg%2Bund%2BM%25C3%25BCnchen.pdf#page=2).
The operator confirms the line identity. OSM supplies its tracks and calls.

### Variants and source geometry

Named rail lines group by their linked item. Other variants group by mode,
network or operator, code and colour. When a code or its scope is absent,
the name without its direction also participates. Grouping requires shared
track or geographic proximity (about 10 km). The lowest relation supplies
the displayed identity. The ordered contributor IDs on each segment can
be a subset of the group's relations.

- A stage's pass stages everything it finds (memberships, route details, geometry) and commits it only when complete; a rejected refresh changes nothing.
- Memberships of explicitly returned track ways survive missing coordinates. Unreturned members and platform/stop roles are never promoted to track eligibility. The railway-filtered query now requests `out meta geom qt`; transformation retains OSM dataset time, way version/timestamp, ordered node IDs, raw coordinate slots, and bounded acquisition references before simplification. Contributor names/IDs and changesets are not retained. A way version alone cannot date geometry, because moving a member node does not change the way version.
- Geometry reconciliation uses the newest verified OSM dataset snapshot, including an authoritative empty/partial result. It never fills newer gaps with old coordinates or prefers a longer path. At the same snapshot/revision/node sequence, agreeing raw slots can fill each other; conflicting slots remain quarantined even after a repeated observation. Incompatible topology or a source/revision regression quarantines the way. Every resulting segment follows adjacent source node positions. A later consistent source revision can replace the conflict.
- Accepted geometry stays drawn during a pending pass. Pending-only ways resolve all candidates independent of arrival/stage order; commit applies the same resolver, discard leaves accepted evidence unchanged. The accepted source watermark survives stage retirement while any memberships retain the way. Interrupted retired-stage provenance remains in the table until fallback retirement. Existing NDJSON `lines`/`nextLines` load as explicitly unknown provenance, without resetting unrelated download stages. Pure legacy evidence is persisted as an explicit unknown marker referencing these existing lines, avoiding duplicate paths and derived fingerprints. Unknown observations cannot overrule certified evidence or certify freshness. If an unknown update conflicts with accepted legacy geometry, that geometry remains an explicitly stale fallback; a new verified observation replaces it.
- Both `manifest.json` and `frequency-manifest.json` use geometry diagnostic schema 2. `routeRelationsWithPartialGeometry` now includes internal raw-position gaps and drawable conflicts as well as missing whole ways. `waysWithoutGeometry`, `waysWithPartialGeometry`, `waysWithConflicts`, `waysWithUnknownProvenance`, and `waysWithPendingEvidence` distinguish the retained source states. At most 100 detail records include relation IDs, reasons, source/revision time, and bounded missing-position/source samples; full ordered-slot evidence remains in the downloadable NDJSON. These are source-coverage diagnostics, not proof of real-world or regional coverage.
- Each finished acquisition pass stores bounded `state.stages[name].geometry` health, attempt count, affected way samples and retry policy; the publication manifest includes it. Partial, contradictory or unverified evidence marks the stage geometry incomplete even though acquisition finished. Dedicated repair scheduling is deferred: recovery uses the next existing stage refresh, normally after 14 days, under unchanged 50 MB/run, 100 MB/day and time budgets. No bare-way repair query can introduce new service eligibility. Operator-triggered refreshes remain subject to the same limits. This patch does not initiate a worldwide reacquisition.

A narrow exact-way query to the configured endpoint succeeded on 2026-10-07 after two earlier server-busy responses. The [sanitized actual response fixture](../tests/fixtures/service-geometry/README.md) preserves 31 ordered node IDs and coordinates, OSM dataset time and way metadata, and is tested through the resolver. This validates that complete response layout; synthetic tests cover gaps and contradictory responses. The dedicated `check-service-geometry-browser.mjs`, called by the frequency browser job, exercises synthetic newest/shortened/gapped/unavailable/conflicting/pending source outcomes with real generated tiles and the production layer at z12/z16, equal width, all 28 frequency profiles and expired/missing headway fallbacks. These synthetic checks do not validate live regional coverage. Classifier changes, regional user-visible gap reporting and the original Paris/Normandy all-width regression remain open in #107/#112.

Storage was measured against [published service-data commit `ba3ffbb`](https://github.com/c933103/openrailwaystyle/tree/ba3ffbbfa24cb72d01a07022b526cced30b39cd7): 5,842 routes, 128,679 ways, and 496,758 simplified positions. Explicit unknown-provenance migration changes gzip9 size from 5,109,056 to 5,165,137 bytes (+1.10%); all geometry/memberships remain identical and a 500-way Japan subset produces 210 byte-identical tiles. This measures legacy migration only. The live 31-node fixture's single row grows from compact legacy 326 raw / 212 gzip9 bytes to raw-backed 2,025 / 881. A representative multi-region raw-source growth estimate remains open; the simplified archive cannot reconstruct original nodes, and single-row compression cannot establish a worldwide multiplier.
- The table records which stage found each route and each way's routes by stage; a stage's refresh replaces only its own part, so routes another stage found on a shared way stay.
- Each tile feature is one route on one way, with its place (`i` of `n`) among the routes on that way, so the style draws routes sharing a track side by side; ways run west to east so that a route keeps its side from one way to the next.
- With Service on the regional extract, the OSM scheduler runs timetable maintenance on main without fetching the Overpass table. The `service-routes` and `all` manual choices still run the fallback. Setting `DATA_SOURCES` to select `overpass` for `service-routes` restores automatic acquisition.
- When Overpass supplies Service, regions are fetched in the branch lines' stages and with the same mechanics (splitting, refresh every two weeks, the 20% guard), every six hours, after the branch lines, each run capped at 50 MB and no run once 100 MB were downloaded in 24 hours, so with the branch lines (up to 900 MB) the public server's guidance of about 1 GB a day holds.
- Capacity, busy-worker and full-queue diagnostics retry the same box, even when
  the error page also says "Gateway Timeout". Classification uses the full
  diagnostic while logs stay bounded. The existing five attempts, 1/2/3/4-minute
  retry waits and 15-second spacing between boxes remain unchanged. Exhausted
  retries preserve the pending queue and fetched partial data, recording failed
  response bytes in the same budgets; genuine query time/memory limits and
  incomplete JSON still use bounded spatial subdivision.

Each website build copies the tiles, `index.json` and `manifest.json` into `styles/data/service-routes/`. After frequency generation the build moves `service-routes.ndjson.gz` outside the site before measuring its size. The validation key still includes the exact table bytes. The frequency browser job restores the table from the selected commit and checks its length and SHA-256 before preparing fixtures. The public download remains in the `odbl-tables` release.

### Transport of the service table

GitHub rejects Git blobs over 100 MiB. Both service publishers keep a single
`service-routes.ndjson.gz` through 96 MiB. Above that threshold they split the
compressed bytes in their temporary publication directory into 80 MiB parts
(`.part-000`, `.part-001`, …, with a possibly smaller last part). The accompanying
`.parts.json` records schema 1, the total byte length and the complete SHA-256.
The writer verifies reassembly before dropping the temporary single file.
The staged refresh, site, timetable and ODbL readers accept either layout,
reject mixed or incomplete sets, and verify split lengths and checksum before
use. The reader bounds the total at 1 GiB. A missing table on an existing
branch stops the refresh. Tiles, table contents, release assets and hashes use
the original single gzip, without recompression.

To recover a table locally, fetch the intended data branch, then read its
`FETCH_HEAD` into a fresh directory with the helper from main.

```sh
git fetch --depth=1 origin service-data
mkdir service-snapshot
node scripts/service-table-parts.mjs restore service-snapshot
```

### Source-aware relation membership

Relation output is now `.r out meta`, separately from railway-filtered way
`out meta geom qt` output. Selector bounding boxes do not clip the declared
relation members. Each observation preserves dataset time, relation revision
and timestamp, relevant identity tags, the full ordered type/ref/role list and
up to eight source references; contributor identity and changeset fields are
omitted. A [sanitized actual relation response](../tests/fixtures/service-geometry/README.md#relation-member-metadata)
validates the 115-member metadata layout. Synthetic regressions cover reroutes
and contradictory evidence; this is not a claimed live reroute incident.

A declared member is not proof of railway eligibility. Only ways positively
returned by the existing railway-filtered acquisition establish eligibility.
Absent members remain unresolved even if another service provides their
geometry. Stop/platform roles remain excluded, and missing/malformed or
explicitly partial member lists cannot certify a removal. Complete empty lists
can. No acquisition selector, timetable matching or service classifier changes.

The newest verified source snapshot controls one coherent relation declaration
and its tags. Compatible repeats at that snapshot can combine observed track
eligibility. Older declarations cannot union their removed members back in;
shorter reroutes, role edits and removed labels take effect together. Conflicting
same-snapshot declarations and revision/member/tag contradictions are
quarantined. Persistent accepted watermarks prevent a later stage retirement
from reviving an older route. Other relations sharing the same track stay
independent. Unknown legacy memberships remain explicitly unverified until a
verified declaration replaces them; contradictory new unverified observations
are reported rather than interpreted as source chronology.

Accepted declarations and tags stay fixed during pending work. A new relation
without accepted evidence may draw its pending frontier. Commit, discard,
NDJSON resume and retired-Europe migration keep these boundaries. Way geometry
continues to use its separate source resolver. Pending new-way evidence cannot
leak into an accepted legacy route's memberships.

Verified complete declarations also retain a separate `supplemental` schema-1
evidence envelope in NDJSON. It records only bounded service-identity/context
tags: `brand`, `brand:wikidata`, `network:wikidata`, `operator:wikidata`,
`wikidata`, `network:short/full`, `operator:short/full`, `from`, `to`, `via`,
`interval`, `interval:conditional`, `duration`, `opening_hours`,
`public_transport:version`, `passenger`, `usage`, and
`gtfs:feed/feed_id/source/route_id` (the slash forms denote separate keys).
Other tags, contributor identifiers and changesets remain omitted. Values are
retained exactly, not normalized. Any non-string or over-1,024-code-unit value
withholds that observation's whole supplemental projection as unobserved,
never truncating a value or interpreting a rejected field as absent.

The envelope and its tag variants have separate SHA-256 content fingerprints.
Each variant is bound to the relation ID, version, timestamp and existing core
declaration key; its source references preserve the actual OSM dataset snapshot
and acquisition provenance. **No envelope means unobserved**, not that these tags
were absent at source. An old narrow observation cannot erase compatible richer
evidence, even at a newer snapshot of the same revision. A new revision never
inherits the previous revision's tags. The bounded envelope keeps two highest
revision identities (version, timestamp, then declaration-key order), two
deterministic contradictory tag witnesses per identity and eight source samples
per witness; it is not a full history or acquisition log. Contradictions remain
explicit in each revision's `conflict` flag and do not silently become a selected
classification. Pending evidence stays pending through resume and migration;
only commit changes accepted evidence, and discard preserves accepted bytes.

This repair does **not** widen the deployed core `tags` projection, fingerprint,
observation hash or persisted revision keys. It changes no route view, grouping,
membership eligibility, matcher, tile bytes, acquisition selector or diagnostic
schema. The separate `captureOsmServiceEvidence` helper and station-crosswalk
acquisition described in the [matching contract](timetable-matching-contract.md#osm-and-matching-inputs)
remain inactive. The archived 115-member fixture proves retention of Southern,
Epsom, London Bridge, `00:30`, `Q26334` and other observed context, **not** general
service eligibility. Raw positive/negative classification coverage and the
broader #109 acceptance remain unresolved; these fields alone are not sufficient
classification rules.

Geometry diagnostic schema 2 adds a `relations` schema-1 object with sorted
conflict, unknown-provenance, unresolved-member and pending-evidence relation
IDs, plus positively observed memberships whose retained table associations
are unavailable after stage retirement. This is distinct from unresolved
eligibility; a verified empty declaration remains complete. Affected older
stages have their persisted dependency-health status refreshed without
changing their acquisition attempts or original observed outcome.
Details are limited to 100 relations, 20 unresolved IDs per relation and
eight source references; full member declarations stay in NDJSON. Pending
details explicitly identify retained accepted evidence. These are unresolved
eligibility references, not confirmed missing track. Stage health includes
separate relation counts and repair reasons, so complete coordinates alone do
not certify complete service coverage. Acquisition and headway rebuild emit
the same summary. Existing refresh/day/run budgets and repair cadence stay
unchanged. Stored historical stage rows are retained as evidence, but publication
filters them through the accepted relation frontier.

The original Paris/Normandy all-width acceptance remains open under #107,
general classification/identity under #109, and user-visible regional gaps
under #112. No merge, deployment or fresh worldwide extraction is implied.

## ODbL download tables

GitHub Pages has a 1 GB site limit. Four large ODbL downloads use a separate public release. The scheduled publisher keeps these Overpass sources available.
- `lifecycle.geojson.gz` (from `rail-data`, joined from its parts);
- `crossings.tsv.gz` (`crossing-data`);
- `branch-lines.ndjson.gz` (`branch-data`);
- `service-routes.ndjson.gz` (`service-data`).

**Publish ODbL download tables** (`odbl-tables.yml`, `scripts/odbl-tables.mjs`) copies only these existing public data-branch tables into the release [`odbl-tables`](https://github.com/c933103/openrailwaystyle/releases/tag/odbl-tables). It runs after each producing workflow succeeds, on changes to itself, weekly and by hand. It does not acquire data from providers or change their schedules.

### Publication and cutover contract

1. Validate gzip and record the byte count, SHA-256, data branch and exact source commit. Every asset is named `SHA256-filename`; an uploaded asset is never renamed, overwritten or deleted by this workflow.
2. Reuse matching uploaded assets. Upload changed tables first and require GitHub's `state: uploaded`, `size` and `digest: sha256:…` metadata to match the locally staged bytes. Missing or mismatched metadata fails closed. See the [release-asset API contract](https://docs.github.com/en/rest/releases/assets#get-a-release-asset).
3. Commit a complete generation by uploading its `SHA256-odbl-tables.json` manifest **last**. The newest uploaded manifest with this suffix by asset ID is the scheduled generation pointer. All four table entries, their source/asset bindings and the manifest's own hash are required. Paginate the asset list; never assume the first page contains the current generation. A corrupt newest committed manifest is an error, not permission to silently fall back.
4. The existing `odbl-tables` workflow concurrency group serializes publishers. The publisher also checks for a competing committed manifest before and after its commit. Do not run independent manual publishers outside this group; the GitHub upload API does not provide a multi-asset transaction or compare-and-swap across these checks.
5. Pages resolves each layer independently. It can use the corresponding `lifecycle-extract-data`, `crossings-extract-data`, `branch-lines-extract-data` or `service-routes-extract-data` commit. Validation records each actual checkout or fetch and hashes the four gzip files before removal. It joins lifecycle parts in order and reads the restored Service table. That table remains in the reviewed artifact for the frequency and browser checks. Missing or malformed inputs fail validation.
6. After validation and browser checks, `publish-site-tables` runs only for deployable main builds. Pull requests and pushes marked `[hold-pages]` skip publication. This job has release write access, checks out the trusted source commit without persisted credentials and consumes only the four validated descriptors. It reuses verified assets, reads any missing table at its **exact commit**, verifies the selected bytes and publishes a deterministic schema 3 `SHA256-odbl-site-tables.json` manifest last. It shares the scheduled publisher’s concurrency group. The distinct suffix preserves the scheduled pointer.
7. The Pages deploy job retains read-only repository access. It still verifies the scheduled generation and independently reconstructs the site pointer from the validation output. It checks the exact site manifest bytes and all four remote table digests and sizes. Only then does it pin the Help links, remove the local Service table and upload Pages. Later branch changes or new releases cannot substitute a different set of files.

**First cutover:** before the first complete generation exists, the deploy gate fails and the previously deployed site remains live, with its existing local downloads. After the initial publisher succeeds, rerun **Validate and deploy world railway map** if its gate ran first. Do not bypass this gate or manually remove the old published downloads. Pull-request checks are fixture-only for this gate and do not create a release.

**Failures and recovery:** a failed table or manifest upload leaves earlier uploaded assets and their URLs intact. A manifest upload left in `starter` state is not committed. A retry may remove only a zero-byte `starter` at the exact expected hash-name, then upload it again; it cannot delete an uploaded version. If an upload response is lost, read and verify its metadata before deciding whether it failed. In the scheduled publisher a missing data branch retains its last verified entry; an initial missing branch prevents a complete generation. Other git/API failures stop the run. If a newest uploaded manifest or table is corrupt, investigate that generation before rerunning; do not treat it as absent or weaken the checks.

**Retention and costs:** previous uploaded versions remain available so older deployed/cached HTML does not acquire broken links. Identical table hashes are reused. The scheduled publisher adds a manifest when table content changes. A site adds one small manifest for each distinct combination of input hashes, branches and commits. Each changed table adds its compressed bytes, plus a small manifest for the new generation. This increases release storage/asset count over time; no automatic cleanup is introduced. Any retention change needs a separate reviewed migration that preserves consumers. Each metadata listing costs one release request plus one request per 100 assets. Deployment downloads only the two small manifests. Publication reads the existing data branches and uploads only missing hash-named bytes.

The data branches keep their copies, because other workflows read them. The original ODbL attribution and licence remain in the Help panel, manifest and release notes.

## Published data and caches

| Location | Contents | Updated by |
| --- | --- | --- |
| `rail-data` branch | Lifecycle archive parts, manifest, loading-gauge list and optional polar assets | `snapshot.yml` |
| `axle-data` branch | Compact railway axle capacity/load-category lookup and snapshot date | `axle-load.yml` |
| `street-data` branch | Street-running static tiles, index, manifest and GeoJSON | `street-running.yml` |
| `crossing-data` branch | Level-crossing table, region state, static tiles, index and manifest | `crossings.yml` |
| `heritage-data` branch | Historic-area static tiles, index, manifest and each region's elements | `heritage.yml` |
| `overpass-cache` release | Raw responses for rebuilding the lifecycle snapshot | `snapshot.yml` |
| `styles/data/` in the built site | Assembled published snapshots | `site.yml` |

Use the published snapshots for local development; [setup instructions](development.md#load-published-map-data) avoid a new worldwide extraction. The workflows are the executable source of truth for schedules and publishing steps; update this guide when they change.

## Worldwide station-point acquisition

The [station workflow](../.github/workflows/station-points.yml) checkpoints at
most one Overpass region per run. Only a complete generation is published to
`station-points-data`; in-progress records stay on `station-points-work`. The
[rendering contract](rendering.md#completed-worldwide-osm-station-marker-source)
describes the complete-only runtime integration and remaining coverage limits.

During site assembly, `node scripts/stage-station-tiles.mjs styles/data/station-points`
runs once on the fresh, verified release copy. It preserves the manifest and
z3 bundles for installed clients. It checks tile coordinates, layer and count,
then reads back every gzip file and compares the decoded bytes to the source.
Only then does it add `tilesV1` to the staged `index.json`. Its generation
identifies the source bundles and its coverage mask has one bit for each
of 21,824 possible tiles, in ascending zoom, row, then column order (low
bit first). The website reads `tiles/<generation>/<z>/<x>/<y>.pbf.gz`.
This adds a second compressed copy to the Pages size check. The data branch,
station selection, attribution, search sidecar and acquisition stay unchanged.

A complete generation is then kept current with changes instead of a new
cycle: each run makes one worldwide request for the changes since the
generation's database time (`changesSince` in its state, at first its cycle's
start), an Overpass augmented diff of the region query
(`stationChangesQuery`, `scripts/overpass-adiff.mjs`). Deleted stations and
ones no longer tagged as stations leave, changed ones replace their record
unless older, and new ones join; a result losing over 5% of the stations is
refused. The regions of a cycle are read over days, so the first changes
after a cycle, which start from its start, also drop any record edited after
it that they do not mention: that element matched the query at neither end,
so it was created and went again while the regions were read. A generation
A cycle keeps every element its query selects (`elements.json.gz` on
`station-points-work`, not published or deployed: type, id, version,
timestamp, tags and a node's position or a way's or relation's centre),
including ones the conversion makes no station of, and records `elements`,
`query` and its version in its state. The records are converted from those
elements on every run, so changed conversion code
(`scripts/station-point.mjs`) needs no download: the generation is
re-converted and published. Changes are applied to the elements. When the
query changes, a complete generation takes the changes of its own query,
then only the difference at their database time: the new query's ids
worldwide, and the newly selected elements by id (`stationSelectionQueries`,
`applyStationSelection`); a run failing after the changes keeps them. Only
when the difference needs over eight requests in all, or the queries cannot
be compared, does a new cycle start; an incomplete cycle of another query
also restarts. A cycle started before elements were kept has records only:
it is updated as before, and one made by another region query or record
conversion (`stationExtraction`: the query and `scripts/station-point.mjs`
with its imports) starts a new cycle, which keeps elements. GitHub refuses
files over 100 MB, so a run whose elements compress to over 90 MiB fails
rather than saving them. The generation is published, and the site redeployed, only when a
cycle completed, the changes altered its stations, or its tiles differ from
the last published ones (`publishedTiles` in the state, a digest of the tile
archives), as after a change to the tile code. A failed change request
keeps the generation and the next run asks again from the same time; its
age never starts a new cycle, since the changes make it exact.

The builder reads successful responses up to 15 MiB, and HTTP error diagnostics
up to a separate 64 KiB limit. An explicit executed-query timeout or memory-limit
diagnostic in a JSON remark or HTTP 5xx body checkpoints a geographic subdivision
for a later run. A busy dispatcher, generic gateway error, HTTP 429/503,
permission/syntax failure, truncated diagnostic or network abort retains the
same region. No outcome adds an immediate retry or publishes partial tiles.
The next generation asks for the regions the previous complete one fetched
(their boxes and split depth), so a region once subdivided for an executed-query
limit is not requested whole again every cycle.
`requestBytes` includes consumed error-body bytes. These decisions are exercised
against the actual executable in `tests/station-builder.test.mjs` with synthetic
responses and no public-provider requests. See the provider's distinction between
[admission limits and executed-query limits](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html).

## Curated major stations

The reviewed source is `styles/data-src/major-stations.json`; the build generates the versioned `styles/major-stations.geojson` and bundles the same data in `world.style.json` for the first upgrade from the previous installed worker. This initial list contains 181 independently checked priority candidates across ten regions. It is not the map's complete station inventory: provider stations fill the remaining space at zooms 4–6 beneath the curated hubs, including the provider copy of a curated identity. Zoom 3 retains the previous globe selection. The curated selection admits closer candidates at each regional band without deferring the previously selected hubs; collision placement determines the labels actually visible on screen. The band spacing and padding live in `MAJOR_STATION_DENSITY` in `scripts/major-stations.mjs`. Chicago Union, New York Penn, Tokyo, Taipei, Beijing and Shanghai retain their principal-hub priority; adjacent secondary terminals can remain deferred to the ordinary provider labels.

For edits, choose a passenger-network role first, then verify the OSM object and an independently linked Wikidata identity/coordinate. `mappedFeature` records whether the object is a railway/public-transport station or a station building; never relabel a stop area, bus terminal or subway point as heavy rail. Coordinates come from OSM nodes or Wikidata CC0 for mapped areas/buildings. Keep one plain `name` only as a human-readable maintenance note beside the coordinates; it is never emitted to map data. Do not store `name:*` translations here. Display names and translations are read from the identified OSM object at runtime. Keep type/ID aliases, country, metro, region, minimum eligibility zoom, manual priority, verification date and source/basis links. No passenger counts are asserted without a source. Cross-check the country against the station’s Wikidata `P17` claim and ISO country code (following a constituent country’s parent if needed); record `countryEvidence` and `countrySource`. The build rejects conflicts. Country checks cover every candidate. The Nigeria Lagos entry uses mapped Mobolaji Johnson Station; the unresolved Cusco candidate was excluded after a homonymous Philippine station was detected.

Run `npm run build` and commit both generated files, then `npm test`. Review derived tiers and the Chicago/NY/Tokyo sanity checks after changes; a newly verified candidate can defer a nearby label. Check globe zoom 3, regional zooms 4–6, language switching, source release at zoom 7 and station inspection. The runtime makes no Overpass, Nominatim or facility API calls to rank these stations. Curated hubs carry no names: the client names each hub in view from the provider's zoom-8 station tile, matched by OSM identity, as for other station labels; no OpenStreetMap API request is made, and the tiles requested are those holding the curated hubs in view. Cached one-time Wikidata and direct OSM object/selected-station-area reads were used for the identity audit; unresolved candidates were excluded.

See [Axle load](axle-load.md) for the new view, national class distinctions, source references and the 28-day snapshot refresh.

Curated hubs carry no names: the client names them from the provider's station tiles by OSM identity ([label rules](labels.md)). When the provider keys a hub's grouped station on an OSM object other than the curated one, add that object to the entry's `osmAliases`; the provider's station feature API lists every OSM object in a group.

## Railway signals and traction supplies

The Geofabrik traction build also reads station access nodes during its
signal pass. In a worldwide assembly the optional `signals/entrances/`
directory contains 64 JSON partitions by OSM node ID modulo 64. Each
partition records the assembly and its source date range. The build and
reader check the same schema, node type, version, partition and 384 KiB
limit. The signal manifest counts these records separately. Signal counts
and the two signal selections are unchanged. See the [access fields and
limits](rendering.md#station-access-points).

Older snapshots, incomplete builds and the Overpass fallback have no
access lookup. Never copy partitions from another generation into those
outputs. The independent entrance marker and OSM link still work.

The manual or code-change-triggered `traction-facilities.yml` workflow prepares
worldwide railway energy supply facilities, conductor rails and battery train
charging, electrification signals, and the railway signals omitted by the
provider's direction-dependent signal source. It adds no schedule. Every
world partition must complete before either dataset replaces `traction-data`;
partial/error Overpass responses are rejected. Complete raw regions are kept
for retries. The site workflow validates both manifests before copying
`power/` and `signals/` under `styles/data/traction/`.

Run `node scripts/build-power-facilities.mjs`, `node scripts/build-power-methods.mjs`
and `node scripts/build-signals.mjs` (which also builds the electrification
signals; `node scripts/build-electricity-signals.mjs` builds those alone, as a
fallback) for local maintenance. These builders use the public Overpass service; map
visitors only fetch the resulting static files. See [power facilities](power-facilities.md)
for the tag rules and primary references.

The combined signal builder honors `Retry-After` seconds or HTTP dates from every
response, including successful headers whose bodies later fail. The pause applies
to retries and later regions, using monotonic elapsed time so a wall-clock change
or early timer wake cannot shorten it. The existing 10-second request interval,
30-second retry backoff and three-attempt limit remain in place. A provider pause
over five minutes stops before another request instead of retrying early; a final
successful response can still complete the run when no further request is needed.
This is a per-run pause, not a durable cross-run cooldown or a provider-wide budget.

Crossings, signals, conveying/aerialways, the branch/Service fallback, staged power
methods/electricity-signals, street-running, axle-load, loading-gauge, polar,
historic-area and energy-facility builders share calendar-validated HTTP-date parsing.
Impossible dates and unknown or inconsistent weekdays are ignored, leaving each
client's existing backoff in place. RFC850 two-digit years use the rolling
50-year interpretation, and asctime dates are UTC rather than local time.
Changes to the shared parser are tracked as builder changes for its nine
scheduler datasets and by the axle-load workflow's existing push trigger.
Polar-fetch changes also belong to the lifecycle builder dependency list.
Existing schedules, serial run order, retry minimums, cache reuse and request,
byte and wait limits stay unchanged. This parser does not create a cross-run
cooldown or start a new acquisition by itself.

### Required aerialway snapshot at deployment

Aerialway geometry comes only from `aerialway-data`. The site build must fetch
that branch and validate its manifest, nonempty unique tile index and every
indexed compressed vector tile before publishing. Missing branches, failed
fetches, empty indexes and missing/corrupt tiles fail the build; they are not
replaced with an empty snapshot. This preserves the last successful deployment
when refresh data is unavailable. A new fork must publish its first valid
snapshot before deploying. The existing 5,000-feature acquisition floor and
zoom-12 contract are unchanged. This structural check does not claim complete
worldwide OSM coverage or freshness, and does not start a new extraction.

## Continuing a changed extract selection

`extract-rollout.yml` checks the working-copy index when the extract selection
changes on main. Missing inputs or stale regional/gap selection hashes start the
existing `osm-extract.yml` through its non-cancelling concurrency group. An active
run may refresh only gap tiles, so source identity does not establish that it can
update stale regional inputs. A full refresh is queued; unchanged working copies
retain the existing size, MD5 and filter reuse checks. This adds no recurring schedule and retains the two-region parallelism,
100 GiB plan cap and bounded gap requests.

A successful same-repository main extract run can continue to `osm-assemble.yml`
only when the loaded index was published by that run, has no missing planned
inputs and every entry matches the current selection. This assembly is queued
even if an older assembly of the same source is active: code identity does not
establish which input generation that assembly loaded. Failed or partial refreshes
do not advance. This preflight is dispatch readiness, not worldwide acceptance:
assembly still reloads and validates its inputs, and each dataset retains its
coverage, provenance and publication gates. An incomplete rollout remains visible
in Actions rather than replacing an accepted dataset. Manual workflow controls
remain available for dated refreshes and recovery.

### Resuming interrupted signal change partitions

The combined signal builder checkpoints successful augmented-diff responses and
executed-query subdivision decisions at each node of its existing bounded
quarter tree. A later failed quarter leaves the accepted region and both
published snapshots unchanged. The next run can reuse completed quarters only
when their exact query (region, start time and optional pinned end time) matches,
the response validates again, and its recorded acquisition time is neither
future-dated nor a week old. Resumed quarters keep the first accepted end time;
the completed region retains the earliest response acquisition time rather than
being relabeled fresh at restart. Corrupt, expired or mismatched records are
requested again through the existing request policy.

These are raw-response checkpoints in `.snapshot-cache`, preserved by the
existing workflow cache and durable response archive. Each quarter-tree node has
one overwriteable slot, so a new weekly generation does not accumulate new
files. Transport failures do not become subdivision decisions. Three attempts,
request spacing, Retry-After handling and maximum split depth are unchanged.
This reduces repeated successful queries after an interruption; it does not
make an unreachable provider reachable, publish partial coverage, add a workflow
or initiate production acquisition.

## Optional energy-network extract builder

Region acquisition writes a separate osmium expression for each
lifecycle key pattern (`*:power`, `*:industrial` and `*:resource`).
A comma list containing wildcards can miss all three, even when the
gap query includes them. An older region may hold some of the same
objects through other tags or relation membership. Refilter every
region before claiming coverage from the corrected selection. This
change preserves the gap query. The builder still checks the complete
keys and values, since osmium can pass longer keys such as
`disused:power:note` through the regional filter.

`osm-assemble.yml` publishes the independent railway snapshots before
replaying the optional civil-network build on a read-only runner. Pages
depends only on the railway assembly. A Pages-only retry skips the
replay. The separate job downloads the producing run's `index.json`
from `assemble-report`, checks its SHA-256 and reads the named
`osm-extract` release assets. This costs a second read of the filtered
files and a local reassembly. It makes no new requests to OSM providers.
Every region and the assembled PBF must match the original digests.
Missing, retired or changed inputs stop the experiment.

The candidate needs free scratch space next to its output. During the
input pass it writes sorted, compressed blocks of features and circuit
node references. Track coordinates stay in memory as double precision
values. The job resolves site members from the full assembly before it
classifies a site. A member can be outside the region containing its
parent. Neighbouring conductors must share a voltage, a frequency and
a node at an endpoint of at least one line. An explicit traction
facility can also supply evidence at an interior node. Spatial tile
boundaries do not break these connections.

Check progress records every million objects. `circuitVertices` counts
line and electrical pair combinations. `nodeReferences` counts their
junction entries and matching facility entries. `stagedBytes` measures
compressed blocks written so far in that pass. Allow additional space
for the next pass, the tile bundles and the export. The job builds each
zoom tier from complete classified features in their original order,
including the tile buffers and copies at the dateline. It keeps the
350,000-byte rejection threshold for each compressed bundle. A failed
run must leave the previous output intact. Use a fresh output path for
each attempt.

Check the candidate job summary and `energy-network-diagnostic`
artifact. The optional job can fail while the railway workflow succeeds.
Only a complete candidate that passes validation and viewport measurement
can produce the `energy-network-candidate-<run attempt>` artifact. Its
download contains one uncompressed `energy-network-candidate.tar` and a small
`energy-transfer.json` receipt, not individual bundle entries. Inspect the transfer receipt in the summary:
the upload alone is **not** a verified transfer. The job downloads the
specific artifact ID, matches the receipt against the local copy, checks
the archive digest and length, then streams
every regular entry without extracting it and compares the ordered paths,
sizes and SHA-256 digests with the original build. Bundle count and bytes
must also match the validated manifest. Allow disk space for one additional
tar file while the source data is present.

For a local recheck, place the original transfer input JSON from the
summary in `energy-transfer.json` and the downloaded tar in
`energy-readback/`. Run `python3 scripts/energy-candidate-archive.py verify`.
After an interrupted transfer, use the matching artifact ID if complete,
or repeat the optional job against its original assembly input. Do not
substitute a different assembly. A later attempt gets its own name.
Neither the diagnostic nor a verified candidate authorizes hosting,
publishing or displaying the civil dataset.

`node scripts/build-extract-energy-network.mjs assembled.osm.pbf assembled.osm.pbf.json output`
prepares civil power lines and multi-energy supply context from the shared extracts.
Its enlarged selection includes civil `power`, `industrial`, `resource` and selected
`man_made` features. Refresh the extracts and bounded gap tiles with that filter
before building: the assembly report must explicitly name the current region and
gap filters, and every region must be complete and current. Historical assemblies
without this provenance cannot certify the new dataset. The larger filter's real
download and storage cost remains to be measured within the existing limits.

The tag scan checks for a railway, power, industrial or man-made feature
at each lifecycle stage before constructing a separate set of staged tags.
An explicit type at any stage takes priority over a resource hint. Tracks
are selected independently, so a way can contribute to both inputs. The
scan does not certify complete geometry or a successful tile build.

The builder preserves raw fuel tags and separates explicit railway servicing from
[mapped site access](energy-evidence-followup.md). Only a present siding or spur
with positive length inside the site can promote an industrial area. Other
track intersections, 35 m adjacency and loading racks are recorded separately.
Track geometry wholly inside an area's hole is excluded. The builder resolves
junction, track, relation and rack evidence before partitioning features. It
uses compressed temporary runs, so allow room for staging and the final files.
Closed power circuits and pipelines remain lines. A mapped connection cannot
prove that a particular train draws power from a site.

The overview covers z5–7, context z8–11 and detail z12–14 with overzoom.
In these bands the writer includes features at and above their display
zoom. Schema 4 adds a separate equipment source at z20, alongside the
overzoomed detail. Only this source receives the dense panel records.
During classification the writer counts eligible individual panels and
collectors in buffered z14 bounds. It counts a feature once per cell, wraps
at the dateline and stops counting a cell once it exceeds 1,024 units.
A bounding box requiring over 64 cells stays at the ordinary threshold.
On replay, membership in any dense cell sets the display zoom for the
entire feature, including copies on neighbouring tiles and the export.
Panel bounds can overlap even when their exact footprints do not. A cell
count measures potential display density, never capacity or a precise
equipment inventory. Older or entirely sparse candidates need no new index.

The map applies the recorded minimum zoom. Each tier's index lists x/y keys at its
base zoom. When a compressed bundle reaches 350,000 bytes, keep its base tile
and divide the deeper tiles among the four child areas. Repeat until every
bundle fits. A single oversized tile still stops the build. Each tile retains
its original vector bytes. The export includes every classified feature.

A split candidate uses schema 3. Additional z/x/y keys in `children` point
to the finer bundles. Read the deepest matching ancestor, including the
tile itself. An area may have finer data without a tile at the base zoom.
Schema 2 candidates have only the base keys. The validator checks the index,
tile ownership, counts and sizes before use. The north-up estimate charges
all children of each intersected base area. A file under the size limit can
still belong to an over-budget view. Verify renderer demand separately using
[the energy viewport checks](energy-viewport-acceptance.md).

Candidate generation does not publish a snapshot or change the site's data
selection. Verify worldwide coverage, hosting capacity and viewport sizes
before enabling the optional layer.

### Station-search packs

A fresh worldwide station extract writes a build-only source with version-matched name translations and a digest of the canonical station table. The Pages job excludes both of these raw build inputs and assembles packed search data from the same immutable station ref as the map overlay. Older snapshots without the source continue to support existing search. The app does not fetch the search data until submission, and only accepts the exact byte range and generation it requested. A broad prefix or an unavailable index does not remove usable search results from other sources. Do not publish fixture or regional search data as a worldwide index.

The builder and the local search reader normalise whitespace and Unicode
composition for matching. A Latin query without diacritics can also find
spellings with them. Original names, script marks outside Latin and typed OSM
identities are preserved. Exact matches precede prefixes. Within either
group a direct spelling precedes alternatives, then distance breaks ties.
For a station with no primary name, the result keeps the selected language
when available. Otherwise it shows the full recorded spelling that matched
the query, with any reference in the detail line. This title belongs to that
search result only. It changes neither the saved station names nor the tests
for station identity. Remote facility and place searches receive the
submitted text as before.

The station index includes plain Latin alternatives in its existing prefix
and exact ranges. If the extra rows would exceed a range budget, direct
matches keep their range and its directory marks the key as limited. The
reader flags limited spelling coverage so users can refine their query. The build
generation changes with the matching rules. No extra request is needed.

### Regional dates in Help

For branch lines and service routes built in stages, **Data dates** reports the
oldest recorded stage completion. A refresh can retain the previous pass.
Stages without a usable completion date are counted separately. If none are
dated, the build date is identified as such. A completed acquisition can
still contain partial geometry. Extract builds use the oldest source timestamp.

For Overpass level crossings, the **oldest update watermark** is the earliest
time from which the next regional update must resume. Deferred regions keep
their previous rows and may have missed recent changes. Older manifests with
deferrals show the build date and deferred count because the start of the
attempted change query cannot establish what each region received.

The axle-load lookup carries its own update date. The civil energy network,
railway facilities, power methods and electrification signals have separate
publication schedules. When a Power manifest has regional source timestamps
and no explicit oldest source, Help uses the earliest recorded timestamp
and counts regions missing dates. The civil network can be unpublished even
when the railway layers are available.
