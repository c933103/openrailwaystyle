export const STATES = ['proposed', 'construction', 'disused', 'abandoned', 'razed', 'demolished', 'removed'];
export const TRACKS = ['rail', 'narrow_gauge', 'light_rail', 'subway', 'tram', 'monorail', 'funicular', 'miniature', 'preserved'];
// Alignment descriptions are not general-purpose lifecycle flags.
// In particular, neither historic=yes nor was:railway on a reopened line
// establishes that an operating track has closed.
export const ALIGNMENT_PREFIXES = ['dismantled', 'destroyed', 'historic', 'was', 'planned'];
export const ALIGNMENT_VALUES = ALIGNMENT_PREFIXES.filter(key => key !== 'was');
export function hasAlignmentTag(tags) {
  return ALIGNMENT_VALUES.includes(tags.railway) ||
    (!tags.railway && ALIGNMENT_PREFIXES.some(key => TRACKS.includes(tags[key + ':railway'])));
}

function alignment(tags) {
  if (!hasAlignmentTag(tags)) return;
  const evidence = [];
  const modes = new Set();
  let state, source;
  if (tags.railway) evidence.push('railway=' + tags.railway);
  for (const key of ALIGNMENT_PREFIXES) {
    const primary = tags.railway === key;
    const scoped = tags[key + ':railway'];
    if (!primary && !scoped) continue;
    const group = key === 'planned' ? 'proposed' : 'former';
    if (state && group !== state) return;
    state = group;
    source ??= key;
    if (scoped) {
      if (!TRACKS.includes(scoped)) return;
      modes.add(scoped);
      evidence.push(key + ':railway=' + scoped);
    }
    const kind = primary && tags[key];
    if (kind) {
      if (TRACKS.includes(kind)) modes.add(kind);
      else if (kind !== 'yes' && kind !== 'railway') return;
      evidence.push(key + '=' + kind);
    }
  }
  if (modes.size > 1) return;
  return {state, source:tags.railway || source, kind:[...modes][0] || 'railway', evidence:evidence.join(' · ')};
}

// Some records repeat a stage or the word railway instead of a track
// mode. An inactive facility can use the same prefix. Require separate
// line evidence and retain the exact stage expression for the inspector.
export const UNTYPED_VALUES = ['yes', 'railway', ...STATES];
// The regional builder uses UNTYPED_VALUES as regular expression alternatives.
// Match this literal separately, including on ways without a primary railway tag.
export const MODE_PLACEHOLDER = '*';
const formerStages = new Set(['disused','abandoned','razed','demolished','removed']);
const railServices = new Set(['siding','spur','crossover','yard']);
function lineEvidence(tags, key) {
  for (const prefix of ['',key + ':']) {
    const gauge = tags[prefix + 'gauge'];
    if (gauge && String(gauge).split(';').every(v => /^[1-9]\d*$/.test(v.trim()))) return true;
    if (/^[1-9]\d*$/.test(tags[prefix + 'tracks'])) return true;
    const ref = tags[prefix + 'railway:track_ref']?.trim();
    if (ref && !/^(?:unknown|no|none|yes|\?|\*)$/i.test(ref)) return true;
    if ((!tags.highway || prefix) && railServices.has(tags[prefix + 'service'])) return true;
  }
  return false;
}

function untypedStage(tags) {
  if (tags.railway && !STATES.includes(tags.railway)) return;
  const prefixes = STATES.filter(key => tags[key + ':railway']);
  const key = tags.railway || prefixes[0];
  if (!key || prefixes.length > 1 || ALIGNMENT_PREFIXES.some(key => tags[key + ':railway'])) return;
  const [prefix = key] = prefixes, scoped = tags[prefix + ':railway'];
  const type = tags[key], placeholder = scoped === MODE_PLACEHOLDER;
  // An explicit former state can also carry an older, untyped prefix.
  // Keep the primary stage and both literals without guessing a mode from
  // the prefix. A plan, construction or another positive flag can conflict.
  if (prefix !== key && !(placeholder && formerStages.has(key) && formerStages.has(prefix))) return;
  if (placeholder && STATES.some(s =>
    positive(tags[s + ':station']) || positive(tags[s + ':platform']) ||
    (s !== key && (tags[s] === 'yes' || TRACKS.includes(tags[s]))))) return;
  if (scoped && !placeholder && !UNTYPED_VALUES.includes(scoped)) return;
  if (type && !TRACKS.includes(type) && !['yes','railway'].includes(type)) return;
  if (!scoped && type !== 'railway') return;
  // Follow only a literal chain, such as demolished:railway=disused
  // followed by disused=rail. Another stage's type can describe a different use.
  const inner = STATES.includes(scoped) && scoped !== key ? tags[scoped] : undefined;
  if (inner && !TRACKS.includes(inner) && !['yes','railway'].includes(inner)) return;
  if (TRACKS.includes(inner) && TRACKS.includes(type) && type !== inner) return;
  const kind = [inner,type].find(mode => TRACKS.includes(mode)) || 'railway';
  if (kind === 'railway' && !lineEvidence(tags, key)) return;

  // Two former stages do not give a reliable chronology or a physical
  // condition. A proposed or construction stage cannot be combined with
  // another stage this way, since existence of the line is then unclear.
  const mixed = STATES.includes(scoped) && scoped !== key;
  if (mixed && (!formerStages.has(key) || !formerStages.has(scoped))) return;
  const evidence = [];
  if (tags.railway) evidence.push('railway=' + key);
  if (scoped) evidence.push(prefix + ':railway=' + scoped);
  if (type) evidence.push(key + '=' + type);
  if (inner) evidence.push(scoped + '=' + inner);
  return {state:mixed ? 'former' : key, source:key, kind, evidence:evidence.join(' · ')};
}

// A status can describe the station, platform or structure itself. A
// platform edge can be an open line, and a closed loop can carry track.
// Never infer the object's role from ring closure or a gauge tag alone.
const facilities = new Set(['station', 'halt', 'tram_stop', 'platform', 'platform_edge', 'stop_area',
  'stop_position', 'station_entrance', 'subway_entrance', 'turntable', 'traverser']);
const stages = [...STATES, ...ALIGNMENT_PREFIXES];
const positive = tag => Boolean(tag && tag !== 'no');
function facilityGeometry(tags, geometry, stage, typed) {
  const closed = geometry?.length >= 4 && geometry[0] && geometry.at(-1) &&
    geometry[0].lat === geometry.at(-1).lat && geometry[0].lon === geometry.at(-1).lon;
  if (tags.area === 'yes' || positive(tags.building) || positive(tags.station) || positive(tags.platform) ||
      facilities.has(tags.railway) || facilities.has(tags.public_transport)) return true;
  if (positive(tags.landuse) && tags.area !== 'no') return true;
  // Outlines describe structures. Open spans, tunnels and yard tracks
  // can carry man_made=bridge or a former building use on the same line.
  if (tags.man_made === 'bridge' && (closed || (!positive(tags.bridge) && !STATES.includes(tags.railway)))) return true;
  for (const key of stages) {
    if (closed && tags[key + ':man_made'] === 'bridge') return true;
    if (positive(tags[key + ':building']) && (closed || (!typed && !positive(tags.tunnel) &&
        !TRACKS.includes(tags[key + ':building']) && !TRACKS.includes(tags[key + ':railway'])))) return true;
    // A different stage on an explicitly typed line can refer to another use.
    if (key !== stage && typed) continue;
    if (facilities.has(tags[key + ':railway']) || facilities.has(tags[key + ':public_transport']) ||
        facilities.has(tags[key]) || tags[key + ':area'] === 'yes') return true;
  }
  return false;
}

// A prefixed tag alone can describe an older alignment of a reopened line.
// An explicit way-level flag is separate evidence. Keep ambiguous cases
// out of the operating and state-specific projections until resolved.
export function flaggedTrackState(tags) {
  if (!TRACKS.includes(tags.railway)) return;
  const flags = STATES.filter(state => tags[state] === 'yes');
  if (!flags.length) return;
  if (flags.length !== 1 || tags.highway ||
      STATES.some(s => tags[s + ':railway'] && tags[s + ':railway'] !== tags.railway)) return null;
  return flags[0];
}
// Read a single tag. A numeric list keeps its original order for display,
// but the member supplying the colour also supplies the unit in the inspector.
function speedValue(raw) {
  if (raw == null) return;
  let fastest;
  const labels = String(raw).split(';').map(part => {
    const match = /^(\d+(?:\.\d+)?)\s*(mph|km\/h|kmh|kph|knots)?$/i.exec(part.trim());
    if (!match) return;
    const suffix = match[2]?.toLowerCase();
    const unit = suffix === 'mph' || suffix === 'knots' ? suffix : 'km/h';
    const kmh = Number(match[1]) * (unit === 'mph' ? 1.609344 : unit === 'knots' ? 1.852 : 1);
    if (!Number.isFinite(kmh)) return;
    if (!fastest || kmh > fastest.kmh) fastest = {raw, kmh, unit};
    return unit === 'km/h' ? match[1] : `${match[1]} ${unit}`;
  });
  if (fastest && labels.every(Boolean)) fastest.label = labels.join(';');
  return fastest;
}

// Resolve limits in the OSM way's orientation before selecting a single
// speed. Only an absent direction inherits the plain tag. A non-numeric
// override such as "signals" cannot confirm a numeric limit on that side.
function directionalSpeed(base, f, b, preferred) {
  if (f == null && b == null) return speedValue(base);
  const forward = speedValue(f ?? base), backward = speedValue(b ?? base);
  const chosen = (preferred === 'forward' && forward) || (preferred === 'backward' && backward) ||
    ((backward?.kmh ?? -1) > (forward?.kmh ?? -1) ? backward : forward);
  if (!chosen) return;
  const label = forward?.label || backward?.label ? `${forward?.label || '-'} / ${backward?.label || '-'}` : undefined;
  return {...chosen, label};
}

// A road, a railway and a former alignment can be the same OSM way.
// Select the subject before applying directions or comparing numbers.
// A road's unsuffixed or directional speed is never a railway fallback.
const sides = ['', ':forward', ':backward'];
const observed = (tags, bases) => bases.flatMap(base =>
  sides.map(side => base + side).filter(key => tags[key] != null));
const describe = (tags, keys) => keys.map(key => key + '=' + tags[key]).join(' · ');
function railOnly(tags, keys) {
  const values = [];
  for (const suffix of sides) {
    const found = keys.filter(key => suffix ? key.endsWith(suffix) : !/:(forward|backward)$/.test(key));
    const distinct = new Set(found.map(key => String(tags[key]).trim()));
    if (distinct.size > 1) return; // Disagreeing aliases have no priority order.
    values.push(distinct.values().next().value);
  }
  return directionalSpeed(...values, tags['railway:preferred_direction']);
}

export function waySpeed(tags, state = 'present') {
  const preferred = tags['railway:preferred_direction'];
  const highway = String(tags.highway ?? '').trim();
  if (!highway) {
    for (const key of [state + ':maxspeed', 'maxspeed']) {
      const speed = directionalSpeed(tags[key], tags[key + ':forward'], tags[key + ':backward'], preferred);
      if (speed) return {speed};
    }
    return {};
  }
  const general = observed(tags, ['maxspeed']);
  const inactive = state !== 'present';
  const kind = inactive ? tags[state + ':railway'] || tags[state] : tags.railway;
  const names = ['railway:maxspeed', 'maxspeed:railway'];
  if (TRACKS.includes(kind)) names.push('maxspeed:' + kind);
  // A stage shared by both modes cannot disambiguate its own speed.
  // Likewise a railway key without a stage cannot choose between two lines.
  const staged = observed(tags, names.map(key => state + ':' + key));
  if (inactive && highway !== state && !tags[state + ':highway']) staged.push(...observed(tags, [state + ':maxspeed']));
  const multiple = STATES.some(other => other !== state &&
    (tags.railway === other || TRACKS.includes(tags[other + ':railway']) || TRACKS.includes(tags[other])));
  const scoped = staged.length || multiple ? staged : observed(tags, names);
  if (!general.length && !scoped.length) return {};
  const speed = railOnly(tags, scoped);
  return {speed, evidence: {
    speed_highway: highway,
    ...(general.length && {speed_unscoped: describe(tags, general)}),
    ...(scoped.length && {speed_scoped: describe(tags, scoped)}),
  }};
}

export function mappedSpeed(tags, state = 'present') {
  return waySpeed(tags, state).speed;
}

export function parseMaxspeed(tags, state, exact = false) {
  const limit = mappedSpeed(tags, state);
  if (limit) return exact ? Math.round(limit.kmh * 1000) / 1000 : Math.round(limit.kmh);
}
const structure = value => value !== undefined && value !== 'no';
export function toGeoJSON(json) {
  if (json.remark || !Array.isArray(json.elements)) throw new Error('Incomplete regional railway response');
  const features = [];
  for (const way of json.elements) {
    if (way.type !== 'way') continue;
    const tags = way.tags || {};
    const track = TRACKS.includes(tags.railway);
    const standard = track ? flaggedTrackState(tags) :
      STATES.includes(tags.railway) ? tags.railway : STATES.find(s => TRACKS.includes(tags[`${s}:railway`]));
    const kind = track ? tags.railway : standard && (tags[standard + ':railway'] || tags[standard]);
    // A placeholder on another prefix must also bypass the bare-stage rail default.
    const known = standard && (TRACKS.includes(kind) || kind === 'yes' ||
      (!kind && !STATES.some(s => tags[s + ':railway'] === MODE_PLACEHOLDER)));
    const extra = !track && !known ? (!standard && alignment(tags)) || untypedStage(tags) : undefined;
    const state = known ? standard : extra?.state;
    if (!state) continue;
    const typed = extra ? extra.kind !== 'railway' : TRACKS.includes(kind);
    if (facilityGeometry(tags, way.geometry, extra?.source || state, typed)) continue;
    const lines = []; let line = [];
    for (const point of way.geometry || []) {
      if (point && Number.isFinite(point.lon) && Number.isFinite(point.lat)) line.push([point.lon, point.lat]);
      else { if (line.length > 1) lines.push(line); line = []; }
    }
    if (line.length > 1) lines.push(line);
    if (!lines.length) continue;
    const {speed, evidence} = waySpeed(tags, extra?.source || state);
    features.push({ type: 'Feature', id: way.id, properties: {
      id: way.id, osm_id: way.id, state, feature: extra?.kind || (TRACKS.includes(kind) ? kind : 'rail'),
      ...(extra && {lifecycle_source:extra.evidence}),
      name: tags.name || tags['name:en'] || '', ref: tags.ref || '',
      ...Object.fromEntries(Object.entries(tags).filter(([key]) => key.startsWith('name:'))),
      usage: tags.usage || '', service: tags.service || '', operator: tags.operator || '',
      ...(speed && {maxspeed: Math.round(speed.kmh)}), ...evidence,
      ...(structure(tags.bridge) && {bridge: true}), ...(structure(tags.tunnel) && {tunnel: true}),
    }, geometry: lines.length === 1 ? { type: 'LineString', coordinates: lines[0] } : { type: 'MultiLineString', coordinates: lines } });
  }
  return { type: 'FeatureCollection', features };
}
