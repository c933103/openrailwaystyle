# Atlas #591 — provider station-cluster identity candidate

Exact base `55a4567a9115425ba1ba7f4b144a919aa299b5d7`. Provider station clusters append mode/feature suffixes to typed OSM IDs; the Canvas matcher previously treated those suffixes as different station identities. This candidate normalizes only the typed OSM prefix for known provider station label groups, preserves original hit/detail IDs, distinct OSM objects and fallback when a label is not painted.

Exact baseline failed four new controls (22/26 passed); candidate passed 154/154 targeted Canvas, Mongolian and station-growth tests, including actual vt-pbf bytes through production localization, Canvas decoding, paint and hit selection. The immutable raw evidence is on the designated evidence branch at [4cd472c8](https://github.com/c933103/openrailwaystyle/commit/4cd472c8b3168a3199418fd1651f42ad039237cf).

The app token is `20261223-provider-cluster-identity` and service-worker shell generation is 140, after pending #662 generation 138 and #663 generation 139. Reconcile those pending generations before merge. Fixture-safe browser checks, exact-head CI and review remain required. No live, WebGL, complete-#591 or deployment claim.
