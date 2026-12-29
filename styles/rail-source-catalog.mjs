// The public ORM proxy serves several Martin function layers through one
// comma-separated endpoint. Logical source IDs and MVT source-layer names stay
// separate: changing the style to a composite name would break its filters.
// Contract: hiddewie/OpenRailwayMap-vector/proxy/proxy.conf.template.
// Rewrite only exact public ORM tile URLs; never rewrite metadata, API calls,
// other hosts or a user's selected/local provider.
const COMPOSITE_TILE_DATASETS = Object.freeze([
  'signals_railway_line_low,signals_railway_line_low_construction',
  'railway_line_high,railway_text_km',
  'standard_railway_text_stations,standard_railway_grouped_stations,standard_railway_grouped_station_areas,standard_station_entrances,standard_railway_stop_positions,standard_interlocking,standard_interlocking_text',
  'standard_railway_platforms,standard_railway_platform_edges',
  'points_of_interest,points_of_interest_areas,level_crossings_grouped,level_crossings_grouped_buffered',
]);
export const RAIL_COMPOSITE_PATHS = Object.freeze(Object.fromEntries(
  COMPOSITE_TILE_DATASETS.flatMap(path => path.split(',').map(layer => [layer, path]))
));

export function railProviderTileURL(address, provider = 'https://openrailwaymap.app') {
  try {
    const url = new URL(address), root = new URL(provider);
    if (root.origin !== 'https://openrailwaymap.app' || root.pathname !== '/' || root.search || root.hash ||
        root.username || root.password || url.origin !== root.origin || url.username || url.password || url.hash) return address;
    const match = /^\/([a-z_]+)\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/.exec(url.pathname);
    if (!match) return address;
    const [, layer, z, x, y] = match;
    if (!Object.hasOwn(RAIL_COMPOSITE_PATHS, layer)) return address;
    const physical = RAIL_COMPOSITE_PATHS[layer];
    const zoom = Number(z), column = Number(x), row = Number(y);
    if (!Number.isInteger(zoom) || zoom > 22 || column >= 2 ** zoom || row >= 2 ** zoom) return address;
    url.pathname = `/${physical}/${z}/${x}/${y}`;
    return url.href;
  } catch {
    return address;
  }
}

// Each of the provider's low-zoom railway functions uses a grouped view.
// Its minimum member ID can recur on distinct parts of a merged geometry.
// Keep it for rendering and picking only. Branch and metro tiles use a
// different schema and can carry a real way even at the same zoom.
const overviewSources = new Set(['railReference','network','speed','electric','control','gaugeLow','loadingLow','axleLow','ownerLow']);
export function groupedRailwayLine(feature) {
  return overviewSources.has(feature?.source) || feature?.sourceLayer === 'atlas_mainline_overview' ||
    /^(?:standard|speed|signals|electrification|track|operator)_railway_line_low$/.test(feature?.sourceLayer);
}

// Atlas's verified provider contract. These are the zoom ranges consumed by
// scripts/style/sources/railway.mjs, not a promise of provider availability.
// The provider's documented XYZ endpoint convention needs no network TileJSON
// request for every hidden thematic source. Actual tile failures remain errors.
// Unknown endpoints still use the provider's TileJSON, rather than guessing.
export const RAIL_TILE_RANGES = Object.freeze({
  standard_railway_line_low: [0, 6],
  speed_railway_line_low: [0, 6],
  electrification_railway_line_low: [0, 6],
  signals_railway_line_low: [0, 6],
  track_railway_line_low: [0, 6],
  operator_railway_line_low: [0, 6],
  railway_line_high: [7, 16],
  standard_railway_platforms: [17, 22],
  standard_railway_platform_edges: [17, 22],
  railway_signals: [13, 22],
  electrification_catenary: [16, 22],
  electrification_substation: [13, 22],
  standard_station_entrances: [16, 22],
  standard_railway_text_stations_low: [4, 6],
  standard_railway_text_stations_med: [7, 7],
  standard_railway_text_stations: [8, 16],
  points_of_interest: [15, 18],
});

export function railTileMetadata(address, provider = 'https://openrailwaymap.app') {
  const url = new URL(address), root = new URL(provider);
  if (url.origin !== root.origin || url.username || url.password || url.search || url.hash) return null;
  const endpoint = url.pathname.replace(/^\//, '');
  const range = Object.hasOwn(RAIL_TILE_RANGES, endpoint) && RAIL_TILE_RANGES[endpoint];
  if (!range) return null;
  return {tilejson: '3.0.0', scheme: 'xyz', minzoom: range[0], maxzoom: range[1],
    tiles: [`${url.href}/{z}/{x}/{y}`], vector_layers: [{id: endpoint, fields: {}}]};
}

// A missing fragment parameter is not zero: Number(null) used to accidentally
// turn the ordinary station sources into zoom-0-only sources.
export function zoomOverrides(fragment) {
  const options = new URLSearchParams(fragment), result = {};
  for (const key of ['minzoom', 'maxzoom', 'underzoom']) {
    const raw = options.get(key);
    if (raw === null || raw.trim() === '') continue;
    const value = Number(raw);
    if (Number.isInteger(value) && value >= 0 && value <= 24) result[key] = value;
  }
  return result;
}

// These rail tiles have no text layer at their display zoom. Loading fonts
// for every string-valued attribute cannot affect their geometry or labels.
export function railTileNeedsGlyphs(address) {
  const url = new URL(address);
  const match = /^\/([^/]+)\/(\d+)\/\d+\/\d+(?:\.pbf)?$/.exec(url.pathname);
  if (!match) return true;
  const [, endpoint, zoom] = match;
  if (endpoint.endsWith('_railway_line_low') && Object.hasOwn(RAIL_TILE_RANGES, endpoint)) return false;
  return endpoint !== 'railway_line_high' || Number(zoom) >= 9;
}

// These provider tiles supply the route geometry itself, including thematic
// low-zoom overviews. Supplemental geometry can use every idle slot, but an
// older platform/POI queue must not win a newly available slot over the line.
export function visibleRailTilePriority(address, provider = 'https://openrailwaymap.app') {
  const original = new URL(address), root = new URL(provider);
  if (original.origin !== root.origin || original.username || original.password || original.hash) return 0;
  const normalized = new URL(railProviderTileURL(address, provider));
  const match = /^\/([a-z_,]+)\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/.exec(normalized.pathname);
  if (!match) return 0;
  const [, dataset, z, x, y] = match, layer = dataset.split(',')[0];
  if (dataset.includes(',') && RAIL_COMPOSITE_PATHS[layer] !== dataset) return 0;
  const range = Object.hasOwn(RAIL_TILE_RANGES, layer) && RAIL_TILE_RANGES[layer];
  if (!range || Number(z) < range[0] || Number(z) > range[1]
      || Number(x) >= 2 ** Number(z) || Number(y) >= 2 ** Number(z)) return 0;
  return layer === 'railway_line_high' || layer.endsWith('_railway_line_low') ? -1 : 0;
}
