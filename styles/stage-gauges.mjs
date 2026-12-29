// A separate OSM observation for a selected non-operating railway.
// Keys can disagree, refer to another date, or describe a proposed stage
// of a former alignment. None supply an operating gauge or clearance.
import {readWayPart, individualWayId, wayTagLookup} from './speed-tags.mjs?v=20261229-tile-speed-evidence';

const states = new Set(['proposed','construction','disused','abandoned','razed','demolished','removed']);
const fields = {gauge:'Track gauge', loading_gauge:'Loading gauge', structure_gauge:'Structure gauge'};
export function gaugeField(key) {
  // Match a whole component. Include stage and date qualifiers and
  // preserve each original key, including source and note fields.
  for (const part of key.split(':')) if (Object.hasOwn(fields, part)) return fields[part];
}

export function stageWay({source, sourceLayer, properties:p} = {}) {
  if (!p || !states.has(p.state) || p.osm_way_count != null || (p.osm_type && p.osm_type !== 'way')) return;
  if (source === 'inactiveRegional' ? sourceLayer !== 'lifecycle'
    : source !== 'railway' || sourceLayer !== 'railway_line_high') return;
  return individualWayId(p);
}

export function readStagePart(data, part) {
  const lookup = readWayPart(data, part, 'stage', 'stage-gauges');
  for (const record of data.dictionary) {
    if (!states.has(record[0][1]) || record.slice(1).some(([key]) => !gaugeField(key)))
      throw new Error('Invalid stage gauge observation');
  }
  return lookup;
}

export function stageRows({way, complete, oldest, newest, tags, version}, {state, osm_version}) {
  const date = [...new Set([oldest.slice(0,10), newest.slice(0,10)])].join(' to ');
  const rows = [['Gauge snapshot', (complete ? '' : 'Partial · ') + date]];
  if (!tags) return [...rows, ['Gauge tags', 'Way ' + way + ' has no match in this lifecycle snapshot']];
  const stage = tags[0][1];
  rows.push(['OSM way', way + ' v' + version + ' · ' + stage]);
  if (stage !== state || (osm_version != null && String(osm_version) !== String(version)))
    rows.push(['Different observation', 'The map and these tags refer to different stages or versions of this way.']);
  if (tags.length === 1) return [...rows, ['Gauge tags', 'No gauge keys on this version of the way']];
  for (const [key,value] of tags.slice(1))
    rows.push([gaugeField(key) + ' tag', key + '=' + value]);
  rows.push(['Gauge interpretation', 'Raw way tags may describe different dates or stages. They do not establish the current track width or route clearance.']);
  return rows;
}

export function stageGaugeLookup(request = fetch, timeout = 15000) {
  const lookup = wayTagLookup('stage-gauges', readStagePart, request, timeout);
  return async (way, properties) => stageRows(await lookup(way), properties);
}
