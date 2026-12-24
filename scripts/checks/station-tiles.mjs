// Only the fixture's explicitly populated coordinates can return a tile.
import {gzipSync} from 'node:zlib';
import {COVERAGE_BYTES, stationTileOffset} from '../../styles/station-tiles.mjs';

export function stationTileFixture(index, entries) {
  const generation = '1'.repeat(64);
  const bits = Buffer.alloc(COVERAGE_BYTES), tiles = new Map();
  for (const [key, data] of entries) {
    const i = stationTileOffset(...key.split('/').map(Number));
    bits[i >> 3] |= 1 << (i & 7);
    tiles.set(`tiles/${generation}/${key}.pbf.gz`, gzipSync(data));
  }
  return {index: {...index, tilesV1: {generation, coverage: bits.toString('base64')}}, tiles};
}
