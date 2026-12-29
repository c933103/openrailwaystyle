# Independent worldwide OSM railway reference (#181)

This reference prevents a failed live overview provider from removing mapped
major corridors at zoom 0–6, including a negative camera zoom. It is drawn
beneath every thematic railway layer: neutral grey in every view except
Infrastructure, which colours it from the reference's own mapped tags
(`highspeed=yes` high-speed, `usage=branch` branch line, otherwise Railway),
the same rules the live Infrastructure layer applies. These six backing
layers never supply speed, power, control, gauge, loading, axle or owner
colours. A separate Owner layer reads recorded names and colours from the
same verified tiles below z7. Native z6 backing tiles remain
visible through z7; existing z7+ detailed tracks draw above them. The reference
ends at z8 and does not replace close-zoom infrastructure or branch overlays.

## Source and publication boundary

The PBF downloader retains the planned byte bound. Its standalone elapsed-time
bound is 5,400 seconds; the continent workflow explicitly uses 18,000 seconds
inside a 360-minute job, leaving one hour for setup, processing and export. It checks both after every data chunk and at EOF, before checksum-complete
data can be promoted. A delayed EOF therefore cannot accept an over-time download.
An exceeded-bound error identifies byte, time, or both, with received and expected
bytes and measured GET elapsed seconds. The elapsed period includes opening the
GET response; the existing 90-second socket timeout still bounds blocking reads.
This is not a resumable-download mechanism or a fix for slow provider throughput.
Failures remove the partial file and cannot publish a source manifest. Offline
regressions execute the actual acquisition function with a blocked socket boundary,
including late EOF, exact bounds, checksum/truncation and transport-error controls.

The workflow allowance follows run [43893320392](https://github.com/c933103/openrailwaystyle/actions/runs/43893320392):
Europe, Asia, Africa and North America stopped after 90 minutes with respectively
12.90/35.45, 8.71/16.48, 6.85/7.96 and 7.18/19.55 GB received. At their measured
rates, complete transfers project to 247, 170, 105 and 245 minutes. The five-hour
ceiling provides about 20% margin over the longest projection, while keeping
at most two downloads concurrent and the original per-source/world byte limits.
Observed processing for the three nonempty successful regions took 20–59 seconds;
this does not guarantee the larger continents finish within the remaining hour.
A slower transfer or runner timeout still fails without publishing partial data.

PR #461 recovery pins 2026-11-14 in the pull-request planner only; scheduled and
production runs keep their normal date policy, and explicit manual dates retain
precedence. Other PRs are unaffected. That recovery explicitly checks run
43893320392 first, even beyond the recent-run search window, so a newer artifact
from a different date cannot hide its completed exports. New export artifact names include their source date, so the finder skips newer
wrong-date exports and continues searching. Legacy undated names are eligible
only from that explicitly identified recovery run and date. The assembly step
restores the builder's region directory names and rejects duplicate regions.
Repository identity, acquirer identity, expiration, size and downloaded-export
validation still apply. Recovery reuses complete continent artifacts
with matching acquirer bytes, dated source size/MD5 and export SHA-256. The
workflow override leaves the acquirer source unchanged, preserving eligibility
of the four successful exports. Failed partial PBFs from the old run were deleted
and cannot be resumed. Renewed execution requests only missing complete exports;
it does not automatically retry a failed download. The workflow change receives
a new generation fingerprint; reused source exports retain their original identity.

`mainline-reference.yml` acquires dated PBF exports from **all eight** Geofabrik
continent roots: Africa, Antarctica, Asia, Australia/Oceania, Central America,
Europe, North America and South America. These provider extracts include
complete crossing ways, including cross-border node references. Overlap is
deduplicated by OSM way ID and version; conflicting same-generation geometry
fails the build. The manifest records exactly this provider coverage, rather
than claiming a comparison against every object in the unfiltered planet.

Only `railway=rail|narrow_gauge` is eligible. Explicit `usage=main`,
`usage=branch` and absent usage remain distinct. `service=*`, inactive lifecycle
and other explicit usages are excluded from this major-corridor reference.
High-speed priority comes only from `highspeed=yes`. An absent high-speed tag
stays absent. No speed, power, control, gauge, owner, timetable or operational
state is inferred.

Low-zoom simplification of isolated short OSM ways can erase entire corridors.
The compiler therefore joins degree-two paths using **shared OSM node IDs**
and identical mapped classifications. It does not join coincident coordinates
or choose a path at a fork. Each rendered chain has a stable content ID, and
its archive lists every original way ID/version. Versioned normalized source
geometry is retained in `ways.ndjson.gz.part-*`; join the parts in their
manifest order before decompressing. All derived data remains ODbL 1.0.

One source generation must include all eight dated continents, valid checksums,
consistent source timestamps, complete geometry, indexed tile digests, actual
OSM acceptance controls and passing renderer checks. Partial downloads never
replace the previous live generation. The draft PR stages only
`mainline-preview-<PR number>` for each input-changing PR; reviewed main uses
`mainline-data`. Unchanged inputs can reuse accepted production data. Fork
pull requests upload verified reference artifacts with a read-only token;
site readiness selects an artifact from a successful exact-head build only when
its name also binds the current input fingerprint. A changed base can therefore
wait for a new artifact even when the PR head is unchanged. Site assembly still
independently revalidates the downloaded content and provenance, without
elevated fork writes. Repository-owned
preview branches are deleted when their PR closes. Cleanup reads the exact ref;
an absent preview is a successful no-op, while API/permission failures remain
failures. A deletion reporting that the ref disappeared is accepted only after
a fresh exact lookup confirms it is absent. Error text is never treated as an
existing branch. The same closed-PR and publication-concurrency guards apply. Site assembly
requires and verifies the complete generation before deployment. A SHA-256
fingerprint binds the published result to acquisition, compiler and renderer
acceptance inputs, including authored browser bundle entries. Package sources
are represented by the pinned lockfile, so the fingerprint is identical before
and after dependency installation. Site readiness waits for that fingerprint and pins the
verified data commit, so an older branch cannot satisfy a changed build.

### Reuse data, renew renderer acceptance

Data generation and application compatibility have separate fingerprints.
`dataInputSha256` covers acquisition/compiler sources and their local dependencies,
the whole package manifest/lockfile, and the **entire reference workflow file**.
This deliberately conservative contract binds plan-stage date/preflight policy,
tool installation, all inherited YAML settings, aliases and future workflow keys
without maintaining a second YAML parser. Renderer-only JavaScript/application
changes can reuse data, but any workflow edit or dependency-lock edit causes a
normal rebuild, even when that edit only affects acceptance orchestration.

An ordinary PR or push with the same data-generation fingerprint can pin the
existing `mainline-data` commit and reuse its complete generation. It skips
provider preflight/extraction and tile regeneration, preserves source dates,
coverage, hashes, original generation time and immutable geometry, and verifies
the stored tile/index/audit/acceptance bytes before proceeding. This still reads
the stored data from GitHub; it does not mean zero network transfer.

The existing whole-application `inputSha256` remains mandatory. The current
source must build and pass all 840 reference-renderer samples and 18 actual-Atlas
checks against the reused generation. Only then does acceptance recording bind
that fresh report to the current application digest. The original source snapshot
is never relabeled as freshly acquired, and old renderer acceptance cannot satisfy
a changed current application. Skipped extraction permits assembly, but normal
user/concurrency cancellation is respected through `!cancelled()`.

A legacy manifest without the data-generation fingerprint takes the normal
rebuild path once. There is no inferred legacy equivalence or old-source execution.
The snapshot builder creates data; fresh acceptance recording then binds both
current provenance keys. Invalid metadata and failed reads still fail closed.

Scheduled/manual refreshes, missing published data, or incompatible generation
inputs retain the existing acquisition path and fresh two-days-ago source policy
(unless an explicit date is supplied). Only actual reuse preserves the published
source date: a generator rebuild does not pin an old dated file that the provider
may already have removed. Existing size/checksum/coverage gates remain binding.

The site readiness job allows six hours rather than timing out during acquisition.
For builds that outlast that window, a trusted default-branch completion
workflow retries failed/timed-out site checks for the same current open PR
head, including forks and manually dispatched previews. It reads only GitHub
metadata; it never checks out fork code or executes an artifact.
It also handles a site failure that completes after the source callback,
retries only failed reference jobs, and permits one automatic retry per run.
The failed site's required input digest is retained in its job-step metadata.
Recovery requires a bounded, unexpired source artifact with that exact digest,
so an older tested base cannot consume the only retry. Renderer provenance also
includes the binary glyph fixture, the preview server, both build drivers and
their directly read station data. Changes to those inputs trigger new acceptance.
Both the source and site run must identify that PR; an empty fork association
requires a matching head repository ID and branch as well as its SHA, and
exactly one such PR across the complete open/closed history. Ambiguous histories
need a manual retry. An open PR sharing a closed PR’s SHA cannot authorize a
retry of the closed PR’s run.

The runtime pins the generation named in its manifest. Only an absent tile in
the verified complete index is empty. A manifest/index error, timeout, HTTP
failure, changed digest, oversized tile or decompression failure remains an
error. The independent layer cannot clear an OpenRailwayMap outage state.
Production refresh commits retain their parent history, so previous source
archives remain reachable. Publication retains the preceding generation's immutable render URLs for
one additional refresh; older source archives remain in their Git commits.
Sites omit archival source parts and serve only runtime assets and audits.

## Bounded acquisition and measurements

Each source is downloaded once per dated checkpoint, with two concurrent
continent jobs maximum. A PBF is limited to 48 GiB, a generation to 144 GiB of
PBF downloads, checked with eight HEAD requests and eight bounded MD5-sidecar
reads before downloading any PBF body. If the network or host is unreachable
or DNS reports a temporary failure, the whole plan has two extra connection
attempts (after 5 and 10 seconds, at most 18 attempts in total). Only the
failed lookup is retried against the same dated URL. HTTP errors, redirects,
timeouts, body read failures and invalid metadata stop planning. Each
continent must match the planned
byte count and provider checksum, including cached exports. An exported continent is limited to 4 GiB uncompressed, and the complete
tile set to 256 MiB compressed. Each tile is limited to 8 MiB decoded / 2 MiB
compressed. Source archives are split into approximately 40 MiB blobs; combined
source archives are limited to 512 MiB; two-generation publication is limited
to 1 GiB. Only current and previous render tiles are copied into the site.
Completed filtered exports are cached across retries and recovered from
same-acquirer Actions artifacts across branch cache scopes. Date, region,
exact PBF size, current provider MD5 and export SHA-256 are revalidated before reuse. Superseded PR builds
are cancelled. Raw continental PBFs
are deleted after filtering. A monthly scheduled refresh avoids a daily
world download; relevant source, renderer or application changes also trigger
acceptance builds. A missing dated export fails explicitly instead of silently
substituting a different date or source.

The manifest measures acquisition bytes and seconds per continent, filtered
export bytes, classified way counts, unique chain and represented-source-way
fractions by zoom (distinct from duplicated tile feature instances), largest
tile, total tile bytes, compiler duration and peak RSS. Browser review records
latency distributions for each geography, projection, zoom and device profile.
The exact 840-sample renderer report and 18 actual-Atlas theme/handoff checks
are retained in a content-addressed renderer acceptance JSON, with its path and digest
in the manifest. Site assembly requires this completed proof. No public
OpenRailwayMap tile is downloaded by this pipeline or its tests.
The cost inputs are measured transfer/storage bytes and runner time; monetary
cost depends on the account's bandwidth, storage and Actions rates.

## Acceptance checks

Synthetic unit/browser fixtures check parser failures, classification,
deduplication, shared-node topology, cycles, dateline splitting, buffered tile
edges, rendering filters, negative zoom, failed live overview tiles and the
z6–7 handoff. They make **no real-source completeness claim**.

The source build separately requires actual OSM ways at Beijing, Wuhan, Tokyo,
Seoul, Taipei, Mumbai, Moscow, Chicago, Toronto, London, Paris, Madrid, Berlin,
Milan, Warsaw, an Alpine crossing, Cape Town, Sydney, São Paulo and Kalgoorlie.
These are regression controls, not the acquisition boundary. Source geometry
and emitted tile chains are checked independently at z0–6. The browser checks
the corresponding chain identities and painted pixels at z−0.1/0/3/4/5/6/7,
in Mercator and globe views, with desktop Chromium, a compact Android-width
Chromium viewport and WebKit. These world views have 450-pixel map heights so
the flat camera can actually reach negative zoom; a taller-than-world flat
viewport otherwise clamps upward. Actual camera zoom is asserted. The Android
profile is not a physical-device test. On the globe, exact source IDs are
isolated before testing pixels because this renderer's feature query uses a
planar approximation that can omit visible northern geometry.

```sh
node scripts/build-mainline-snapshot.mjs mainline-input mainline-output
node scripts/verify-mainline-snapshot.mjs mainline-output
node scripts/check-mainline-reference-browser.mjs
MAP_BASE_URL=https://10671435.xyz/ node scripts/check-mainline-reference-browser.mjs --published
```

Before the published geometry checks, deployment compares the canonical public
reference manifest byte-for-byte with the manifest in the reviewed site artifact.
A valid older generation, or the same generation with older acceptance metadata,
cannot certify adoption. The expected bytes are read while the downloaded site
artifact is still staged, before the later source checkout. This check does not
change the data generation or declare it newly acquired.

The comparison makes at most 12 sequential first-party requests, with a
20-second request/body deadline and five-second pauses between failures (under
five minutes in total; the workflow step has a six-minute backstop). Redirects
are rejected. The response is cancelled if its streamed body exceeds the expected
manifest length. Failure reports expected/actual hashes rather than provider
payloads, leaves the publication outcome explicitly unverified, and does not
start another deployment or acquisition. Existing geometry/browser and tile-byte
checks still run after exact adoption succeeds. Offline tests cover stale valid
manifests, same-generation old acceptance, interrupted and oversized bodies,
HTTP failures, deadline cancellation and the workflow's artifact boundary.

The published check reads real first-party manifests, audits, renderer modules
and tile bytes. It replaces only the live thematic overview with an explicit
503 fixture; no public tile-server scraping is needed. Issue #181 remains open
until the complete worldwide dataset, reviewed code, successful deployment and
this published acceptance report are verified.

## Primary source conditions

- Geofabrik: <https://www.geofabrik.de/en/data/download.html>
- Complete ways / dated snapshots: <https://download.geofabrik.de/technical.html>
- Public Overpass commons: <https://dev.overpass-api.de/overpass-doc/en/preface/commons.html>
- OSM attribution / ODbL: <https://www.openstreetmap.org/copyright>
- Osmium export errors and metadata: <https://docs.osmcode.org/osmium/latest/osmium-export.html>

Geofabrik offers raw OSM extracts for download and reuse under ODbL with
attribution. Public Overpass guidance identifies world scraping by stitched
bounding boxes as inappropriate. This pipeline uses the export service and
local filtering instead of either public Overpass scraping or ORM tiles.

## Superseded production reference waits

The production site queue remains non-canceling. The reviewed default-branch
completion controller runs after a main reference succeeds or its own workflow
is updated on main (then it verifies an existing successful main reference).
It may release an older main revision only while its sole
active job is waiting for the exact reference digest, before any validation,
browser or deployment job exists. It requires a successful same-repository main
reference completion and a queued, running or already successful site run for
current main. It rechecks current main, candidate identity and all job pages
immediately before requesting cancellation. Active or queued validation and any
deployment job, PR/fork runs, failed startup jobs and uncertain API responses
remain untouched. A canceled obsolete wait is recorded as canceled, not passed.

This handles an older reference digest whose queued producer was superseded by
newer main commits. It does not waive current-head reference acceptance, alter
production concurrency, dispatch a replacement, or cancel an active deployment.
The controller reads trusted GitHub metadata only and never checks out source or
downloads artifacts. Its existing Actions write authority is retained; only
repository-content read access is needed to verify the current main ref.

### Thematic overview schema

Mainline ways retain the same speed, electrification, gauge, loading-gauge,
train-protection and operator normalization as branch lines. Missing values remain
absent; proposed/construction voltage stays in future fields. Chain assembly
joins segments only when every retained thematic field agrees, preserving
attribute boundaries instead of coloring a whole chain from its first way.
Infrastructure ownership comes from the mapped `owner` tag; `owner_color` uses
the same `ownerColor` function as the live Owner view. The separately retained
`operator` identifies operation. Operator-only ways keep ownership unknown.
Both the owner and its color survive chain projection and tile encoding.

The Owner overlay has its own visibility, picking and legend rules.
It shows only a nonempty name with a colour on an eligible main or
unclassified line below zoom 7. Explicit branch usage stays with the
branch source. A chain can span hundreds of ways. Details show the source
date, number of ways, owner and any operator. No chain ID links to a way.

The reference acceptance checks require all six previous backing layers
and one separate initially hidden Owner layer. The six layers retain their
own coverage, ordering, negative zoom, neutral paint and outage checks.
The seventh must have the expected source layer, zoom cutoff and sole
view. The owner filter is exercised against explicit, anonymous, missing,
branch and operator-only features. The same reader retains its verified
generation, shared reads, transfer and cache limits. Complete generation
validation remains mandatory.

### Production continuation of the dated recovery

After PR #461 merges, an ordinary main push first tries the accepted production
generation as before. If that cannot satisfy the current generator, recovery
reads the merged PR's immutable head source and computes its complete generator
dependency fingerprint. Only an exact match with the current generator retains
the November 14 source date and explicit legacy checkpoint run. This also applies
to subsequent main pushes while recovery is unfinished; it is not limited to
the merge commit. A different generator, another branch, an unmerged or foreign
PR, scheduled refresh, or explicit manual date does not acquire this recovery
policy. Failed metadata reads fail before acquisition.

This path returns `reuse:false`: it reuses raw dated exports, rebuilds the
complete world generation, and runs current validation and browser acceptance
before production publication. It does not copy or certify a PR preview as
production. Matching accepted production data takes precedence once available.
The main workflow retains its non-cancelling concurrency policy.
