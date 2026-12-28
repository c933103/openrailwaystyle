import vtpbf from 'vt-pbf';

export const DETAIL_ZOOM = 10;
export const BASE_EXTENT = 4096;
// MapLibre rounds to this extent internally. More precision in the MVT
// would still leave a zero-length line in that renderer.
export const FINE_EXTENT = 8192;

// Match geojson-vt's Web Mercator projection. At the maximum zoom it
// performs no simplification. Integer tile translations do not change
// whether all vertices round to the same position.
function collapses(path, extent) {
  const scale = extent * 2 ** DETAIL_ZOOM;
  let x0, y0;
  for (const [lon,lat] of path) {
    const sin = Math.sin(lat * Math.PI / 180);
    const x = Math.round((lon / 360 + .5) * scale);
    const y = Math.round(Math.max(0, Math.min(1,
      .5 - .25 * Math.log((1 + sin) / (1 - sin)) / Math.PI)) * scale);
    if (x0 === undefined) { x0 = x; y0 = y; }
    else if (x !== x0 || y !== y0) return false;
  }
  return true;
}

// The two rounding grids have different boundaries. Replacing the entire
// index with the finer grid can collapse a previously drawable segment.
// Only re-tile the paths that need the extra precision, including individual
// parts of a way split around missing nodes. Keep the source dump unchanged.
export function lifecycleDetail(data) {
  const features = [];
  let finePaths = 0, collapsedPaths = 0;
  for (const feature of data.features) {
    const {type,coordinates} = feature.geometry;
    if (type !== 'LineString' && type !== 'MultiLineString') throw new Error('Expected a lifecycle line');
    const paths = type === 'LineString' ? [coordinates] : coordinates;
    const fine = [];
    for (const path of paths) {
      if (!collapses(path, BASE_EXTENT)) continue;
      if (collapses(path, FINE_EXTENT)) collapsedPaths++;
      else { fine.push(path); finePaths++; }
    }
    if (fine.length) features.push({...feature,geometry:{type:'MultiLineString',coordinates:fine}});
  }
  const metadata = finePaths || collapsedPaths ? {
    regionalPrecision:{zoom:DETAIL_ZOOM, finePaths, collapsedPaths},
  } : {};
  return {data:{type:'FeatureCollection',features}, metadata};
}

// MVT v2 requires a nonempty LineTo and prohibits (0, 0) line deltas.
// Check clipped paths on both grids without modifying either tile index.
function drawable(features) {
  const output=[];
  for (const feature of features) {
    if (feature.type!==2) throw new Error('Expected a line in the lifecycle tile');
    const geometry=[];
    for (const path of feature.geometry) {
      const distinct=[];
      for (const point of path) {
        const previous=distinct.at(-1);
        if (!previous || point[0]!==previous[0] || point[1]!==previous[1]) distinct.push(point);
      }
      if (distinct.length>=2) geometry.push(distinct);
    }
    if (geometry.length) output.push({...feature,geometry});
  }
  return output;
}

export function encodeLifecycleTile(tile, fineTile) {
  const features = drawable(tile.features);
  const extra = fineTile ? drawable(fineTile.features) : [];
  if (extra.length) {
    // Extent is a layer property. Multiplying all previous coordinates
    // exactly preserves the decoded positions, including the tile buffer.
    const scale = FINE_EXTENT / BASE_EXTENT;
    const existing = new Map();
    for (const feature of features) {
      feature.geometry = feature.geometry.map(path => path.map(([x,y]) => [x*scale,y*scale]));
      if (feature.id != null) existing.set(feature.id,feature);
    }
    for (const feature of extra) {
      const sameWay = existing.get(feature.id);
      if (sameWay) sameWay.geometry.push(...feature.geometry);
      else features.push(feature);
    }
  }
  const extent = extra.length ? FINE_EXTENT : BASE_EXTENT;
  return features.length ? vtpbf.fromGeojsonVt({lifecycle:{features}},{version:2,extent}) : null;
}
