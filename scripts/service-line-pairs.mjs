// Directional declarations sometimes identify a stable line only together.
// A reference, even with a network and operator, does not by itself
// distinguish a marketed route from a single numbered train.
const code = /^[^0-9 ;]+ ?[0-9]+[a-zA-Z]?$/;
const keys = ['operator:wikidata', 'network:wikidata', 'from', 'to'];
export const pairQuery = 'rel[type=route][route=train]["public_transport:version"="2"]' +
  keys.map(key => '["' + key + '"]').join('') + '[ref~"' + code.source + '"]';
export const pairCandidate = t => t['public_transport:version'] === '2' && code.test(t.ref) &&
  keys.every(key => Object.hasOwn(t, key));
const item = value => /^Q[1-9]\d*$/.test(value);
export function direction(t) {
  if (!pairCandidate(t) || !/\p{L}/u.test(t.ref) || !item(t['operator:wikidata']) || !item(t['network:wikidata']) ||
      ![t.from, t.to, t.network, t.operator].every(v => typeof v === 'string' && v.trim()) ||
      t.from.trim() === t.to.trim() || /(^|;)(event|special|tourism|touristic|freight|goods|industrial)(;|$)/.test(t.service)) return null;
  return {from: t.from.trim(), to: t.to.trim(), operator: t['operator:wikidata'], network: t['network:wikidata']};
}

function reversedStops(a, b) {
  // A stop and its platform can represent the same call. Test the two
  // roles independently. Repeated calls on a loop have ambiguous order.
  for (const role of ['stop', 'platform']) {
    let furthest = -1;
    for (const key of a[role].keys()) {
      if (a[role].get(key) < 0) continue;
      const index = b[role].get(key);
      if (index === undefined || index < 0) continue;
      if (index < furthest) return true;
      furthest = index;
    }
  }
  return false;
}
function calls(members) {
  const calls = {stop: new Map(), platform: new Map()};
  for (const [i, m] of members.entries()) {
    const role = /^(stop|platform)(?:_entry_only|_exit_only)?$/.exec(m.role)?.[1];
    if (!role || role === 'stop' && m.type !== 'node') continue;
    const key = m.type + m.ref;
    calls[role].set(key, calls[role].has(key) ? -1 : i);
  }
  return calls;
}

// Derive the cross-relation evidence from accepted, current declarations.
// Never persist a pending observation as support for an accepted service.
// After retirement or a reroute, the former peer stops qualifying immediately.
export function confirmedDirections(entries) {
  const matches = new Map();
  for (const lines of Map.groupBy(entries, e => e.view.group).values()) {
    if (lines.length < 2) continue;
    const ordered = lines.sort((a, b) => a.view.relation - b.view.relation)
      .map(e => ({e, view: e.view, ...e.view.selection.direction, ...calls(e.members)}));
    for (const a of ordered) {
      const peer = ordered.find(b => b.from === a.to && b.to === a.from && b.view.ref === a.view.ref &&
        b.view.network === a.view.network && b.view.operator === a.view.operator &&
        b.view.colour === a.view.colour && reversedStops(a, b));
      if (peer) matches.set(a.e, {relation: peer.view.relation, version: peer.e.version,
        timestamp: peer.e.timestamp, snapshot: peer.e.snapshot});
    }
  }
  return matches;
}
