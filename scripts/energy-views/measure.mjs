// Exact sparse sliding window. Charge every possible origin without
// constructing a z20 grid. Y increases monotonically, X wraps at the seam.
// Only an addition can set a new record. At the north edge the completed
// first window will include every nonnegative prefix.
import {PAGE, LIMIT, RANGE} from './format.mjs';
import {ENERGY_SOURCES} from '../energy-network-schema.mjs';

export function maximum(z, cells, length, columns, rows) {
  const width = 2 ** z, mask = width - 1;
  const order = Uint32Array.from(cells, (_, i) => i).sort((a,b) => cells[a] - cells[b]);
  const bytes = new Float64Array(width), counts = new Uint32Array(width);
  let top = 0, best = {bytes:0, tiles:0, origin:null};
  for (let i = 0; i < order.length; i++) {
    const at = order[i], cell = cells[at], y = Math.floor(cell / width);
    if (i && cell === cells[order[i - 1]]) throw Error('Duplicate energy tile');
    while (cells[order[top]] < (y + 1 - rows) * width) {
      const old = order[top++], size = length(old);
      for (let dx = 0; dx < columns; dx++) {
        const x = (cells[old] - dx) & mask;
        bytes[x] -= size;
        counts[x]--;
      }
    }
    const size = length(at);
    for (let dx = 0; dx < columns; dx++) {
      const x = (cell - dx) & mask;
      bytes[x] += size;
      counts[x]++;
      if (bytes[x] > best.bytes) best = {
        bytes:bytes[x], tiles:counts[x], origin:x + '/' + Math.max(0,y + 1 - rows)
      };
    }
  }
  return best;
}

// A width of W can cross ceil((W-1)/span) page boundaries including
// wrap. Charge even completely full pages in otherwise empty areas.
export function pageBound(z, columns, rows) {
  const width = 2 ** z;
  let pages = 0;
  for (let span = 4; ; span *= 4) {
    const count = n => Math.min(Math.ceil(width / span), Math.ceil((n - 1) / span) + 1);
    pages += count(columns) * count(rows);
    if (span >= width) break;
  }
  return pages;
}

export function measure(zooms, manifestBytes) {
  // Same flat viewport and two edge allowances as measure-energy-network.
  const width = 1365, height = 900, columns = Math.ceil(width/256)+2, rows = Math.ceil(height/256)+2;
  const tiers = [];
  for (const [zoom, {cells, length}] of zooms) {
    const peak = maximum(zoom, cells, length, columns, rows);
    const pages = pageBound(zoom, columns, rows);
    const detail = zoom === ENERGY_SOURCES.equipment.minzoom
      ? tiers.find(t => t.zoom === ENERGY_SOURCES.detail.maxzoom) : null;
    const metadata = pages * PAGE + (detail?.metadataBytes ?? manifestBytes);
    const paired = detail?.tileBytes ?? 0;
    // The manifest is the only response outside the fixed range layout.
    // Allow one complete failed response, including either tier at z20.
    const retryBytes = Math.max(manifestBytes, RANGE);
    const coldBytes = peak.bytes + paired + metadata;
    const bytes = coldBytes + retryBytes;
    tiers.push({zoom, origin:peak.origin, tiles:peak.tiles, tileBytes:peak.bytes,
      pages, metadataBytes:metadata, pairedTileBytes:paired, coldBytes, retryBytes, bytes, withinBudget:bytes < LIMIT});
  }
  return {viewport:{width,height,columns,rows,pitch:0,bearing:0}, budget:LIMIT, manifestBytes,
    kind:'cold north-up flat window with full directory pages and one retry', worldwideBudgetVerified:false,
    withinBudget:tiers.every(t => t.withinBudget), tiers};
}
