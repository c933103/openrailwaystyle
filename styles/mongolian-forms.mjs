// Shared by the shaping passes and glyph generation. Keep these values
// independent of map-controls.mjs so the label bundle needs no renderer
// recovery code. We use Plane 15 (U+F0000…) because the BMP
// private-use area belongs to the shaping layer's image sections.
// Letters without a selector: 0xF0000 + index*4 + form. Letters with a
// selector variant: 0xF0300 + (index*4 + form)*4 + (fvs − 1).
export const MONGOLIAN_FORM_FIRST = 0xF0000, MONGOLIAN_FORM_LAST = 0xF0DB0;
export const MONGOLIAN_FVS_CODEPOINTS = [0, 0x180B, 0x180C, 0x180D, 0x180F];
export function mongolianLetterIndex(code) {
  if (code >= 0x1820 && code <= 0x18AA) return code - 0x1820;
  if (code >= 0x11660 && code <= 0x1167F) return 139 + (code - 0x11660);
  return -1;
}
export function encodeMongolianForm(code, form, fvs = 0) {
  const index = mongolianLetterIndex(code);
  if (index < 0 || !(form >= 0 && form <= 3) || !(fvs >= 0 && fvs <= 4)) return null;
  return fvs === 0 ? 0xF0000 + index * 4 + form : 0xF0300 + (index * 4 + form) * 4 + (fvs - 1);
}
export function isMongolianFormCode(code) {
  return (code >= 0xF0000 && code < 0xF02AC) || (code >= 0xF0300 && code < 0xF0DB0);
}
export function decodeMongolianForm(code) {
  if (!isMongolianFormCode(code)) return null;
  let index, form, fvs;
  if (code < 0xF0300) {
    const rel = code - 0xF0000;
    index = rel >> 2; form = rel & 3; fvs = 0;
  } else {
    const rel = code - 0xF0300;
    index = rel >> 4; form = (rel >> 2) & 3; fvs = (rel & 3) + 1;
  }
  return {base: index <= 138 ? 0x1820 + index : 0x11660 + (index - 139), form, fvs};
}
