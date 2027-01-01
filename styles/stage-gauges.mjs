// A separate OSM observation for a selected non-operating railway.
// Keys can disagree, refer to another date, or describe a proposed stage
// of a former alignment. None supply an operating gauge or clearance.
import {additionalAxleKey} from './axle-load.mjs?v=20270101-canvas-range-snapshots';
import {readStageSections, readWayPart, individualWayId, wayTagLookup} from './speed-tags.mjs?v=20270101-canvas-range-snapshots';

const states = new Set(['proposed','construction','disused','abandoned','razed','demolished','removed','former']);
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

// Use the same capacity vocabulary as the live inspector. The raw tags
// below belong only to this stage. No tonnage or class is inferred.
export const stageAxleField = key => key==='axle_load' || key==='maxaxleload' ||
  key==='railway:track_class' || additionalAxleKey(key);

function readStageCapacities({schema,rows}, lookup, parts, part) {
  if(schema!==1 || !Array.isArray(rows))throw new Error('Invalid stage capacity table');
  const records=new Map();
  let previous=0;
  for(const row of rows) {
    if(!Array.isArray(row) || row.length!==3)throw new Error('Invalid stage capacity row');
    const [way,version,fields]=row;
    if(!Number.isSafeInteger(way) || way<=previous || way%parts!==part ||
       !Number.isSafeInteger(version) || lookup(way).version!==version ||
       !Array.isArray(fields) || !fields.length || fields.some(pair=>!Array.isArray(pair) ||
         pair.length!==2 || pair.some(v=>typeof v!=='string') || !stageAxleField(pair[0])) ||
       new Set(fields.map(([key])=>key)).size!==fields.length)
      throw new Error('Invalid stage capacity observation');
    records.set(way,fields);
    previous=way;
  }
  return records;
}

export function readStagePart(data, part, options) {
  return readStageSections(data, part, (section, index) => gaugeSection(section, index, options));
}

function gaugeSection(data, part, {strict=false} = {}) {
  const lookup = readWayPart(data, part, 'stage', 'stage-gauges');
  for (const record of data.dictionary) {
    if (!states.has(record[0][1]) || record.slice(1).some(([key]) => !gaugeField(key)))
      throw new Error('Invalid stage gauge observation');
  }
  if(data.capacities===undefined)return lookup;
  let capacities;
  try {
    capacities=readStageCapacities(data.capacities,lookup,data.parts,part);
  } catch(error) {
    // Reject invalid output during generation. A broken optional section
    // in a downloaded file need not erase independent gauge evidence.
    if(strict)throw error;
  }
  return way=>{
    const result=lookup(way);
    if(result.tags)result.axleTags=capacities ? capacities.get(way)??[] : null;
    return result;
  };
}

export function stageRows({way, complete, oldest, newest, tags, version, axleTags}, {state, osm_version}) {
  const date = [...new Set([oldest.slice(0,10), newest.slice(0,10)])].join(' to ');
  const rows = [['Gauge snapshot', (complete ? '' : 'Partial · ') + date]];
  if (!tags) return [...rows, ['Gauge tags', 'Way ' + way + ' has no match in this lifecycle snapshot']];
  const stage = tags[0][1];
  rows.push(['OSM way', way + ' v' + version + ' · ' + stage]);
  if (stage !== state || (osm_version != null && String(osm_version) !== String(version)))
    rows.push(['Different observation', 'The map and these tags refer to different stages or versions of this way.']);
  if (tags.length === 1) rows.push(['Gauge tags', 'No gauge keys on this version of the way']);
  else {
    for (const [key,value] of tags.slice(1))
      rows.push([gaugeField(key) + ' tag', key + '=' + value]);
    rows.push(['Gauge interpretation', 'Raw way tags may describe different dates or stages. They do not establish the current track width or route clearance.']);
  }
  if (axleTags === null) rows.push(['Axle tags','Stage axle observations unavailable']);
  else if (axleTags?.length) {
    for (const [key,value] of axleTags) rows.push(['Axle tag',key+'='+value]);
    rows.push(['Axle interpretation','These raw tags may refer to a different date, stage or road limit. They do not establish current railway capacity.']);
  } else if (axleTags) rows.push(['Axle tags','No axle or track class keys on this version of the way']);
  return rows;
}

export function stageGaugeLookup(request = fetch, timeout = 15000) {
  const lookup = wayTagLookup('stage-gauges', readStagePart, request, timeout);
  return async (way, properties) => stageRows(await lookup(way), properties);
}
