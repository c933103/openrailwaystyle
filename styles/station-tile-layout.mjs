// Shared dependency-free station delivery layout for build, recovery and browser.
// One tile must fit in the entire decoded cache. Leave room for growth
// beyond the largest current z3 tile (about 7.5 MiB).
export const STATION_TILE_LIMIT = 16 * 1024 * 1024;
export const COVERAGE_BYTES = (4 ** 8 - 4 ** 3) / 3 / 8;
export const stationTileOffset = (z, x, y) => (4 ** z - 4 ** 3) / 3 + y * 2 ** z + x;

export function coverageFor({generation, coverage}, count, bundles) {
  if (typeof generation !== 'string' || !/^[0-9a-f]{64}$/.test(generation) ||
      typeof coverage !== 'string' || coverage.length !== Math.ceil(COVERAGE_BYTES / 3) * 4) return null;
  let bytes;
  try { bytes = atob(coverage); } catch { return null; }
  if (bytes.length !== COVERAGE_BYTES) return null;
  const has = (z, x, y) => {
    const i = stationTileOffset(z, x, y);
    return Boolean(bytes.charCodeAt(i >> 3) & (1 << (i & 7)));
  };
  let found = 0;
  const parents = new Set();
  for (let z = 3; z <= 7; z++) {
    const n = 2 ** z;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (!has(z, x, y)) continue;
      found++;
      parents.add(`${x >> (z - 3)}/${y >> (z - 3)}`);
    }
  }
  if (found !== count || parents.size !== bundles.length || !bundles.every(key => parents.has(key))) return null;
  return has;
}

