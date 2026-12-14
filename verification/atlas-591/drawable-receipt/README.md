# Distinguish tile load, symbol placement, and actual station text paint

Issue #591. Application checkout 791e42819759bd9a99d35e5b1b27a492ba202f03;
packaged maplibre-gl-5.24.0-atlas.10.js
SHA-256 bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86.
Track/provider tiles, glyphs and basemap POIs are synthetic; no external
provider bytes. Chromium 156 headless software WebGL. This is not a performance
benchmark, real-provider outage, app change, or deployment.

Run the real app in the same loopback fixture, once per arm:

    npm run build
    p=verification/atlas-591/drawable-receipt
    CHROMIUM_EXECUTABLE=/path/to/chrome-headless-shell node "$p/run.mjs" stationary > /tmp/atlas-fade.json
    CHROMIUM_EXECUTABLE=/path/to/chrome-headless-shell node "$p/run.mjs" stationary-no-fade > /tmp/atlas-no-fade.json
    CHROMIUM_EXECUTABLE=/path/to/chrome-headless-shell node "$p/run.mjs" zero-paint > /tmp/atlas-zero-paint.json
    node "$p/assert-receipts.mjs" /tmp/atlas-fade.json /tmp/atlas-no-fade.json /tmp/atlas-zero-paint.json

For the immutable minimized receipts (render callbacks, tile lifecycle,
transport events, and no unrelated sample payload), run:

    node "$p/assert-receipts.mjs" "$p/fade.json" "$p/no-fade.json" "$p/zero.json"

The assertion selects witnesses, not a frame count or latency target.
Each real renderer callback pairs targeted framebuffer color readback with
raw typed station feature, native symbol instance/packed opacity, the
same-frame painter symbol fade parameter and the style's evaluated constant
opacity. Trigger is a real intercepted HTTP 503 followed by stationary
native recovery. No source reload or parameter mutation in the default arm.
The debug no-fade control changes only the fixture map's private fade
duration; the zero-paint arm changes only provider station text opacity
after normal labels have already appeared. Do not ship either manipulation.

| Independent witness | Native text pixels | Fallback pixels |
| --- | ---: | ---: |
| Default: loaded provider bucket, 7 quads uploaded, packed placement and opacity both zero | 0 | 0 |
| Default: provider listed by the query, intended placement 1, stored opacity 0, frame fade 0.0003 | 0 | 0 |
| Default: first positive provider color sample, frame fade about 0.234 | 81 | 0 |
| No renderer fade: first provider/fallback double-painted frame | 207 | 69 |
| Zero style opacity: provider query and fully placed packed glyphs remain | 0 | 0 |

MapLibre's same-frame text shader rejects total opacity below 0.1; even above
that threshold a real output can be clipped, occluded or transparent in an
atlas. See the package's src/webgl/draw/draw_symbol.ts draw guards,
src/symbol/placement.ts packed opacity and src/shaders/glsl/symbol_sdf.vertex.glsl.
A layer-level bucket can include several independently placed instances.
These observations are not an instruction to use GPU readback, any hard time
delay, or private CPU buffer iteration in production.

The old transport event can both retire fallback too early and admit an
overlap while sources settle. Removing fade only changes which failure can
be observed here. A real fix must decide old and new visibility together at
one renderer commit boundary (or use a jointly managed label source), with
typed identity and world copy held across ordinary retries. A purely external
load or query callback cannot grant that invariant. Leave transport health
independent. Verify both renderers, non-name city labels, unrelated same-name
stations, and explicit empty or withdrawn results before claiming closure.
