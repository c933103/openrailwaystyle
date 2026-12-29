// Candidate acquisition must also return declarations we cannot positively
// identify. Only the subsequent decision may activate a route. Geometry
// always comes from the OSM members, never from this identity index.
import {direction, numericDirection, pairCandidate, pairQuery, urbanDirection} from './service-line-pairs.mjs';
import index from './service-line-index.json' with {type: 'json'};
export const trackMember = member => member.type === 'way' && typeof member.role === 'string' && !/platform|stop/.test(member.role);

const urban = /^(subway|light_rail|tram|monorail)$/;
const established = /^(commuter|urban)$/;
const urbanTrain = /^(suburban|city|metro|subway|light_rail)$/;
const passenger = /^(urban|suburban|commuter)$/;
const has = (t, key) => typeof t[key] === 'string' && t[key].trim().length > 0;
const lineClasses = new Map(Object.entries(index.lines));
if (index.schema !== 1 || !lineClasses.size || lineClasses.size >= 10001 ||
    [...lineClasses].some(([id, classes]) => !/^Q[1-9]\d*$/.test(id) || !Array.isArray(classes) || !classes.length ||
      classes.some(id => !['Q125209036', 'Q858485', 'Q520381', 'Q91908084'].includes(id))))
  throw Error('Invalid passenger line class index');
const trainLines = new Set([...lineClasses].filter(([, kinds]) => kinds.some(k => k !== 'Q858485')).map(([id]) => id));

// All values interpolated into QL are fixed regexes or checked Q numbers.
// Bound the extra train traffic. A broad route=train scan would fetch every
// long-distance departure and all its track ways on the public server.
export const SERVICE_SELECTS = [
  'rel[type=route][route~"' + urban.source + '"]',
  'rel[type=route][route=train][service~"' + established.source + '"]',
  'rel[type=route][route=train][service~"' + urbanTrain.source + '"]',
  'rel[type=route][route=train][passenger~"' + passenger.source + '"]',
  'rel[type=route][route=train]["network:metro"]',
  'rel[type=route][route=train][wikidata~"^(' + [...trainLines].join('|') + ')$"]',
  'rel[type=route][route=railway]["public_transport:version"][wikidata]',
  'rel[type=route][route=funicular]',
  pairQuery,
];
export const selectionVersion = 'passenger-lines-v4-' + index.responseHash.slice(0, 12);
export const previousUrbanVersion = 'passenger-lines-v3-' + index.responseHash.slice(0, 12);
// The reciprocal train rule is unchanged. Keep its exact prior inputs
// readable until the whole archived table has been observed again.
export const previousTrainVersion = 'passenger-lines-v2-' + index.responseHash.slice(0, 12);
export const selectionDescription = 'OSM urban rail and named passenger lines on their member tracks. Candidates include metro, light rail, tram, monorail, funicular, urban, line-linked or directionally paired train routes and public transport railway relations. Some stages can still have older selections.';

export function isServiceCandidate({type, tags: t}) {
  if (type !== 'relation' || t?.type !== 'route') return false;
  if (urban.test(t.route) || t.route === 'funicular') return true;
  if (t.route === 'railway') return Object.hasOwn(t, 'public_transport:version') && Object.hasOwn(t, 'wikidata');
  return t.route === 'train' && (established.test(t.service) || urbanTrain.test(t.service) || passenger.test(t.passenger) ||
    Object.hasOwn(t, 'network:metro') || trainLines.has(t.wikidata) || pairCandidate(t));
}

const tripKeys = ['train_number', 'train:number', 'ref:train', 'train:ref', 'trip_id', 'gtfs:trip_id'];
const inputs = [...tripKeys, 'network:metro', 'passenger', 'public_transport:version', 'usage', 'wikidata'];
const decision = (state, reason, kind) => ({state, reason, ...(kind ? {kind} : {})});
const accept = (kind, reason) => decision('included', reason, kind);
const hold = reason => decision('unresolved', reason);

// Persist new evidence separately from the original relation fingerprint.
// A missing decision on a legacy row must not be counted as a fresh check.
export function selectionEvidence(t, result) {
  return {version: selectionVersion, ...result,
    inputs: Object.fromEntries(inputs.filter(k => has(t, k)).map(k => [k, t[k]]))};
}

function passengerPath(members) {
  if (!Array.isArray(members)) return false;
  const stops = new Set(), platforms = new Set();
  let track = false;
  for (const m of members) {
    if (!Number.isSafeInteger(m?.ref) || m.ref <= 0) continue;
    if (/^stop(_entry_only|_exit_only)?$/.test(m.role) && m.type === 'node') stops.add(m.ref);
    else if (/^platform(_entry_only|_exit_only)?$/.test(m.role)) platforms.add(m.type + m.ref);
    else if (trackMember(m) && !/station|building/.test(m.role)) track = true;
  }
  // A stop plus its platform can represent one place.
  return track && (stops.size >= 2 || platforms.size >= 2);
}

export function selectService({tags, members}) {
  const t = tags || {};
  const {route, service, passenger: use, wikidata: item} = t;
  if (t.type && t.type !== 'route') return decision('excluded', 'not_route');
  if (!has(t, 'name') && !has(t, 'ref')) return hold('unnamed');
  if (/^(no|freight|goods)$/.test(use) || /^(freight|cargo|goods|industrial)$/.test(service) ||
      /^(freight|industrial)$/.test(t.usage)) return decision('excluded', 'non_passenger');
  if (tripKeys.some(k => has(t, k))) {
    if (urban.test(route) && has(t, 'gtfs:trip_id') &&
        !tripKeys.some(k => k !== 'gtfs:trip_id' && has(t, k)) && passengerPath(members)) {
      const candidate = urbanDirection(t);
      if (candidate) return {...hold('unconfirmed_line_code'), kind: route, direction: candidate};
    }
    return hold('trip_identifier');
  }
  if (urban.test(route)) return accept(route, 'urban_mode');
  const scope = has(t, 'operator') || has(t, 'network');
  const labelled = has(t, 'ref') && scope;
  const pt = /^[12]$/.test(t['public_transport:version']);
  const path = passengerPath(members);
  if (route === 'funicular') {
    if (/^(tourism|tourist|heritage)$/.test(service) || t.usage === 'tourism') return hold('tourist_operation');
    return path && pt && (has(t, 'network') || passenger.test(use) || established.test(service))
      ? accept('funicular', 'public_funicular') : hold('unknown_funicular');
  }
  if (route === 'railway') {
    // A physical railway may also have a name, number, operator and stations.
    // Require a PT itinerary and independent evidence for a public route.
    // The weaker high-speed line class also requires a named OSM operator.
    if (!path || !pt || !has(t, 'name')) return hold('no_passenger_itinerary');
    if (trainLines.has(item)) return accept('rail', 'named_passenger_line');
    if (lineClasses.get(item)?.includes('Q858485') && has(t, 'operator'))
      return accept('rail', 'branded_high_speed_itinerary');
    return hold('infrastructure_or_line');
  }
  if (route !== 'train') return decision('excluded', 'outside_rail');
  // A short numeric route code is common on urban services. A departure
  // marker or long train number requires stronger evidence than that code.
  const ref = String(t.ref || '').trim(), name = String(t.name || '').trim();
  if (/(?:[#№]|\b(?:train|no\.?)\s+)\s*\d{3,}\b/iu.test(name) && (!ref || /^\d+$/.test(ref)) ||
      /^\d{4,}$/.test(ref) || /^\d{3,}(?:\s*;\s*\d{3,})+$/.test(ref)) {
    const candidate = path && numericDirection(t);
    if (candidate) return {...hold('unconfirmed_line_code'), kind:'commuter', direction:candidate};
    return hold('possible_train_number');
  }
  if (established.test(service)) return accept('commuter', 'urban_service');
  if (!path) return hold('no_passenger_itinerary');
  const urbanUse = urbanTrain.test(service) || passenger.test(use);
  const longDistance = /^(national|international|high_?speed|long_distance|night)$/.test(service);
  if (longDistance && urbanUse) return hold('conflicting_service');
  if (urbanUse) return accept(service === 'light_rail' ? 'light_rail' : /^(metro|subway)$/.test(service) ? 'subway' : 'commuter', 'urban_use');
  if (has(t, 'network:metro') && labelled && !longDistance && !/^(event|special|tourism)$/.test(service))
    return accept('commuter', 'metro_line_code');
  if (trainLines.has(item) && scope && has(t, 'name') && (has(t, 'ref') || pt))
    return accept('rail', 'named_passenger_line');
  const candidate = direction(t);
  if (candidate) return {...hold('unconfirmed_line_code'), kind: 'rail', direction: candidate};
  return hold('unknown_passenger_line');
}

export function selectionSummary(routes) {
  const reasons = {}, states = {included: 0, excluded: 0, unresolved: 0, unassessed: 0};
  for (const route of routes) {
    const check = route.selection;
    if (check?.version !== selectionVersion) { states.unassessed++; continue; }
    states[check.state]++;
    reasons[check.reason] = (reasons[check.reason] || 0) + 1;
  }
  return {version: selectionVersion, states, reasons};
}
