// The line layer can contain a truncated list or a derived code without
// the original tags. Keep this one versioned observation separate from
// line colour and from any inference about the equipment in use.
import {PROTECTION_ORDER, operatingMethods} from './control-evidence.mjs?v=20270101-canvas-range-snapshots';
import {readStageSections, readWayPart, individualWayId, wayTagLookup} from './speed-tags.mjs?v=20270101-canvas-range-snapshots';
import {groupedRailwayLine} from './rail-source-catalog.mjs?v=20270101-canvas-range-snapshots';

const states = new Set(['present','ambiguous','proposed','construction','disused','abandoned','razed','demolished','removed','former']);
const categories = new Map();
function include(label, fields) {
  for (const field of fields) categories.set(field, label);
}
include('Protection', [...PROTECTION_ORDER, 'train_protection','train_protection_system','etcs_level',
  'als-ars','als-en','alsn','also','alsr','alst','alsn-en','asfa_200','asfa_fac','atb-eg','atb-ng','atb-vv',
  'crocodile','eevb','gwatp','gw_atp','hkt','f-hkt','integra_signum','memor','selcab','sop','zsi90',
  'zub121','zub122','zub123','zub222c']);
include('Operating method', [...operatingMethods,'ctc','dtc','bal','bapr','bm','atp3b','atp4b','block_system','staff']);
include('Automatic operation', ['ato','tasc']);
include('Control context', ['train_control','train_control_system','control','signalling','signaling','safety_system','protection',
  'interlocking','block_section','block','vacancy_detection','gnt','urbalis','pa-135','workrules','radio','tsi']);
// Retain the observed local spelling without expanding an ambiguous acronym.
include('Other railway', ['ari','avr','cts','imu']);
const unscoped = new Set(['train_control','train_protection','lzb']);

// Match complete components. A source, stage,
// direction, date or other qualification remains part of the original key.
export function controlField(key) {
  if (unscoped.has(key)) return 'Unprefixed tag';
  const parts = key.toLowerCase().split(':');
  const i = parts.indexOf('railway');
  if (i < 0) return;
  const label = categories.get(parts[i+1]);
  if (label) return i || parts.length > 2 ? 'Qualified tag' : label + ' tag';
}

export function controlWay(feature) {
  const {source, sourceLayer, properties:p} = feature || {};
  if (!p || groupedRailwayLine(feature) || p.osm_way_count != null || (p.osm_type && p.osm_type !== 'way')) return;
  if (source === 'railway' && sourceLayer === 'railway_line_high' ||
      source === 'branchLines' && sourceLayer === 'branch_lines' ||
      source === 'inactiveRegional' && sourceLayer === 'lifecycle') return individualWayId(p);
}

export function readControlPart(data, part) {
  return readStageSections(data, part, controlSection);
}

function controlSection(data, part) {
  const lookup = readWayPart(data, part, 'stage', 'control-tags');
  for (const record of data.dictionary) {
    if (!states.has(record[0][1]) || record.slice(1).some(([key]) => !controlField(key)))
      throw new Error('Invalid train control observation');
  }
  return lookup;
}

export function controlRows({way, complete, oldest, newest, tags, version}, {state, osm_version} = {}) {
  const date = [...new Set([oldest.slice(0,10), newest.slice(0,10)])].join(' to ');
  const rows = [['Control snapshot', (complete ? '' : 'Partial · ') + date]];
  if (!tags) return [...rows, ['Control tags', 'Way ' + way + ' has no match in this snapshot']];
  const stage = tags[0][1];
  rows.push(['OSM way', way + ' v' + version + ' · ' + stage]);
  if (stage === 'ambiguous' || stage !== (state || 'present') || (osm_version != null && String(osm_version) !== String(version)))
    rows.push(['Different observation', 'The map and snapshot differ in stage or version, or the stage is uncertain.']);
  if (tags.length === 1) return [...rows, ['Control tags', 'No recognized train control keys on this version of the way']];
  for (const [key, value] of tags.slice(1)) rows.push([controlField(key), key + '=' + value]);
  rows.push(['Interpretation', 'These are recorded tags. A method, a qualification or a negative for one system cannot establish which protection is in use.']);
  return rows;
}

export function controlLookup(request = fetch, timeout = 15000) {
  const lookup = wayTagLookup('control-tags', readControlPart, request, timeout);
  return async (way, properties) => controlRows(await lookup(way), properties);
}
