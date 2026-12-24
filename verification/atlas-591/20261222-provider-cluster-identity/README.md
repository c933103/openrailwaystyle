# Atlas #591 — provider station-cluster identity candidate

Exact base `55a4567a9115425ba1ba7f4b144a919aa299b5d7`. Provider station clusters append mode/feature suffixes to typed OSM IDs; the Canvas matcher previously treated those suffixes as different station identities. This candidate normalizes only the typed OSM prefix for known provider station label groups, preserves original hit/detail IDs, distinct OSM objects and fallback when a label is not painted.

Exact baseline failed four new controls (22/26 passed); candidate passed 154/154 targeted Canvas, Mongolian and station-growth tests, including actual vt-pbf bytes through production localization, Canvas decoding, paint and hit selection. The immutable raw evidence is on the designated evidence branch at [4cd472c8](https://github.com/c933103/openrailwaystyle/commit/4cd472c8b3168a3199418fd1651f42ad039237cf).

The app token is `20261223-provider-cluster-identity` and service-worker shell generation is 140, after pending #662 generation 138 and #663 generation 139. Reconcile those pending generations before merge. Fixture-safe browser checks, exact-head CI and review remain required. No live, WebGL, complete-#591 or deployment claim.

## December 24 current-main integration

Replayed on exact main `c861eaada99510c1ae30b7b09577e02a58967e96`, preserving #635's style-resolution cache and Canvas continuity. Applying only the new identity tests to the exact main produced four failures (24/28 pass); applying the identity fix made 28/28 pass. No provider traffic: browser fixture loads exclusively from loopback.

The native browser ownership check now exercises suffixed IDs during pending, overlap, missing name, collision, recovery, retirement and a second recovery on the same Canvas scene. Before the fix the low and medium labels both paint in each clustered overlap/recovery; the candidate retains low fallback when higher-tier text is missing/colliding, but suppresses the redundant label after accepted higher-tier paint. The unrelated way and city remain distinct. Chromium 143 and Firefox 157 both fail the exact old source and pass all 13 phases on the candidate. Actual painted vertical Mongolian results in Firefox: 32 curated and 32 provider cases, with four anchor choices and eight text combinations. Exact old source fails the provider-column anchor; candidate passes all 64. Raw draw/hit/pixel bounds and old-source failure witnesses are in `20261224-native-replay.json`.

The current base uses generation 138. This draft carries app token `20261224-provider-cluster-identity` and planned shell 140. Active #667 and #662 have generation 139; their ordering and any additional shell promotions require reconciliation and fresh tests before enabling this draft. No change to main, WebGL, station geometry, density or deployment; #591 remains open.
