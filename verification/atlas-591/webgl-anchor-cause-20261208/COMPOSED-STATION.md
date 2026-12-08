# Experimental station composition

Extends the native bridge with an actual station shaper: derive the two
sub-layouts from the original Formatted text, preserve glyph paint section
indices on the original feature, and keep the Mongolian-only reference
box separate from the complete bilingual ink and collision box. The current
experiment places the companion laterally; that design still needs viewing
in multiple real candidate anchors, near an edge and on real station data.
The change is limited to variable-anchor station-name layers. Unsupported
runs, embedded images, line and other layers keep the original shaper.

The paired browser fixture loads the actual Atlas app and hash-pinned
MapLibre, then serves the renderer prototype from the local fixture origin
only. It retains the established request guards and synthetic data. The
stock version must reproduce displacement; the candidate must paint both
scripts clear of one another without moving the traditional column by more
than 1.5 CSS pixels in the five initial-frame variants. This comparison does
not yet validate full fallback, mixed identities, pan/zoom physics, edge
placement, or actual served-track geometry.

Local native-source verification: 144 of 180 fixture cases moved the
Mongolian glyphs under stock shaping; zero under the proposed shaper. All
144 mixed labels retained the original text identity and paint-section
indices, all glyph ink stayed inside the combined footprint, and the
non-station controls kept their old layout. The Lambda-style local
Chromium binary crashed with both stock and trial sites, so that run is
not browser acceptance. The branch-scoped hosted run tests both with the
normal Playwright Chromium installation.
