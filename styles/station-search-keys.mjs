// Same-origin search packs: keys use code points, not UTF-16 offsets.
import {stationSpelling} from './station-spelling.mjs?v=20270101-canvas-range-snapshots';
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
// Current alternative spellings can locate an object. They are neither
// identity evidence nor an instruction to replace a primary map label.
// uic_name is the station's recorded railway name. UIC references
// and metadata about the name are separate fields.
export const stationAliasField = key => key==='uic_name' || /^(?:alt|official|short|loc|reg|nat|int)_name(?::[a-z]{2,3}(?:[-_][A-Za-z0-9]+)*)?$/.test(key);
// Search may use several current names. Never clip a name into a new
// alias or accept a partial entry from a list over the field limit.
export function railwayNames(tags) {
  const value=tags.uic_name;
  if(typeof value!=='string' || [...value.trim()].length>256 || /\p{Cc}/u.test(value)) return [];
  return splitNames(value).filter(name=>stationSpelling(name,tags));
}
function splitNames(value) {
  // OSM lists use semicolons. Keep escaped literal semicolons in a name.
  return (value.match(/(?:\\;|;;|[^;])+/g) || [])
    .map(part=>part.replace(/\\;|;;/g, ';').trim()).filter(Boolean);
}
export function stationAliases(fields) {
  const names = new Set();
  for (const [key,value] of Object.entries(fields)) {
    if (!stationAliasField(key) || typeof value !== 'string') continue;
    for (const name of key==='uic_name' ? railwayNames(fields) : splitNames(value)) names.add(name);
  }
  return [...names];
}
export function stationQueryKey(query) {
  const text = tidy(query), cp = [...text];
  if (cp.length < 2) return null;
  const word = LATIN.test(text);
  return (word ? 'w:' : 'i:') + cp.slice(0, word && cp.length >= 3 ? 3 : 2).join('');
}
// Secondary keys are stored in the ordinary prefix's directory.
export function stationExactKey(query) {
  const normalized=tidy(query), length=[...normalized].length;
  return length>=2 && length<=256 ? 'e:'+normalized : null;
}
// A narrower range for a limited prefix must still include matching
// longer labels. Use the same boundaries as the final results list.
export function stationSearchPattern(q) {
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return LATIN.test(q) ? new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}`, 'iu') : new RegExp(escaped, 'iu');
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
