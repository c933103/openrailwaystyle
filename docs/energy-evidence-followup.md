# Energy relationship evidence follow-up

This builder refinement uses the existing energy extract filter unchanged.
For an energy site to receive a rail-related outline, a mapped, present
railway siding or spur must extend into its interior. A crossing between
vertices counts. A single touch, a run along a boundary, a track entirely
inside a hole or a zero-length segment does not. The check excludes mapped
bridges, tunnels, nonzero layers, non-surface locations and ambiguous service
or railway values. A missing grade tag leaves grade separation unknown.
Trackside servicing features retain their explicit railway evidence.

The builder records geometric contact with other tracks and the existing
35 m adjacency test separately. It also records a present railway loading
rack intersecting the site. Neither a rack nor proximity establishes a
siding. These sites keep civil styling unless a qualifying siding or spur
also enters. Plants with such a track appear from zoom 6. Other plants
remain at zoom 9. A major-plant capacity threshold remains unspecified.

The derived `rail_sidings` value identifies one supporting way. The
`rail_served` flag on a site means mapped siding evidence only. It cannot
establish a continuous path to the wider railway, compatible rolling stock,
permission to enter, loading access, commodities carried or current service.
The inspector retains the qualifier. An absent flag or missing geometry
cannot establish that a site has no rail access.

An energy multipolygon must account for every boundary segment before a
fill or an intersection can be used. Open fragments, unassigned holes,
boundary points and nested outer relations can leave the perimeter
unresolved. In that case the optional build retains the mapped points
and member lines, labels the extent unverified and makes no spatial
siding or loading-rack claim. A label point or a generator without a
boundary role does not invalidate complete rings. For a network with
line members, equipment points do not extend those lines.

An explicit self-reference in a multipolygon cannot supply a ring. The
inspector reports it and only the independent member geometry can be
drawn. An empty result, other cycles, missing members, invalid coordinates
or a trace jumping across the date line stop the candidate. These checks
do not enable publication of the civil network.

Circuit evidence requires a shared OSM node with an explicitly traction-tagged
facility and matching voltage/frequency pairs, or an explicitly traction-tagged
line. Continuation requires a shared endpoint and the same electrical pair.
Semicolon pairs remain aligned; a scalar can apply across a multivalue list.
Missing or ambiguous values establish no matching pair. Parallel circuits sharing
only interior tower nodes and inactive facilities do not establish connectivity.
Only present circuits are traced; lifecycle networks retain their own tags.
This is mapped topology evidence, not a promise of usable or dedicated supply.
Mapped 16.6/16.7/25 Hz lines and explicitly traction-tagged lines appear from zoom 5.
Inferred connectivity retains separate circuit properties; it does not promote
a civil line's style or zoom level. Empty multivalue slots invalidate pairing.

Tests exercise mismatched pairs, missing values, shared endpoints, interior
crossings, inactive seeds, actual rack intersection, holes and visibility.
World data, memory limits and viewport bytes remain downstream rollout gates.
