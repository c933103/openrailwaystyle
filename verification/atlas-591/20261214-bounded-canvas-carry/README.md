# Station tile handoff: bounded detached point index

Evidence only, part of #591 and #588. Parent production main is
`6df8fb9a79712406df0596009170990e20539b74`. Its exact Canvas bundle was
verified against [production](https://github.com/c933103/openrailwaystyle/issues/591#issuecomment-7699056484).
The earlier [source and mounted witness](https://github.com/c933103/openrailwaystyle/tree/ec194605f1823e351e070d32098fc8a05fc7186c/verification/atlas-591/20261214-mounted-canvas-carry)
captures the relevant cause: changing source tile zoom retires every previous
request before its replacement is drawable, although station data already
covered the same ground. Do not retain network work or bitmaps to cover this.

The point candidate keeps the last ready same-revision typed point snapshot,
buckets it once per requested tile resolution, and reuses the exact frame when
plan and authoritative tiles are unchanged. It selects only dest rows that
are still pending; exact typed identities (including world copy), empty tiles
and failed canonical requests take precedence. One canonical error is terminal
in every wrap. A revision change, inactive source or zero-tile plan clears the
snapshot. A returned old resolution can also retain eligible points while its
tiles are pending. Snapshot cap: 4,096 visited records, 128 copies, 262,144
property units, 3 resolution indexes; oversized candidates use normal renderer
behavior, not a truncated arbitrary subset. This is not a CPU/memory ceiling
for vector decode or painter work; first tile capture can still invoke decode
and index work. Do not claim steady-frame timing from the isolated microbenchmark.

Mounted Chromium 156 and Firefox 157 (WebGL disabled in Firefox): real More
detail z10→z11, ground z10.3 fixed, 768 additional generated background station
features in the dense arm, actual native drag and reversal while both tiles
are held. Old production loses both target names and rim pixels, partial
arrival paints one; candidate retains both during drag/reversal and after
one arrival, then uses authoritative replacements. Dense FFX baseline was not
re-run; exact production Chromium is the dense negative, exact production
Chromium was also the sparse negative. Candidate sparse cases prove partial
arrival, authoritative empty and terminal failure, plus restoration. Inspect
result JSON for painted name calls and actual marker-rim pixel counts; no
physical-display or public-provider benchmark. An isolated 11-pair 3072-point
comparison against the previous prototype additionally measured layer calls
and geometry visits across 120 steady ready renders, 120 identical pending
renders and a left/right/left selection. Pure controls cover exact identity,
wraps, revision/visibility, empty/error, reversal, disjoint pan and safety
caps. No app branch, style, CI, Wasm, deployment or #587 change.

## Reproduce

On the exact parent, install the pinned Node dependencies and run `npm run build`.
Copy the earlier published `check-station-same-source-detail-browser.mjs` to
`scripts/` and the earlier prototype to `/tmp/earlier-station-carry.mjs`.
Copy this directory's four .mjs files to `scripts/`.

```sh
node scripts/check-station-carry-controls.mjs
node scripts/measure-station-carry-scans.mjs /tmp/earlier-station-carry.mjs scripts/station-inflight-carry.prototype.mjs
# Exact old production must fail the explicit continuity assertion.
ATLAS_EXPECT_CONTINUITY=1 node scripts/check-station-carry-dense-pan.mjs
# Check both the new dense and sparse arms; repeat with ATLAS_FIXTURE_ENGINE=firefox.
ATLAS_USE_STATION_CARRY=1 ATLAS_EXPECT_CONTINUITY=1 node scripts/check-station-carry-dense-pan.mjs
ATLAS_USE_STATION_CARRY=1 ATLAS_EXPECT_CONTINUITY=1 node scripts/check-station-same-source-detail-browser.mjs
```

Remaining acceptance: avoid redecoding by sharing the painter's actual decoded
points when admitting the snapshot; measure full app frame and heap overhead
on dense/mobile fixtures; check budget boundaries and served-track-required
anchor metadata. This is Canvas-specific. WebGL placement continuity and
source-to-served-track alignment are separate. Keep #591 and #588 open.
