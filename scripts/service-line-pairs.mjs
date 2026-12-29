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
function endpoints(t) {
  if (!item(t['operator:wikidata']) || !item(t['network:wikidata']) ||
      ![t.from, t.to, t.network, t.operator].every(v => typeof v === 'string' && v.trim()) ||
      t.from.trim() === t.to.trim() || /(^|;)(event|special|tourism|touristic|freight|goods|industrial)(;|$)/.test(t.service)) return null;
  return {from: t.from.trim(), to: t.to.trim(), operator: t['operator:wikidata'], network: t['network:wikidata']};
}
export function direction(t) {
  return pairCandidate(t) && /\p{L}/u.test(t.ref) ? endpoints(t) : null;
}

// A numbered commuter line may use "Train" in the route name. Keep it
// pending until a second declaration supports the entire calling pattern.
export function numericDirection(t) {
  if (t['public_transport:version'] !== '2' || !/^\d{3,}$/.test(t.ref) ||
      !/^(commuter|urban)$/.test(t.service) || (t.wikidata !== undefined && !item(t.wikidata))) return null;
  const ends = endpoints(t);
  return ends && {...ends, numeric: {service:t.service, line:t.wikidata ?? null}};
}

// A trip ID identifies one trip. Two different trips can also explicitly
// identify the same urban route in the same feed, even when the platforms
// and stop positions on opposite tracks have disjoint OSM IDs.
const single = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 &&
  value.trim() === value && !value.includes(';');
export function urbanDirection(t) {
  const ends = endpoints(t), feed = t['gtfs:feed'] ?? t['gtfs:feed_id'];
  const route = t['gtfs:route_id'], trip = t['gtfs:trip_id'];
  if (!ends || t['public_transport:version'] !== '2' || t.usage === 'tourism' ||
      ![t.ref, feed, route, trip].every(single) ||
      (t['gtfs:feed_id'] !== undefined && t['gtfs:feed_id'] !== feed) ||
      (t.wikidata !== undefined && !item(t.wikidata))) return null;
  return {...ends, urban: {feed, route, trip, line: t.wikidata ?? null}};
}

function corroborates(a, b) {
  if (a.numeric || b.numeric) {
    if (!a.numeric || !b.numeric || a.operator !== b.operator || a.network !== b.network ||
        a.numeric.service !== b.numeric.service || a.numeric.line !== b.numeric.line) return false;
    // A single shared terminus, a pair of platforms or repeated calls on
    // a loop cannot attest the same full journey in opposite directions.
    if (a.stop.size < 3 || a.stop.size !== b.stop.size) return false;
    const opposite = [...b.stop.keys()].reverse();
    return [...a.stop].every(([key, i], n) => i >= 0 && b.stop.get(key) >= 0 && key === opposite[n]);
  }
  if (!a.urban && !b.urban) return reversedStops(a, b);
  return a.urban && b.urban && a.view.kind === b.view.kind && a.operator === b.operator && a.network === b.network &&
    a.urban.feed === b.urban.feed && a.urban.route === b.urban.route &&
    a.urban.line === b.urban.line && a.urban.trip !== b.urban.trip;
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
        b.view.colour === a.view.colour && corroborates(a, b));
      if (peer) matches.set(a.e, {relation: peer.view.relation, version: peer.e.version,
        timestamp: peer.e.timestamp, snapshot: peer.e.snapshot});
    }
  }
  return matches;
}
