// A z3 integer tile coordinate can be over 600 m off on either axis.
// Retain the two source coordinates modulo 0.012 degrees. This is wider
// than the coarsest station cell (360 / (8 * 4096) degrees). The marker
// selects the correct copy, independent of which zoom or buffer supplied
// it. A single integer stores both parts in the vector tile dictionary.
const SCALE = 1e6, PERIOD = 12000;
const low = degrees => ((Math.round(degrees * SCALE) % PERIOD) + PERIOD) % PERIOD;
export function stationLocationFields(lon, lat) {
  return {location_e6:low(lon) * PERIOD + low(lat)};
}

// The latitude span in inverse Mercator never exceeds the longitude span.
// Allow half a cell plus a microdegree for source and projection rounding.
const LIMIT = 180 / (8 * 4096) + 1 / SCALE;
function restore(degrees, value) {
  if (!Number.isFinite(degrees)) return;
  const result = (Math.round((degrees * SCALE - value) / PERIOD) * PERIOD + value) / SCALE;
  if (Math.abs(result - degrees) <= LIMIT) return result;
}

export function stationLocation(point, {location_e6:value}) {
  if (!Number.isInteger(value) || value < 0 || value >= PERIOD * PERIOD) return point;
  const lon = restore(point[0], Math.floor(value / PERIOD));
  const lat = restore(point[1], value % PERIOD);
  if (lon === undefined || lat === undefined || Math.abs(lat) > 90) return point;
  // Buffered stations can be in another world copy at the date line.
  const normal = lon < -180 || lon > 180 ? lon - 360 * Math.floor((lon + 180) / 360) : lon;
  return [Math.round(normal * SCALE) / SCALE, lat];
}
