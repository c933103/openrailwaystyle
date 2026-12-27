// Same-origin search packs: keys use code points, not UTF-16 offsets.
const LATIN = /[A-Za-z\u00C0-\u024F]/;
const WORD = /[\p{L}\p{N}]/u;
// Normalise matching text only. Keep the supplied label and the typed OSM
// identity unchanged. Never remove marks belonging to other writing systems.
export const stationSearchText = value => value.trim().replace(/\s+/g, ' ').normalize('NFC');
export const plainLatinName = value => value.normalize('NFD')
  .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC');
const tidy = value => stationSearchText(value).toLowerCase()
  .replaceAll('ſ', 's').replaceAll('ς', 'σ');
export const SEARCH_SCHEMA = 1;
export const SEARCH_CAP = 96 * 1024;
export const SEARCH_PACKS = 64;
export function stationQueryKey(query) {
  const text = tidy(query), cp = [...text];
  if (cp.length < 2) return null;
  const word = LATIN.test(text);
  return (word ? 'w:' : 'i:') + cp.slice(0, word && cp.length >= 3 ? 3 : 2).join('');
}
// Secondary keys are stored in the ordinary prefix's directory.
export function stationExactKey(query) {
  const normalized=tidy(query), length=[...normalized].length;
  return length>=4 && length<=256 ? 'e:'+normalized : null;
}
export function stationNameKeys(name) {
  const text = tidy(name), cp = [...text], keys = new Set();
  for (let at = 0; at + 1 < cp.length; at++) {
    const two = cp.slice(at, at + 2).join('');
    if (!LATIN.test(two)) keys.add('i:' + two);
    if (at && WORD.test(cp[at-1])) continue;
    if (LATIN.test(two)) keys.add('w:' + two);
    if (at+2 < cp.length) keys.add('w:' + cp.slice(at,at+3).join(''));
  }
  return keys;
}
export function stationKeyPack(key) {
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return ((h >>> 0) % SEARCH_PACKS).toString(16).padStart(2,'0');
}
