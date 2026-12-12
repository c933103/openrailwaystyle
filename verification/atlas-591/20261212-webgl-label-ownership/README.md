# Native WebGL station-label ownership negative controls

Diagnostic for Atlas #591. This does not change app code, station geometry, typography, or hosting. Exact built MapLibre 5.24.0-atlas.10 from reviewed head `11ff91dd935a56ba517f961a21b755804b253a88`, merged as `791e42819759bd9a99d35e5b1b27a492ba202f03`; Chromium 156.0.8078.4 on SwiftShader. Both static assets and valid Latin glyph fixture are served from loopback. No map-service egress. The synthetic geometry separates centers enough to avoid incidental collisions unless the relevant arm intentionally superposes them.

- Two sources/two symbol layers, one GeoJSON source/two symbol layers, and one source/one symbol layer each render two labels for the **same** typed ID. Both separated projected windows contain glyph ink. A layer/source consolidation is not identity arbitration.
- Different station IDs with the same display name and distinct OSM types sharing one numeric ID must remain distinct. Both controls render independently.
- Normal collision can coincidentally hide a duplicate for a particular camera; when overlap is allowed, both records are again admitted at the same pixel. In the distance-separated cases the normal collision system still admits both. Do not mistake collision visibility for deduplication.
- If the curated label is outside the view, empty, or cannot place because it collides with an unrelated label, the provider label is actually painted. A simulated unconditional early claim, excluding the same typed ID from the provider source just because it is in the curated table, loses the label in all three cases. The unrelated-label collision control proves that nonempty text and a position in view are not sufficient.

This narrows the implementation requirement: select one owner by **typed identity and visible world copy at actual placement**, leave fallback available if the preferred candidate cannot render, and preserve independent real stations, unrelated place labels, marker and inspector. The current Canvas painter already claims aliases only after placing a valid visible label. The tested WebGL mechanism is a separate route; do not infer that copying an early dataset filter preserves the Canvas behavior, and do not infer that the native compositor's existing symbol keys encode our typed identities. MapLibre's source-side indexes are per style layer and are for cross-tile matching, not this ownership decision. Test actual screen paint, fast handoff/copy changes, language/font fallback, and non-local geometry before shipping.

Run in a directory with Playwright:
```sh
CHROMIUM_EXECUTABLE=/path/to/headless-shell node probe.mjs /path/to/exact/built/atlas
```
The probe hashes the assets and separately asserts rendered feature identity and native glyph ink (red unrelated label excluded). Each browser page and fixture uses the same version and viewport.
