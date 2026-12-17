# Atlas #588 — partial admission without changing the cache budget

Dec 17 16:40 UTC. Exact main 0689d079c27b7d13c1b61e8f09c55327e0f439f9. The probe retains the dependency's native Point decoding, MVT feature sequence, layer properties, frame protection and 65,536-unit cache. It only changes the unit of admission from whole layers to contiguous feature batches; keys belong to an accepted tile object, never to bare coordinates. It assembles a transient result for each read, so fewer materialized geometries are not evidence of faster frames or lower heap.

## Node 24 replay, fixture rail layers only

| Camera sequence | Whole-layer decodes (features) | 16 per batch | 64 per batch | 256 per batch |
| --- | ---: | ---: | ---: | ---: |
| 40 steady pans at z13.1 | 40,418 | 29,810 | 30,395 | 30,434 |
| 40 steady pans at z12.95 | 120,720 | 83,904 | 85,152 | 90,144 |
| First unseen eastward view, settle and return | 7,344 | 7,399 | 7,396 | 7,436 |
| 12 rapid direction reversals | 17,824 | 14,832 | 14,993 | 15,008 |
| Fractional zoom, detail and back | 4,854 | 4,876 | 4,890 | 4,892 |

All 1,312 ordered tile-layer outputs matched the whole-layer arm in IDs, order, geometry and properties. All arms verified accepted payload replacement and stale tile reads after retirement. Largest admitted total observed: 65,530 units. At z12.95, 16-feature batches avoid 30.5% of feature decodes, but all the wins there come from the **first** of the two tiles; the second still decodes all 1,466 features per frame. First-time eastward transition and fractional/detail controls both regress slightly on feature counts. Smaller batches are not an unconditional advantage: admissions within one decoded source can occupy space the remaining view also needs.

**Do not ship based on this replay.** It does not run the mounted renderer, adjacent streams, actual admission competition with station/other layers, browser heap, network, or WebGL. The local Chromium executable could not open its required process socket on this run; no browser timings were recorded. Next, compare whole and chunked admission with every source visible in the mounted fixture. Include first-useful/settled frame, pan, rapid reversal, detail, per-source cache use, and actual browser heap, checking exact pixel and inspection equality. If gains remain, investigate retention keyed by the current visible working set to avoid order-dependent admission, rather than simply shipping a smaller chunk size. No production change or issue closure.

## Reproduce from verified off-machine inputs

The 09:40 evidence folder describes the fixture but does **not** contain `views.json.gz`. Rebuild the fixture without needing a browser: use [the pinned Tokyo pilot archives](https://github.com/c933103/openrailwaystyle/tree/eac652ad7aa852ef391da6dee3fd73186d541ba4/pilot-data/tokyo), rename the two content-addressed PMTiles files to `tracks.pmtiles` and `stations.pmtiles`, and use the restore script below. Its 44 exact tile coordinates and recorded byte/record counts come from every stage of the eight runs in `counts.json` inside [the 06:40 replay archive](https://github.com/c933103/openrailwaystyle/blob/d44c6bae5db0861fbaf11d851e836018def4c49d/verification/atlas-588/20261217-0640/replay.tar.gz). Tracks and stations derived from © OpenStreetMap contributors, ODbL.

Independent connector readback on Dec 17 verified the SHA-256 of both PMTiles archives, extracted all 44 tile payloads through the archived PMTiles directories, checked all archived lengths and all 12 railway request paths in the 16:40 results, and recovered the canonical uncompressed JSON SHA-256 `61a74dd902de3b48a8f817196f81ed3c3f768255a87bb60946c2fd94df62a61b`. The exact Node restore/replay and its gzip-byte comparison against the historical `4364792a04cb04415a103a4103414f47283a220182a78d7ffd3558787aa57c3f` were not run in this reconciliation. The decimal compressed size or gzip hash can depend on the generator; do not substitute the raw JSON digest for the historical gzip digest.

Copy the untouched `styles/flat-vector.mjs` (Git blob `e847c71945a39b3949bc82886872045f49f1d86e`) and `styles/flat-camera.mjs` (`1bab7c4b58f58bffac43eca3f9523a894a9b1c21`) from the pinned main commit into a clean replay directory. Run `patch flat-vector.mjs < admission-probe.diff` there. Install the published replay dependencies `pmtiles@4.2.1 @mapbox/vector-tile@1.3.1 pbf@3.3.0`. Save the script below as `restore-views.cjs`, run `node restore-views.cjs /path/to/pinned-archives`, then `node replay-node.mjs > replay.json`. The four arms' counters in `replay.json` should match the archived `results.json.gz`.

```js
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gzipSync } = require('node:zlib');
const { PMTiles } = require('pmtiles');
const { VectorTile } = require('@mapbox/vector-tile');
const Pbf = require('pbf');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const expected = { tracks: '4278ad807cf2a5ede57bbfb24ac1cd71d26061d446932cb8b2b7903baf7e7513', stations: '57bf3af7591e0075f0ed79f11a5fabf3e30fd49112c40b3b0a3c8d73662a1d0e' };
const expectedJson = '61a74dd902de3b48a8f817196f81ed3c3f768255a87bb60946c2fd94df62a61b';
const historicalGzip = '4364792a04cb04415a103a4103414f47283a220182a78d7ffd3558787aa57c3f';
// Exact path and [byte length, layer record count] from 06:40 counts.json.
const requests = [
  ["/tile/railway/12/3637/1612",165080,1552],
  ["/tile/railway/12/3637/1613",153310,1466],
  ["/tile/railway/12/3638/1612",224101,2204],
  ["/tile/railway/12/3638/1613",89587,865],
  ["/tile/railway/13/7274/3225",71464,658],
  ["/tile/railway/13/7274/3226",34508,321],
  ["/tile/railway/13/7275/3225",43207,371],
  ["/tile/railway/13/7275/3226",35117,302],
  ["/tile/railway/13/7276/3225",79072,744],
  ["/tile/railway/13/7276/3226",50447,450],
  ["/tile/railway/13/7277/3225",28969,268],
  ["/tile/railway/13/7277/3226",17270,169],
  ["/tile/railway/13/7278/3225",9426,86],
  ["/tile/railway/13/7278/3226",9596,103],
  ["/tile/railway/15/29099/12902",29722,254],
  ["/tile/railway/15/29099/12903",4203,28],
  ["/tile/railway/15/29100/12902",5590,40],
  ["/tile/railway/15/29100/12903",12098,103],
  ["/tile/railway/15/29105/12902",6178,42],
  ["/tile/railway/15/29105/12903",20760,182],
  ["/tile/railway/15/29106/12902",15341,136],
  ["/tile/railway/15/29106/12903",4868,32],
  ["/tile/stations/12/3637/1612",21927,120],
  ["/tile/stations/12/3637/1613",16053,80],
  ["/tile/stations/12/3638/1612",26874,138],
  ["/tile/stations/12/3638/1613",13914,65],
  ["/tile/stations/13/7274/3225",5855,28],
  ["/tile/stations/13/7274/3226",4602,21],
  ["/tile/stations/13/7275/3225",6023,30],
  ["/tile/stations/13/7275/3226",5069,21],
  ["/tile/stations/13/7276/3225",11673,52],
  ["/tile/stations/13/7276/3226",7617,36],
  ["/tile/stations/13/7277/3225",4608,21],
  ["/tile/stations/13/7277/3226",2854,15],
  ["/tile/stations/13/7278/3225",1248,5],
  ["/tile/stations/13/7278/3226",926,3],
  ["/tile/stations/15/29099/12902",1749,8],
  ["/tile/stations/15/29099/12903",1172,4],
  ["/tile/stations/15/29100/12902",1102,4],
  ["/tile/stations/15/29100/12903",922,3],
  ["/tile/stations/15/29105/12902",730,2],
  ["/tile/stations/15/29105/12903",2118,5],
  ["/tile/stations/15/29106/12902",1293,4],
  ["/tile/stations/15/29106/12903",1195,4],
];
function open(name) {
  const bytes = fs.readFileSync(path.join(process.argv[2] || '.', name + '.pmtiles'));
  if (sha256(bytes) !== expected[name]) throw Error('Archive checksum mismatch: ' + name);
  return new PMTiles({
    getKey: () => expected[name],
    async getBytes(offset, length) {
      const slice = bytes.subarray(offset, offset + length);
      if (slice.length !== length) throw Error('Short archive range');
      return { data: Uint8Array.from(slice).buffer };
    },
  });
}
(async () => {
  const tracks = open('tracks'), stations = open('stations');
  const data = { source: 'ODbL Tokyo geography PR589 eac652ad7aa852ef391da6dee3fd73186d541ba4', archiveSha256: expected };
  const received = {};
  const layers = { railway: 'railway_line_high', stations: 'standard_railway_text_stations', stationMed: 'standard_railway_text_stations_med' };
  for (const [url, length, records] of requests) {
    const [, , type, z, x, y] = url.split('/');
    const tile = await (type === 'railway' ? tracks : stations).getZxy(+z, +x, +y);
    const bytes = tile ? Buffer.from(tile.data) : Buffer.alloc(0);
    const count = tile ? new VectorTile(new Pbf(bytes)).layers[layers[type]]?.length ?? 0 : 0;
    if (bytes.length !== length || count !== records) throw Error('Tile receipt mismatch: ' + url);
    received[url] = { count, b64: bytes.toString('base64') };
  }
  const raw = JSON.stringify({ data, received });
  if (sha256(raw) !== expectedJson) throw Error('Rebuilt JSON differs from verified fixture');
  const gz = gzipSync(raw);
  fs.writeFileSync('views.json.gz', gz);
  const hash = sha256(gz);
  console.log({ tiles: requests.length, gzipSHA256: hash, historicalGzipMatches: hash === historicalGzip });
})().catch(error => { console.error(error); process.exitCode = 1; });
```
