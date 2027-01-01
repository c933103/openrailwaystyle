// Local staging file only. A reference is an unsigned offset, length and
// SHA-256 of its first range. All multi-byte integers are little-endian.
// The first range starts with a 32-byte digest per subsequent range. Small
// blocks (including all directory pages) need no prefix or extra requests.
export const FORMAT = 'atlas-energy-views-2';
export const RANGE = 8192;
export const HASH = 32;
export const REF = 8 + 4 + 32;
export const PAGE = 2 + 16 * REF;
export const LIMIT = 350000;
export const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function reference(bytes, end) {
  if (bytes.length !== REF) throw Error('Invalid energy range');
  const fields = view(bytes);
  const start = Number(fields.getBigUint64(0, true)), size = fields.getUint32(8, true);
  if (!size || size >= LIMIT || !Number.isSafeInteger(start + size) || start + size > end)
    throw Error('Invalid energy range');
  return {start, size, sha256:bytes.subarray(12)};
}

// Two zoom levels per page. Use ordinary arithmetic for the 40-bit key.
// Odd zooms use only the first 2x2 quadrant in their top page.
export function address(z, x, y) {
  const width = 2 ** z;
  if (!Number.isInteger(z) || z < 5 || z > 20 ||
      ![x,y].every(n => Number.isInteger(n) && n >= 0 && n < width))
    throw Error('Invalid energy coordinate');
  let key = 0;
  for (let shift = (z - 1) & ~1; shift >= 0; shift -= 2)
    key = key * 16 + ((x >> shift) & 3) + 4 * ((y >> shift) & 3);
  return key;
}

export function child(page, slot) {
  if (page.length < 2 || page.length > PAGE) throw Error('Invalid energy page');
  const mask = view(page).getUint16(0, true);
  let offset = 2, size = 2;
  for (let i = 0; i < 16; i++) {
    if (mask & (1 << i)) {
      if (i < slot) offset += REF;
      size += REF;
    }
  }
  if (!mask || size !== page.length) throw Error('Invalid energy page');
  return mask & (1 << slot) ? page.subarray(offset, offset + REF) : null;
}
