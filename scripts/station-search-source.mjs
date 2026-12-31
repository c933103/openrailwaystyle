// Build-only input for station search. The public tile and station record
// formats do not need all translated labels or disambiguation metadata.
// Only include fields consumed by the existing station search model.
import {stationAliasField,railwayNames} from '../styles/station-search-keys.mjs';
const LABEL = /^name(?::[a-z]{2,3}(?:[-_][A-Za-z0-9]+)*)?$/;
const CONTEXT = new Set(['operator', 'network', 'railway:ref', 'ref']);
export const STATION_SEARCH_SOURCE_FILE = 'station-search-source.json.gz';

const identity = (id, version) => `${id}@${version}`;
const text = v => typeof v === 'string' ? Array.from(v.trim()).slice(0, 256).join('') : '';

export function stationSearchSource(records, elements) {
  const sourceTags = new Map();
  for (const {type, id, version, tags} of elements) {
    sourceTags.set(identity(`${type}-${id}`, version), tags);
  }
  const stations = [];
  for (const r of records) {
    const tags = sourceTags.get(identity(r.id, r.osm_version)) ?? {};
    const labels = {};
    const context = {};
    // Stable regardless of tag order in the input PBF.
    for (const k of Object.keys(tags).sort()) {
      const label = LABEL.test(k) || stationAliasField(k);
      if (!label && !CONTEXT.has(k)) continue;
      const v = k === 'uic_name'
        ? railwayNames(tags).map(name=>name.replaceAll(';',';;')).join(';')
        : text(tags[k]);
      if (v && !(k === 'name' && v === r.name)) (label ? labels : context)[k] = v;
    }
    // Join to stations.json.gz from the same generation for coordinates,
    // canonical name and mode. Unchanged/unnamed records need no sidecar row.
    const hasLabels = Object.keys(labels).length > 0;
    if (!hasLabels && (!r.name || !Object.keys(context).length)) continue;
    stations.push({id: r.id, version: r.osm_version, labels, context});
  }
  return {schema:1, stations};
}
