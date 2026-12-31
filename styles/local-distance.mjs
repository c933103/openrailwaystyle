// WGS 84 surface at zero height. Coordinates are [longitude, latitude].
// Use the chord between Earth-centred points, with a short-arc correction.
// This is for local comparisons, not long journeys or walking routes.
const A = 6378137, F = 1 / 298.257223563, E2 = F * (2 - F);
const RAD = Math.PI / 180, MEAN_RADIUS = A * (1 - F / 3);
// At the equator the meridian has the smallest radius of curvature.
export const MIN_RADIUS = A * (1 - E2);

function meridian(point) {
  if (!Number.isFinite(point?.[0]) || !Number.isFinite(point[1]) || Math.abs(point[1]) > 90) return;
  const lat = point[1] * RAD, sin = Math.sin(lat);
  const n = A / Math.sqrt(1 - E2 * sin * sin);
  return [n * Math.cos(lat), n * (1 - E2) * sin];
}

export function localMetres(a, b) {
  const p = meridian(a), q = meridian(b);
  if (!p || !q) return Infinity;
  // The half angle also handles the date line and wrapped map copies.
  const half = Math.sin(((b[0] - a[0]) % 360) * RAD / 2);
  const chord = Math.sqrt((p[0]-q[0])**2 + (p[1]-q[1])**2 + 4*p[0]*q[0]*half**2);
  // At 500 m the chord is about 0.13 micrometres short. The change
  // in this correction across WGS 84 curvatures is under 0.003 micrometres.
  return 2 * MEAN_RADIUS * Math.asin(Math.min(1, chord / (2 * MEAN_RADIUS)));
}

// Include the exact boundary despite floating-point coordinate conversion.
export const withinRadius = (distance, radius) =>
  Number.isFinite(distance) && distance <= radius + 1e-6;
