// Display geometry only. Inspection and download use the original source.
// One tile covers 512 CSS pixels at its native zoom, or 8 extent units per
// pixel. Never thin a detail/equipment tile that will be overzoomed.
export const EXTENT = 4096;
export const displayStep = zoom => zoom < 12 ? 8 : 1;
export const styleFields = [
  'power_state', 'energy_domain', 'energy_line_style', 'energy_voltage',
  'energy_minzoom', 'supply_tier'
];
export const locator = 'atlas_energy_view';

const same = (a, b) => a.x === b.x && a.y === b.y;
const grid = (n, step) => Math.round((n + 64) / step);

// Interleave the two buffered coordinates. Adjacent first positions are
// cheap to store as differences. Use the source row to break ties.
function spread(n) {
  if (!Number.isInteger(n) || n < 0 || n > EXTENT + 128) throw Error('Invalid energy position');
  n = (n | n << 8) & 0x00ff00ff;
  n = (n | n << 4) & 0x0f0f0f0f;
  n = (n | n << 2) & 0x33333333;
  return (n | n << 1) & 0x55555555;
}
export function position({x, y}, step) {
  return spread(grid(x, step)) + 2 * spread(grid(y, step));
}

function gather(n) {
  n &= 0x55555555;
  n = (n | n >>> 1) & 0x33333333;
  n = (n | n >>> 2) & 0x0f0f0f0f;
  n = (n | n >>> 4) & 0x00ff00ff;
  return (n | n >>> 8) & 0x0000ffff;
}
export function coordinates(code, step) {
  return [gather(code) * step - 64, gather(code >>> 1) * step - 64];
}

// Retain corners farther than the tolerance from the actual segment,
// including switchbacks beyond either endpoint. Keep pathological inputs
// exact rather than doing unbounded quadratic work on the staging runner.
function simplify(points, tolerance) {
  const end = points.length - 1;
  if (end < 2 || end >= 4096 || same(points[0], points[end])) return points;
  const keep = new Uint8Array(points.length), stack = [0, end];
  keep[0] = keep[end] = 1;
  while (stack.length) {
    const j = stack.pop(), i = stack.pop(), a = points[i], b = points[j];
    const dx = b.x - a.x, dy = b.y - a.y, sq = dx * dx + dy * dy;
    let farthest = tolerance * tolerance, next;
    for (let k = i + 1; k < j; k++) {
      const x = points[k].x - a.x, y = points[k].y - a.y;
      const t = sq ? Math.max(0, Math.min(1, (x * dx + y * dy) / sq)) : 0;
      const distance = (x - dx * t) ** 2 + (y - dy * t) ** 2;
      if (distance > farthest) { farthest = distance; next = k; }
    }
    if (next !== undefined) {
      keep[next] = 1;
      stack.push(i, next, next, j);
    }
  }
  return points.filter((_, i) => keep[i]);
}

const area = ring => ring.reduce((sum, a, i) => {
  const b = ring[(i + 1) % ring.length];
  return sum + a.x * b.y - a.y * b.x;
}, 0);
const turn = (a, b, c) => Math.sign((b.x-a.x)*(c.y-a.y) - (b.y-a.y)*(c.x-a.x));
function simple(ring) {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    if (same(a, b)) return false;
    for (let j = i + 2; j < n; j++) {
      if (!i && j === n - 1) continue;
      const c = ring[j], d = ring[(j + 1) % n];
      if (Math.max(a.x, b.x) < Math.min(c.x, d.x) || Math.max(c.x, d.x) < Math.min(a.x, b.x) ||
          Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)) continue;
      if (turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0) return false;
    }
  }
  return true;
}

// Only short single rings. Split on a distant vertex, simplify each arc,
// then quantize relative to the exact first point. A small tank can be
// narrower than a pixel. Keep the original if the outline would collapse,
// cross itself, reverse winding or change area by more than one third.
function displayRing(points) {
  if (points.length < 3 || points.length > 80 || !simple(points)) return;
  const first = points[0];
  let path = points;
  if (points.length > 4) {
    let at = 1, farthest = 0;
    for (let i = 1; i < points.length; i++) {
      const distance = (points[i].x - first.x) ** 2 + (points[i].y - first.y) ** 2;
      if (distance > farthest) { farthest = distance; at = i; }
    }
    const arcs = [...simplify(points.slice(0, at + 1), 2).slice(0, -1),
      ...simplify([...points.slice(at), first], 2).slice(0, -1)];
    if (arcs.length >= 3) path = arcs;
  }
  const ring = [];
  for (const p of path) {
    const q = {x:Math.round((p.x - first.x) / 4), y:Math.round((p.y - first.y) / 4)};
    if (!ring.length || !same(ring.at(-1), q)) ring.push(q);
  }
  if (ring.length > 1 && same(ring[0], ring.at(-1))) ring.pop();
  if (ring.length < 3) return;
  const ratio = area(ring) * 16 / area(points);
  if (ratio >= 2/3 && ratio <= 4/3 && simple(ring)) return ring;
}

// Each path is delta-coded from the first position. A point that would
// move more than half a pixel per axis, a closed or folded line and all
// multi-ring polygons keep their original coordinates.
export function displayPath(source, type, parts, step) {
  const first = source[0];
  if (!first || type === 3 && !same(first, source.at(-1))) throw Error('Invalid energy path');
  const points = type === 3 ? source.slice(0, -1) : source;
  if (!points.length) throw Error('Empty energy path');
  const last = points.at(-1);
  if (step > 1 && type === 2 && (first.x-last.x)**2 + (first.y-last.y)**2 >= step**2) {
    const path = simplify(points, 6);
    const rounded = path.map(p => ({x:grid(p.x, step), y:grid(p.y, step)}));
    if (!same(rounded[0], rounded.at(-1)) && !rounded.some((q, i) => i && same(q, rounded[i - 1]))) {
      return {path:rounded, stride:step};
    }
  }
  // Preserve both endpoints of a subpixel line. Its interior can still
  // contain many samples of a straight run. Keep bends over 1/8 pixel.
  if (step > 1 && type === 2 && !same(first, last) &&
      (first.x-last.x)**2 + (first.y-last.y)**2 < step**2) {
    const path = simplify(points, 1);
    if (!path.some((p, i) => i && same(p, path[i-1]))) return {path, stride:1};
  }
  if (step > 1 && type === 3 && parts === 1) {
    const ring = displayRing(points);
    if (ring) return {path:ring, stride:4};
  }
  return {path:points, stride:1};
}
