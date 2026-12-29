import {basemapSources} from './basemap.mjs';
import {railwaySources} from './railway.mjs';
import {atlasSources} from './atlas.mjs';
import {terrainSources} from './terrain.mjs';

export {GLYPHS} from './basemap.mjs';

// Preserve the established source order as well as source IDs. Adapter
// initialization and the serialized style stay unchanged by extraction.
const SOURCE_ORDER = [
  'openmaptiles', 'network', 'speed', 'electric', 'control', 'gaugeLow',
  'loadingLow', 'ownerLow', 'ownerRail', 'axleLow', 'axleRail', 'axleBranch',
  'railway', 'railBackbone', 'railReference', 'trackCounts', 'stationMajor', 'platforms', 'platformEdges',
  'platformLengths', 'platformNumbers', 'railwaySignals', 'railwaySignalSupplementOverview', 'railwaySignalSupplement', 'electricSubstations', 'electricSignals', 'electricFacilities', 'electricMethods', 'energyNetworkOverview', 'energyNetworkContext', 'energyNetworkEquipment', 'energyNetworkDetail', 'electricCatenary', 'stationEntrances',
  'stationLow', 'stationMed', 'stations', 'inactiveRegional', 'crossings',
  'crossingsOverview', 'crossingsDetail', 'tramCrossings', 'branchLines', 'serviceRoutes',
  'streetRunning', 'conveying', 'aerialways', 'heritageAreas', 'heritageDetail', 'contours', 'seabedContours', 'seabedContoursClose',
  'satellite', 'carto', 'relief', 'bathymetry', 'terrain3d',
];

export function createSources(majorStationData) {
  const sources = {
    ...basemapSources(),
    ...railwaySources(),
    ...atlasSources(majorStationData),
    ...terrainSources(),
  };
  const repeated = SOURCE_ORDER.filter((id, i) => SOURCE_ORDER.indexOf(id) !== i);
  if (repeated.length) throw new Error(`Atlas source order lists sources twice: ${repeated.join(', ')}`);
  const extra = Object.keys(sources).filter(id => !SOURCE_ORDER.includes(id));
  const missing = SOURCE_ORDER.filter(id => !sources[id]);
  if (extra.length || missing.length) {
    throw new Error(`Atlas source order needs updating (extra: ${extra.join(', ')}; missing: ${missing.join(', ')})`);
  }
  return Object.fromEntries(SOURCE_ORDER.map(id => [id, sources[id]]));
}
