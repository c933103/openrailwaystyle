// A relation declaration is a source snapshot, not a bag of memberships.
// Keep returned railway eligibility separate: a declared, unreturned member
// never becomes drawable just because some other route has its geometry.
import {confirmedDirections} from './service-line-pairs.mjs';
import {selectionVersion, previousTrainVersion, previousUrbanVersion, trackMember} from './service-selection.mjs';
export {trackMember};
import {createHash} from 'node:crypto';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const time = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString().replace(/\.000Z$/, 'Z') : null;
const unique = values => [...new Set(values)].sort();
const refs = values => [...new Map(values.map(value => [JSON.stringify(value), value])).entries()].sort(([a], [b]) => a.localeCompare(b)).slice(0, 8).map(([, value]) => value);
const tagsOf = tags => Object.fromEntries(Object.entries(tags || {}).filter(([key]) => /^(type|route|service|ref|name|name:[^:]+|colour|network|operator)$/.test(key)).sort(([a], [b]) => a.localeCompare(b)));
const declarationKey = evidence => hash([evidence.version, evidence.timestamp, evidence.tags, evidence.members]);
// Supplemental identity/context is evidence, not a new classifier or a wider
// core declaration. Keep the deployed hashes and revision keys above unchanged.
// A missing envelope in an older table means unobserved, not source-tag absent.
const supplementalKeys = ['brand', 'brand:wikidata', 'duration', 'from', 'gtfs:feed', 'gtfs:feed_id', 'gtfs:route_id', 'gtfs:source',
  'interval', 'interval:conditional', 'network:full', 'network:short', 'network:wikidata', 'opening_hours',
  'operator:full', 'operator:short', 'operator:wikidata', 'passenger', 'public_transport:version', 'to', 'usage', 'via', 'wikidata'].sort();
const supplement = revisions => ({schema: 1, revisions, fingerprint: hash([1, revisions])});
function observeSupplemental(el, evidence) {
  // Only a complete, chronologically verified declaration can bind this
  // projection to an exact revision. No partial-source absence is inferred.
  if (!evidence.snapshot) return undefined;
  const tags = {};
  for (const key of supplementalKeys) if (Object.hasOwn(el.tags || {}, key)) {
    const value = el.tags[key];
    // Withhold the whole projection rather than manufacture absence or a
    // contradiction from a partially observed/malformed tag set.
    if (typeof value !== 'string' || value.length > 1024) return undefined;
    tags[key] = value;
  }
  const revision = {relation: el.id, version: evidence.version, timestamp: evidence.timestamp, declaration: declarationKey(evidence)};
  const variant = {fingerprint: hash([1, revision, tags]), tags,
    sources: evidence.sources.map(source => ({sourceSnapshot: evidence.sourceSnapshot, ...source}))};
  return supplement([{...revision, variants: [variant], conflict: false}]);
}
function reconcileSupplemental(a, b) {
  if (!a) return b;
  if (!b) return a;
  const revisions = new Map();
  for (const item of [...a.revisions, ...b.revisions]) {
    const key = JSON.stringify([item.relation, item.version, item.timestamp, item.declaration]), previous = revisions.get(key);
    if (!previous) { revisions.set(key, item); continue; }
    const variants = new Map();
    for (const variant of [...previous.variants, ...item.variants]) {
      const old = variants.get(variant.fingerprint);
      variants.set(variant.fingerprint, {...variant, sources: refs([...(old?.sources || []), ...variant.sources])});
    }
    const ordered = [...variants.values()].sort((x, y) => x.fingerprint.localeCompare(y.fingerprint));
    // Two deterministic witnesses suffice to keep a contradiction explicit;
    // duplicate replay cannot resolve it or grow the retained envelope.
    revisions.set(key, {...item, variants: ordered.length > 2 ? [ordered[0], ordered.at(-1)] : ordered,
      conflict: previous.conflict || item.conflict || ordered.length > 1});
  }
  // Keep two highest revision identities, not an unbounded history. The rank
  // is immutable (never acquisition time), so pruning is order-independent.
  const ordered = [...revisions.values()].sort((x, y) => y.version - x.version || Date.parse(y.timestamp) - Date.parse(x.timestamp) ||
    x.declaration.localeCompare(y.declaration) || x.relation - y.relation);
  return supplement(ordered.slice(0, 2));
}
export function observeRelation(el, json, source, view, returnedWays) {
  const sourceSnapshot = time(json.osm3s?.timestamp_osm_base), timestamp = time(el.timestamp);
  const version = Number.isSafeInteger(el.version) && el.version > 0 ? el.version : null;
  // Production uses un-clipped `out meta`, separately from way geometry.
  // Missing ref/type (e.g. geometry-only/clipped member shapes), malformed
  // lists and explicitly partial callers cannot establish negative evidence.
  const complete = source.relationMembersComplete !== false && Array.isArray(el.members) && el.members.every(m =>
    m && ['way', 'node', 'relation'].includes(m.type) && Number.isSafeInteger(m.ref) && m.ref > 0 && typeof m.role === 'string');
  const members = Array.isArray(el.members) ? el.members.filter(m => m && ['way', 'node', 'relation'].includes(m.type) && Number.isSafeInteger(m.ref) && m.ref > 0)
    .map(m => ({type: m.type, ref: m.ref, role: typeof m.role === 'string' ? m.role : null})) : null;
  const tags = tagsOf(el.tags), snapshot = sourceSnapshot && timestamp && version && complete && Date.parse(timestamp) <= Date.parse(sourceSnapshot) ? sourceSnapshot : null;
  const eligible = [...new Set((members || []).filter(m => trackMember(m) && returnedWays.has(m.ref)).map(m => m.ref))].sort((a, b) => a - b);
  const fingerprint = hash([tags, members, complete]);
  const reference = {observation: hash([sourceSnapshot, version, timestamp, fingerprint, eligible]), dataset: 'openstreetmap',
    ...Object.fromEntries(['endpoint', 'acquired', 'stage', 'pass', 'query'].filter(key => source[key] != null).map(key => [key, source[key]]))};
  const evidence = {schema: 1, snapshot, sourceSnapshot, version, timestamp, complete, tags, members, eligible, fingerprint, view, sources: [reference], conflict: false};
  return snapshot ? {...evidence, maxVersion: version, maxTimestamp: timestamp, revisionKeys: [declarationKey(evidence)], supplemental: observeSupplemental(el, evidence)} : evidence;
}
export function legacyRelation(view, eligible) {
  return {schema: 1, snapshot: null, sourceSnapshot: null, version: null, timestamp: null, complete: false,
    tags: null, members: null, eligible: [...new Set(eligible)].sort((a, b) => a - b), fingerprint: hash(view), view, sources: [], conflict: false, legacy: true};
}
export function reconcileRelations(a, b) {
  const evidence = reconcileSelections(a, b, reconcileDeclarations(a, b));
  const supplemental = reconcileSupplemental(a?.supplemental, b?.supplemental);
  return supplemental ? {...evidence, supplemental} : evidence;
}
// The original fingerprint intentionally omits supplemental tags. An
// identical declaration can consequently have contradictory service
// decisions. Avoid making eligibility depend on response order. Keep the
// declaration and its provenance intact while withholding that identity.
function reconcileSelections(a, b, evidence) {
  if (!a || !b || Boolean(a.snapshot) !== Boolean(b.snapshot) || a.version !== b.version ||
      a.timestamp !== b.timestamp || a.fingerprint !== b.fingerprint) return evidence;
  const x = a.view.selection, y = b.view.selection;
  if (!x && !y) return evidence;
  if (!x || !y) return {...evidence, view: (x ? a : b).view};
  if (x.version !== y.version) {
    // An older selector cannot settle a tie on the same declaration by
    // arriving first. Never override a more recent OSM observation.
    if (a.snapshot !== b.snapshot) return evidence;
    if (x.version === selectionVersion) return {...evidence, view: a.view};
    if (y.version === selectionVersion) return {...evidence, view: b.view};
    if (x.version === previousUrbanVersion) return {...evidence, view: a.view};
    if (y.version === previousUrbanVersion) return {...evidence, view: b.view};
    return {...evidence, view: x.version < y.version ? a.view : b.view};
  }
  const choice = ({view: v}) => [v.selection.state, v.selection.kind, v.group, v.selection.direction];
  if (JSON.stringify(choice(a)) !== JSON.stringify(choice(b)) ||
      x.reason === 'conflicting_classification' || y.reason === 'conflicting_classification') {
    const {key, relation} = evidence.view;
    return {...evidence, view: {key, relation, active: false, label: '', ref: '', names: {},
      selection: {version: x.version, state: 'unresolved', reason: 'conflicting_classification'}}};
  }
  if (a.snapshot !== b.snapshot) return evidence;
  return {...evidence, view: JSON.stringify(a.view) <= JSON.stringify(b.view) ? a.view : b.view};
}
function reconcileDeclarations(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (!a.snapshot || !b.snapshot) {
    if (a.snapshot || b.snapshot) {
      const known = a.snapshot ? a : b, unknown = a.snapshot ? b : a;
      const ignoredUnverified = refs([...(a.ignoredUnverified || []), ...(b.ignoredUnverified || []), ...unknown.sources]);
      return {...known, ...(ignoredUnverified.length ? {ignoredUnverified} : {})};
    }
    const key = item => JSON.stringify([item.view, item.fingerprint, item.sourceSnapshot, item.version, item.timestamp]);
    const selected = key(a) <= key(b) ? a : b;
    const conflict = a.conflict || b.conflict || a.fingerprint !== b.fingerprint;
    return {...selected, conflict, eligible: [...new Set([...a.eligible, ...b.eligible])].sort((a, b) => a - b), sources: refs([...a.sources, ...b.sources])};
  }
  const maxVersion = Math.max(a.maxVersion, b.maxVersion), revisionKeys = unique([...(a.maxVersion === maxVersion ? a.revisionKeys : []), ...(b.maxVersion === maxVersion ? b.revisionKeys : [])]);
  const lineage = {maxVersion, maxTimestamp: Date.parse(a.maxTimestamp) > Date.parse(b.maxTimestamp) ? a.maxTimestamp : b.maxTimestamp,
    revisionKeys: revisionKeys.length > 2 ? [revisionKeys[0], revisionKeys.at(-1)] : revisionKeys};
  const ignored = refs([...(a.ignoredUnverified || []), ...(b.ignoredUnverified || [])]);
  if (ignored.length) lineage.ignoredUnverified = ignored;
  if (a.snapshot !== b.snapshot) return {...(Date.parse(a.snapshot) > Date.parse(b.snapshot) ? a : b), ...lineage};
  const conflict = a.conflict || b.conflict || declarationKey(a) !== declarationKey(b);
  const selected = declarationKey(a) <= declarationKey(b) ? a : b;
  return {...selected, ...lineage, conflict, eligible: [...new Set([...a.eligible, ...b.eligible])].sort((a, b) => a - b), sources: refs([...a.sources, ...b.sources])};
}
const statusCache = new WeakMap(), eligibilityCache = new WeakMap();
export function relationStatus(evidence) {
  if (evidence && statusCache.has(evidence)) return statusCache.get(evidence);
  if (!evidence) return {status: 'unknown', snapshot: null, version: null, reasons: ['legacy'], unresolved: []};
  const reasons = [];
  if (!evidence.snapshot) reasons.push(evidence.legacy ? 'retained_legacy_relation' : 'unverified_relation');
  if (!evidence.complete) reasons.push('incomplete_member_declaration');
  if (evidence.conflict) reasons.push('relation_declaration_conflict');
  if (evidence.snapshot && (evidence.version < evidence.maxVersion || Date.parse(evidence.timestamp) < Date.parse(evidence.maxTimestamp))) reasons.push('relation_revision_regression');
  if (evidence.revisionKeys?.length > 1) reasons.push('relation_revision_conflict');
  if (evidence.ignoredUnverified?.length) reasons.push('ignored_unverified_relation');
  const eligible = new Set(evidence.eligible), unresolved = [...new Set((evidence.members || []).filter(m => trackMember(m) && !eligible.has(m.ref)).map(m => m.ref))].sort((a, b) => a - b);
  if (unresolved.length) reasons.push('unresolved_member_eligibility');
  const status = {status: reasons.some(reason => /conflict|regression/.test(reason)) ? 'conflict' : !evidence.snapshot ? 'unknown' : unresolved.length ? 'partial' : 'complete',
    snapshot: evidence.snapshot, version: evidence.version, complete: evidence.complete, reasons, unresolved};
  statusCache.set(evidence, status); eligibilityCache.set(evidence, eligible);
  return status;
}
// Declaration completeness is distinct from whether retained table rows still
// support its positively observed memberships after another stage retires.
export function relationCoverage(evidence, key, ways, stage) {
  const status = relationStatus(evidence);
  const unavailableMemberships = !ways || !evidence || evidence.view.active === false ? [] : evidence.eligible.filter(id => {
    const way = ways.get(id);
    const parts = stage ? [way?.next?.[stage] || []] : [...Object.values(way?.routes || {}), ...Object.values(way?.next || {})];
    return !parts.some(keys => keys.includes(key));
  });
  return {...status, unavailableMemberships, status: unavailableMemberships.length && status.status === 'complete' ? 'partial' : status.status,
    reasons: [...status.reasons, ...(unavailableMemberships.length ? ['retained_membership_unavailable'] : [])]};
}
// Accepted watermarks survive removal of a stage while another holds the
// relation. Pending work is visible only before any accepted declaration.
const frontierCache = new WeakMap();
function frontier(route, parts) {
  const inputs = Object.values(parts || {}).map(part => part.membership).filter(Boolean), cached = frontierCache.get(route);
  if (cached && cached.inputs.length === inputs.length && inputs.every((input, i) => input === cached.inputs[i])) return cached.result;
  const result = inputs.reduce(reconcileRelations, null);
  frontierCache.set(route, {inputs, result});
  return result;
}
export function acceptedRelation(route) {
  return route.evidence || frontier(route, route.stages);
}
// A retained contradiction can belong to an older declaration. Only the
// exact accepted revision can support the identity of a line.
export function currentServiceTags(e) {
  if (!e?.snapshot) return null;
  const key = declarationKey(e);
  const revision = e.supplemental?.revisions.find(r => r.relation === e.view.relation &&
    r.version === e.version && r.timestamp === e.timestamp && r.declaration === key);
  return revision?.conflict === false && revision.variants.length === 1 ? revision.variants[0].tags : null;
}
// Pairing is derived only from the accepted table. A saved peer on a
// downloaded row is never trusted on read. Rebuild it after the entire input,
// not every compressed chunk. Keep raw declarations and pending stages intact.
export function refreshLineEvidence({routes, ways}) {
  const entries = new Map();
  for (const route of routes.values()) {
    delete route.linePeer;
    const e = acceptedRelation(route);
    const choice = e?.view.selection;
    if ((choice?.version === selectionVersion ||
        (choice?.version === previousUrbanVersion && !choice.direction?.numeric) ||
        (choice?.version === previousTrainVersion && choice.kind === 'rail' && !choice.direction?.urban && !choice.direction?.numeric)) &&
        choice.reason === 'unconfirmed_line_code' && choice.direction &&
        ((!choice.direction.urban && !choice.direction.numeric) || currentServiceTags(e)) &&
        e.complete && e.timestamp && e.version && e.sourceSnapshot && e.members?.length &&
        relationStatus(e).status !== 'conflict' && Object.keys(route.stages).length &&
        // A watermark can survive the retirement of its last accepted
        // membership when a second region still has a pending observation.
        e.eligible.some(id => Object.values(ways.get(id)?.routes || {}).some(keys => keys.includes(route.key)))) {
      entries.set(e, route);
    }
  }
  for (const [e, peer] of confirmedDirections(entries.keys())) entries.get(e).linePeer = peer;
}
const confirmedViews = new WeakMap();
export function drawnRelation(route) {
  if (Object.keys(route.stages || {}).length || route.evidence) {
    const e = acceptedRelation(route);
    if (!route.linePeer || e?.view.selection?.reason !== 'unconfirmed_line_code') return e;
    const cache = confirmedViews.get(route);
    if (cache?.source === e && cache.peer === route.linePeer) return cache.value;
    const direction = e.view.selection.direction;
    const reason = direction.urban ? 'reciprocal_urban_route' :
      direction.numeric ? 'reciprocal_commuter_code' : 'reciprocal_line_code';
    const selection = {...e.view.selection, reason, state: 'included', peer: route.linePeer};
    const value = {...e, view: {...e.view, selection, active: true}};
    confirmedViews.set(route, {source: e, peer: route.linePeer, value});
    return value;
  }
  return frontier(route, route.next);
}
export function mergeRelationParts(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (!a.membership && !b.membership) return b.relation < a.relation || (b.relation === a.relation && JSON.stringify(b) < JSON.stringify(a)) ? b : a;
  const membership = reconcileRelations(a.membership, b.membership);
  return {...membership.view, membership};
}
export function relationAllows(route, wayId, acceptedMembership = true) {
  const evidence = drawnRelation(route);
  if (!evidence) return !Object.keys(route.stages || {}).length || acceptedMembership;
  const status = relationStatus(evidence);
  return evidence.view.active !== false && status.status !== 'conflict' && eligibilityCache.get(evidence).has(wayId);
}
export function relationSummary(routes, ways) {
  const conflicts = [], unknown = [], unresolved = [], unavailable = [], pending = [], details = [];
  for (const route of [...routes.values()].sort((a, b) => a.key.localeCompare(b.key))) {
    const evidence = drawnRelation(route), status = relationCoverage(evidence, route.key, ways);
    const candidate = Object.values(route.next || {}).map(part => part.membership).filter(Boolean).reduce(reconcileRelations, null);
    const relation = evidence?.view.relation ?? Object.values(route.stages)[0]?.relation ?? Object.values(route.next)[0]?.relation;
    if (status.status === 'conflict') conflicts.push(relation);
    if (status.status === 'unknown') unknown.push(relation);
    if (status.unresolved.length) unresolved.push(relation);
    if (status.unavailableMemberships.length) unavailable.push(relation);
    // Membership evidence remains uncommitted even when it is the drawn
    // fallback, a tombstone, or byte-identical to the accepted frontier.
    if (candidate) pending.push(relation);
    if ((status.status !== 'complete' || status.reasons.length || pending.at(-1) === relation) && details.length < 100) details.push({relation, ...status,
      unresolved: status.unresolved.slice(0, 20), unresolvedCount: status.unresolved.length, unavailableMemberships: status.unavailableMemberships.slice(0, 20), unavailableMembershipCount: status.unavailableMemberships.length, sources: evidence?.sources || [],
      ...(candidate ? {retainedAccepted: Boolean(route.evidence || Object.keys(route.stages).length), pending: {...relationStatus(candidate), unresolved: relationStatus(candidate).unresolved.slice(0, 20), unresolvedCount: relationStatus(candidate).unresolved.length}} : {})});
  }
  const sorted = values => values.sort((a, b) => a - b);
  return {schema: 1, relationsWithConflicts: sorted(conflicts), relationsWithUnknownProvenance: sorted(unknown),
    relationsWithUnresolvedMembers: sorted(unresolved), relationsWithUnavailableMemberships: sorted(unavailable), relationsWithPendingEvidence: sorted(pending), details};
}
