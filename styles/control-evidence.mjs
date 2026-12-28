// Shared by the maintenance import and the map. Keep the generator
// independent of the renderer's labels, colours and other UI modules.
export const unprotected = ['tcb', 'twc']; // block methods without protection
export function protectionDeclaration(value) {
  const lower = value.trim().toLowerCase();
  if (['no', 'none', 'no train protection'].includes(lower)) return 'none';
  if (lower === 'yes' || unprotected.includes(lower)) return lower;
}

// Presence and absence refer to the whole way when used as list values.
// A generic yes alongside ATC and ATP is not a third system. Explicit
// absence alongside a named protection system cannot certify either claim.
export function resolveProtectionCodes(values) {
  const codes = [...new Set(values.filter(Boolean))];
  const named = codes.filter(code => code !== 'none' && code !== 'yes');
  if (codes.includes('none')) {
    const conflicts = codes.filter(code => code !== 'none' && !unprotected.includes(code));
    const methods = named.filter(code => unprotected.includes(code));
    return {systems: conflicts.length || methods.length ? methods : ['none'], conflicts};
  }
  return {systems: named.length ? named : codes, conflicts: []};
}
