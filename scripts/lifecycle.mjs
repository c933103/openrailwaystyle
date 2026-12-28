export const STATES = ['proposed', 'construction', 'disused', 'abandoned', 'razed', 'demolished', 'removed'];
export const TRACKS = ['rail', 'narrow_gauge', 'light_rail', 'subway', 'tram', 'monorail', 'funicular'];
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
export function mappedSpeed(tags, state = 'present') {
  for (const prefix of [`${state}:`, '']) {
    const key = `${prefix}maxspeed`, base = tags[key];
    const f = tags[`${key}:forward`], b = tags[`${key}:backward`];
    if (f == null && b == null) {
      const direct = speedValue(base);
      if (direct) return direct;
      continue;
    }
    const forward = speedValue(f ?? base), backward = speedValue(b ?? base);
    const preferred = tags['railway:preferred_direction'];
    const chosen = (preferred === 'forward' && forward) || (preferred === 'backward' && backward) ||
      ((backward?.kmh ?? -1) > (forward?.kmh ?? -1) ? backward : forward);
    if (!chosen) continue;
    const label = forward?.label || backward?.label ? `${forward?.label || '-'} / ${backward?.label || '-'}` : undefined;
    return {...chosen, label};
  }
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
    const state = track ? flaggedTrackState(tags) :
      STATES.includes(tags.railway) ? tags.railway : STATES.find(s => TRACKS.includes(tags[`${s}:railway`]));
    if (!state) continue;
    const kind = track ? tags.railway : tags[`${state}:railway`] || tags[state];
    if (kind && !TRACKS.includes(kind) && kind !== 'yes') continue;
    const lines = []; let line = [];
    for (const point of way.geometry || []) {
      if (point && Number.isFinite(point.lon) && Number.isFinite(point.lat)) line.push([point.lon, point.lat]);
      else { if (line.length > 1) lines.push(line); line = []; }
    }
    if (line.length > 1) lines.push(line);
    if (!lines.length) continue;
    const maxspeed = parseMaxspeed(tags, state);
    features.push({ type: 'Feature', id: way.id, properties: {
      id: way.id, osm_id: way.id, state, feature: TRACKS.includes(kind) ? kind : 'rail',
      name: tags.name || tags['name:en'] || '', ref: tags.ref || '',
      ...Object.fromEntries(Object.entries(tags).filter(([key]) => key.startsWith('name:'))),
      usage: tags.usage || '', service: tags.service || '', operator: tags.operator || '',
      ...(maxspeed !== undefined && {maxspeed}),
      ...(structure(tags.bridge) && {bridge: true}), ...(structure(tags.tunnel) && {tunnel: true}),
    }, geometry: lines.length === 1 ? { type: 'LineString', coordinates: lines[0] } : { type: 'MultiLineString', coordinates: lines } });
  }
  return { type: 'FeatureCollection', features };
}
