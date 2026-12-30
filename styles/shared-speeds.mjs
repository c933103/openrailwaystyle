// The full tag dictionaries stay on demand. The bounded exceptions list
// checks shared roads and lifecycle claims against detailed track tiles.
import {readAssetBytes, withAssetDeadline} from './asset-request.mjs';
import {speedWay, isTrackStageTag} from './speed-tags.mjs';

export const SHARED_SPEED_RETRY = 30000;
export const SHARED_SPEED_BYTES = 1024 * 1024;
const positive = n => Number.isSafeInteger(n) && n > 0;
const utc = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(value) &&
  Number.isFinite(Date.parse(value));
const text = value => typeof value === 'string' && value.trim() !== '';

function stageIndex(records = [], ways, shared) {
  const result = new Map();
  if (!Array.isArray(records) || records.length > ways) throw new Error('Invalid track lifecycle');
  let last = 0;
  for (const record of records) {
    const {id, version, mode, tags} = record ?? {};
    if (!positive(id) || id <= last || !positive(version) || !text(mode) ||
        !Array.isArray(tags) || !tags.length || tags.some(pair =>
          !Array.isArray(pair) || pair.length !== 2 || !isTrackStageTag(pair[0],pair[1])) ||
        new Set(tags.map(([key]) => key)).size !== tags.length)
      throw new Error('Invalid track lifecycle tags');
    const flagged = tags.some(([key]) => !key.includes(':'));
    const road = shared.get(id);
    if (road && (road.mode !== mode || road.version !== version || road.flagged !== flagged))
      throw new Error('Invalid track lifecycle match');
    result.set(id, {id, version, mode, tags, flagged});
    last = id;
  }
  return result;
}

export function sharedSpeedIndex(data) {
  const {schema, index, complete, oldest, newest, sha256, ways, rows} = data;
  if (schema !== 1 || !text(index) || complete !== true || !utc(oldest) || !utc(newest) ||
      Date.parse(oldest) > Date.parse(newest) || !text(sha256) || !/^[0-9a-f]{64}$/.test(sha256) ||
      !positive(ways) || !Array.isArray(rows) || rows.length > ways)
    throw new Error('Invalid shared track snapshot');
  const byWay = new Map();
  let last = 0;
  for (const record of rows) {
    const {id, version, mode, highway, flagged, general, rail, limit, unit, label, preferred} = record;
    if (!positive(id) || id <= last || !positive(version) || !text(mode) || !text(highway) ||
        typeof flagged !== 'boolean' || (general !== undefined && !text(general)) ||
        (rail !== undefined && !text(rail)) ||
        (preferred !== undefined && !['forward','backward','both'].includes(preferred)) ||
        (limit === undefined ? unit !== undefined || label !== undefined :
          !rail || flagged || !Number.isFinite(limit) || limit < 0 ||
          !['km/h','mph','knots'].includes(unit) || (label !== undefined && !text(label))))
      throw new Error('Invalid shared track speed');
    last = id;
    byWay.set(id, record);
  }
  const range = [...new Set([oldest.slice(0, 10), newest.slice(0, 10)])].join(' to ');
  return {byWay, range, hasLifecycle:data.lifecycle !== undefined, lifecycle:stageIndex(data.lifecycle, ways, byWay)};
}

// Modify only the detailed way. Tiles may lack a revision. In that case
// identify the independent observation, and never claim a date match.
export function detailSpeedWay(p) {
  // An ID on its own establishes neither a railway mode nor a speed
  // observation to check. A limit can be missing on a known rail mode.
  if (!p.feature && !p.railway && p.maxspeed == null && p.speed_label == null) return;
  return speedWay({source: 'railway', sourceLayer: 'railway_line_high', properties:p});
}
function trackConflict(p, {version, mode}) {
  // The provider normalises these two feature classes in
  // railway_line_state. An explicit raw railway tag is still exact.
  const normalised = p.feature === 'rail' && ['narrow_gauge','preserved'].includes(mode);
  return p.osm_version != null && String(p.osm_version) !== String(version) ? 'version'
    : (p.feature && p.feature !== mode && !normalised) || (p.railway && p.railway !== mode) ? 'mode'
    : undefined;
}

export function stageContext(p, snapshot, id) {
  const record = id && snapshot?.lifecycle?.get(id);
  if (!record) return;
  const {version, mode, tags, flagged} = record;
  return {
    flagged, conflict:trackConflict(p, record), versionKnown:p.osm_version != null,
    source:'OSM way ' + id + ' v' + version + ' · railway=' + mode + ' · ' + snapshot.range,
    evidence:tags.map(([k,v]) => k + '=' + v).join(' · '),
  };
}

export function correctSharedSpeed(p, snapshot, id = detailSpeedWay(p)) {
  const row = id && snapshot.byWay.get(id);
  if (!row) {
    // Independent evidence of a non-present stage cannot establish the
    // current limit. Do not infer a new tile state or apply a former limit.
    if (!id || !snapshot.lifecycle?.get(id)?.flagged ||
        (p.maxspeed == null && p.speed_label == null && p.speed_unit == null)) return false;
    delete p.maxspeed;
    delete p.speed_label;
    delete p.speed_unit;
    return true;
  }
  const {version, mode, highway, flagged, general, rail, limit, unit, label, preferred} = row;
  const conflict = trackConflict(p, row) ?? (flagged ? 'status' : undefined);
  // Replace the entire speed observation, including labels on tracks
  // where there is no numeric railway speed. Keep the rest of the tile.
  // The provider can infer preferred_direction from a road's oneway.
  for (const key of ['maxspeed','speed_unit','speed_label','speed_scoped','speed_unscoped','speed_conflict','preferred_direction'])
    delete p[key];
  p.speed_highway = highway;
  p.speed_snapshot = 'OSM way ' + id + ' v' + version + ' · ' + snapshot.range +
    (p.osm_version == null ? ' · Tile version unknown' : '');
  if (general) p.speed_unscoped = general;
  if (rail) p.speed_scoped = rail;
  if (!conflict && preferred) p.preferred_direction = preferred;
  if (conflict) p.speed_conflict = conflict;
  else if (limit !== undefined) {
    p.maxspeed = limit;
    p.speed_unit = unit;
    if (label) p.speed_label = label;
  }
  return true;
}

export function sharedSpeedReader(root, request, timeout = 3000) {
  let result, retry = 0;
  return () => {
    if (!root || Date.now() < retry) return null;
    // One independent read for all three protocols. A cancelled viewport
    // may leave other tiles waiting for the same response.
    return result ??= withAssetDeadline(timeout, async signal => {
      const response = await request(new URL('shared-speeds.json.gz', root), {cache:'no-cache', redirect:'error', signal});
      if (response.status !== 200) {
        response.body?.cancel().catch(() => {});
        throw new Error('Shared track speeds unavailable');
      }
      const raw = await readAssetBytes(response.body, SHARED_SPEED_BYTES);
      const bytes = raw[0] === 0x1f && raw[1] === 0x8b
        ? await readAssetBytes(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip')), SHARED_SPEED_BYTES)
        : raw;
      return sharedSpeedIndex(JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes)));
    }).catch(error => {
      console.warn('Using provider track speeds:', error.message);
      result = undefined;
      retry = Date.now() + SHARED_SPEED_RETRY;
      return null;
    });
  };
}
