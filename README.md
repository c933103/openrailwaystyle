# Railway Atlas rail data

© OpenStreetMap contributors, under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). See [OpenStreetMap attribution](https://www.openstreetmap.org/copyright).

Derived from Geofabrik OpenStreetMap extracts assembled by Railway Atlas, generation 20261230T103450Z-52729781163. The manifest identifies the source dates. The data includes mapped and historic objects. It does not describe current train operation.

The complete derived database is this tree. Each digest addresses a gzip file under `objects/<first two hex digits>/<sha256>`. The manifest points to regional JSON directories. Each directory maps family/z/x/y to an index into files, the digests of ATB1 bundles of Mapbox vector tiles. See the railway snapshot build and decoder in [Railway Atlas](https://github.com/c933103/openrailwaystyle).
