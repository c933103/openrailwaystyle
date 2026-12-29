// Shared by the maintenance import and the map. Keep the generator
// independent of the renderer's labels, colours and other UI modules.
// An operating method can coexist with automatic train protection.
export const operatingMethods = ['tcb', 'twc'];
export function protectionDeclaration(value) {
  const lower = value.trim().toLowerCase();
  if (['no', 'none', 'no train protection'].includes(lower)) return 'none';
  if (lower === 'yes' || operatingMethods.includes(lower)) return lower;
}

// Presence and absence refer to protection on the way when used as list
// values. An operating method can qualify either declaration.
// A generic yes alongside ATC and ATP is not a third system. Explicit
// absence alongside a named protection system cannot certify either claim.
export function resolveProtectionCodes(values) {
  const codes = [...new Set(values.filter(Boolean))];
  const named = codes.filter(code => code !== 'none' && code !== 'yes');
  if (codes.includes('none')) {
    const conflicts = codes.filter(code => code !== 'none' && !operatingMethods.includes(code));
    const methods = named.filter(code => operatingMethods.includes(code));
    return {systems: conflicts.length || methods.length ? methods : ['none'], conflicts};
  }
  return {systems: named.some(code => !operatingMethods.includes(code)) ? named : codes, conflicts: []};
}

// Train protection in provider-compatible slots, retaining concurrent
// railway:<system> tags rather than stopping at the first matching system.
export const PROTECTION_ORDER = ['etcs', 'ctcs', 'ktcs', 'kavach', 'ptc', 'etms', 'itcs', 'eatc', 'atacs', 'cbtc', 'saet', 'nexteo', 'atms', 'tmacs',
  'lzb', 'tvm', 'zsl90', 'kcvb', 'kcvp', 'sacem', 'ouragan', 'octys', 'als', 'acses', 'ases', 'atb', 'ls', 'evm', 'atc',
  'pzb', 'zub', 'zbs', 'zsi127', 'kvb', 'kvbp', 'tpws', 'ebicab', 'jkv', 'satp', 'tbl', 'asfa', 'scmt', 'ssc', 'atp',
  'aws', 'caws', 'zst90', 'shp', 'ats', ...operatingMethods];
// Variants share their parent's band and any explicit denial of the
// parent. M is the metro form of KTCS, not a numeric level.
const variants = new Map([
  ['etcs', ['1','2','3']], ['ctcs', ['0','1','2','3']], ['ktcs', ['1','2','M']],
]);
export function protectionDetails(tags) {
  const systems = [];
  const levels = new Map();
  function record(system, value) {
    systems.push(system);
    const allowed = variants.get(system);
    if (!allowed) return;
    const parts = String(value ?? '').split(';').map(s => s.trim().toUpperCase());
    if (!parts.every(level => allowed.includes(level))) return;
    if (!levels.has(system)) levels.set(system, new Set());
    for (const level of parts) levels.get(system).add(level);
  }
  const denied = new Set();
  const negative = value => protectionDeclaration(value) === 'none';
  for (const system of PROTECTION_ORDER) {
    const value = tags[`railway:${system}`];
    if (value === undefined) continue;
    const parts = String(value).split(';').map(v => v.trim()).filter(Boolean);
    // A denial of one system is local to that system. Keep both sides of
    // mixed tags until the list and the individual tags have been reconciled.
    if (parts.some(negative)) denied.add(system);
    const positive = operatingMethods.includes(system) ? v => v.toLowerCase() === 'yes' : v => !negative(v);
    if (parts.some(positive)) record(system, value);
  }
  // Only known unprefixed codes are folded to provider names. Country and
  // vendor prefixes remain distinct until an equivalence is established.
  for (const value of String(tags['railway:train_protection'] || '').split(';').map(v => v.trim()).filter(Boolean)) {
    const lower = value.toLowerCase();
    const declaration = protectionDeclaration(value);
    if (declaration) { systems.push(declaration); continue; }
    const base = lower.split('_',1)[0];
    const suffix = lower.slice(base.length+1);
    if (variants.get(base)?.includes(suffix.toUpperCase())) {
      record(base, suffix);
      continue;
    }
    if (!PROTECTION_ORDER.includes(lower)) { systems.push(value); continue; }
    const version = tags[`railway:train_protection:${value}`] ?? tags[`railway:train_protection:${lower}`];
    record(lower, version);
  }
  // One band per system. Retain multiple declared levels separately when
  // the input doesn't establish a single one, including conflicting tags.
  const extra = {};
  const evidence = resolveProtectionCodes(systems);
  const conflicts = new Set([...evidence.conflicts, ...systems.filter(system => denied.has(system))]);
  if (conflicts.size) extra.train_protection_conflicts = [...conflicts].join(';');
  const codes = evidence.systems.filter(system => !conflicts.has(system)).map(system => {
    const values = levels.get(system);
    if (!values) return system;
    if (values.size === 1) return system + '_' + [...values][0].toLowerCase();
    extra[system === 'ktcs' ? 'ktcs_variants' : system + '_levels'] = [...values].join(';');
    return system;
  });
  // The method occupies its band. Keep a separate explicit declaration
  // available for inspection without giving it a duplicate band.
  if (systems.includes('none') && !evidence.conflicts.length && codes.some(code => operatingMethods.includes(code))) {
    extra.train_protection = [...codes, 'none'].join(';');
  }
  return {codes, extra};
}

export const protectionStages = ['construction','planned','proposed','disused','abandoned','removed','razed','demolished'];
// Lifecycle prefixes belong to the equipment, independently of the track.
// Keep only direct system tags, the explicit list and its qualifications.
// Other namespaced keys (for example source:construction:railway:etcs)
// must never create a protection system. Sort keys, not list values.
export function protectionStageEntries(tags) {
  if (!tags || typeof tags !== 'object' || Array.isArray(tags)) return [];
  const entries = [];
  for (const key of Object.keys(tags)) {
    const match = /^([^:]+):railway:(.+)$/.exec(key);
    if (!match || !protectionStages.includes(match[1])) continue;
    if (!PROTECTION_ORDER.includes(match[2]) && !/^train_protection(?::.+)?$/.test(match[2])) continue;
    if (typeof tags[key] === 'string' && tags[key].trim()) entries.push([key, tags[key]]);
  }
  return entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}
