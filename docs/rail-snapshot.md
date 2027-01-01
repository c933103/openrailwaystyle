# Atlas worldwide railway publication

Railway Atlas builds the [rail dataset](https://github.com/c933103/openrailwaystyle/tree/rail-snapshot-data)
from the project's verified OpenStreetMap extracts. Each publication records
the input generation and the oldest and newest timestamps in the working
copies. A tile request tells us nothing about which provider is more current.

## Refresh and activation

The `rail-snapshot` job in [osm-assemble.yml](../.github/workflows/osm-assemble.yml)
runs after a successful main assembly. A main push touching the producer
starts just this job from the latest verified release. It does not change
what the region collectors select. An ordinary Pages-only retry leaves
rail production alone.

1. [input.mjs](../scripts/rail-snapshot/input.mjs) checks the current region
   selection, verifies every named asset against its SHA-256 and runs the
   existing assembler. On normal refresh it also requires the index and
   output SHA-256 from that specific assembly. Incomplete coverage or missing
   way nodes stop publication.
2. [build.sh](../scripts/rail-snapshot/build.sh) uses a pinned revision of the
   [OpenRailwayMap vector importer](https://github.com/hiddewie/OpenRailwayMap-vector/tree/8f4ef2057c175ad6d74e876d5b642036e31a19f3)
   to interpret the OSM data. The import runs in an isolated Docker network
   with a disposable PostGIS database. It requires no running ORM service
   and downloads no public map tiles. The upstream software retains its
   own licence. The published database contains data, not the importer.
3. [export.py](../scripts/rail-snapshot/export.py) records each completed
   layer in a fresh SQLite file. [pack.py](../scripts/rail-snapshot/pack.py)
   checks the input generation and exporter hash before writing any release.
4. [verify.mjs](../scripts/rail-snapshot/verify.mjs) reads every pack back.
   It checks content hashes, layer inventories, addresses, tile counts,
   extents and sample geometry in each layer. A failed job leaves the
   previously published pointer in place.
5. [publish.sh](../scripts/rail-snapshot/publish.sh) commits a complete data
   tree, then commits `current.json` pointing at that immutable revision.
   A single fast-forward of `rail-snapshot-data` exposes both. An identical
   release is a no-op. An older input or non-fast-forward update is rejected.
   Old revisions stay readable by maps opened before a refresh.

The data branch separates large binary packs from application checkouts
and the Pages artifact. Objects with equal bytes share Git blob identities.
Check the job's storage and transfer usage as the database grows. The first
measured generation used about 592 MB of compressed objects. A browser reads
only directories and packs for the area and layers it needs.

## Data contract

- `current.json` contains the `atlas-rail-1` manifest and its 40-character
  Git revision. At that revision, `manifest.json`, `provenance.json`,
  `counts.json` and the ODbL attribution in `README.md` describe the input
  and output. The complete derived database is available on the data branch.
- `regions` keys are `overview` below z5 and z5 tile `x-y` elsewhere.
  Every directory and pack is a gzip object at
  `objects/<first two hex characters>/<SHA-256 of compressed bytes>`.
  Limits are 128 KiB for the manifest, 4 MiB compressed and 16 MiB
  decompressed per object. A directory maps `family/z/x/y` to a numeric
  index in its list of pack digests. Packs are ATB1 bundles keyed by XYZ.
- Low zooms use native thematic lines at z0–6, stations at z4–9 and
  detailed track lines at z7–9. At z10 each parent stores the detailed
  layers together at z20 coordinate precision. This keeps station areas,
  track tags, platform references, boarding-edge lengths, signals, crossings
  and power equipment available for higher zooms.
- The working copies and importer determine coverage. Mapped objects and
  OSM source dates do not establish present train operation or complete
  agreement with a separately generated map.

For a read-only check on a data branch checkout, run
`node scripts/rail-snapshot/verify.mjs PATH_TO_DATA` from the application
checkout after installing its dependencies. Run
`node --test tests/rail-snapshot-publishing.test.mjs` for a small synthetic
publication to a temporary file-only Git remote, including rejection of
stale inputs and corrupt objects. A failed generation can be retried by
running the existing assembly on main with the current verified index.
