# Atlas #637 · local renderer evidence, 17 December 2026

Baseline 0689d079c27b7d13c1b61e8f09c55327e0f439f9, MapLibre GL JS 5.24.0 Atlas.12. Candidate SHA-256 eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8.

- [48 recorded runs](runs.jsonl) and [summary](summary.json) include 10 unmodified scalar-reference controls. All 20 held optional-font cases painted and exposed the ordinary station and shared rail before release. Gate durations were 664–754 ms in software Chromium 158.0.8127.0.
- [Regional faces](faces.json), [cmap audit](audit.json) and [simultaneous stacks](stacks.json) cover the 0.111 preview and a synthetic explicit-default mapping. Direct inspection compared 124,796 face/sequence entries across seven Sans Part 1 regions. Browser raster checks used SC and TC.
- [#588 control](progressive.log) confirms that waiting on a required glyph still blocks a shared tile. [GeoJSON ownership](ownership.log) and [Mongolian line placement](mongolian.log) are separate adapted browser checks. [Baseline](baseline.txt) records the unmodified checkout's test totals.
- [Build hashes](build.json) identify both vendor inputs and outputs. No production changes or provider requests. These results do not establish hardware timing or full-browser compatibility.
