// Add individually addressable station tiles to the staged site. Older
// installations still read the original z3 bundles, including during rollout.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {gzipSync, gunzipSync} from 'node:zlib';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {validWorldStationSnapshot} from '../styles/station-world.mjs';
import {COVERAGE_BYTES, STATION_TILE_LIMIT, stationTileOffset} from '../styles/station-tiles.mjs';
import {bundleKey, decodeBundle} from '../styles/tile-bundles.mjs';

export async function stageStationTiles(root) {
  const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
  const index = JSON.parse(await readFile(join(root, 'index.json'), 'utf8'));
  assert.ok(validWorldStationSnapshot(manifest, index), 'Incomplete station snapshot');
  assert.ok(!Object.hasOwn(index, 'tilesV1'), 'Station tiles already staged');
  const coverage = Buffer.alloc(COVERAGE_BYTES);
  const hash = createHash('sha256');
  let tiles = 0, bytes = 0, bundles = 0;
  const tmp = await mkdtemp(join(root, '.station-'));
  const files = join(tmp, 'tiles');
  try {
    for (const parent of index.bundles) {
      const file = await readFile(join(root, '3', parent + '.bundle.gz'));
      assert.ok(file.length > 16 && file.length < 20 * 1024 ** 2, 'Invalid station bundle size');
      bundles += file.length;
      hash.update(parent).update(createHash('sha256').update(file).digest());
      const archive = decodeBundle(gunzipSync(file, {maxOutputLength: 128 * 1024 ** 2}));
      assert.ok(archive.size > 0 && archive.size <= 341, 'Invalid station bundle tile count');
      for (const [key, data] of archive) {
        const [z, x, y] = key.split('/').map(Number);
        assert.ok(/^[3-7]\/(0|[1-9]\d{0,2})\/(0|[1-9]\d{0,2})$/.test(key) &&
          x < 2 ** z && y < 2 ** z && bundleKey(z, x, y, 3) === parent, 'Invalid station tile key');
        const offset = stationTileOffset(z, x, y);
        assert.equal(coverage[offset >> 3] & (1 << (offset & 7)), 0, 'Duplicate station tile');
        coverage[offset >> 3] |= 1 << (offset & 7);
        assert.ok(data.byteLength > 0 && data.byteLength <= STATION_TILE_LIMIT, 'Invalid station tile size');
        assert.ok(new VectorTile(new Pbf(data)).layers.atlas_station_points?.length, 'Missing station point layer');
        const path = join(files, key + '.pbf.gz');
        await mkdir(dirname(path), {recursive: true});
        const compressed = gzipSync(data);
        await writeFile(path, compressed, {flag: 'wx'});
        assert.ok(gunzipSync(await readFile(path)).equals(data), 'Changed station tile bytes');
        tiles++;
        bytes += compressed.length;
        assert.ok(bundles + bytes <= 300 * 1024 ** 2, 'Station snapshot exceeds hosting budget');
      }
    }
    assert.equal(tiles, manifest.tiles, 'Station tile count does not match the manifest');
    const generation = hash.digest('hex');
    index.tilesV1 = {generation, coverage: coverage.toString('base64')};
    const json = JSON.stringify(index) + '\n';
    assert.ok(Buffer.byteLength(json) <= 65536, 'Station tile index exceeds the reader limit');
    // Advertise the generation only after every tile has passed readback.
    await writeFile(join(tmp, 'index.json'), json);
    await mkdir(join(root, 'tiles'));
    await rename(files, join(root, 'tiles', generation));
    await rename(join(tmp, 'index.json'), join(root, 'index.json'));
    return {generation, tiles, bytes, bundles};
  } finally {
    await rm(tmp, {recursive: true, force: true});
  }
}

if (import.meta.main) {
  const {generation, tiles, bytes, bundles} = await stageStationTiles(process.argv[2]);
  console.log(`Verified ${tiles} individual station tiles, ${bytes} bytes from ${bundles} bundle bytes, generation ${generation}`);
}
