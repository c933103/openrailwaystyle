// One Atlas parent contains the complete mapped objects for a small area.
// Restore the requested logical layers at the renderer's XYZ coordinates so
// the ordinary station, inspector, thematic and track-count paths all apply.
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import encode from 'vt-pbf';
import geojsonvt from 'geojson-vt';
import {RAIL_COMPOSITE_PATHS, RAIL_TILE_RANGES} from './rail-source-catalog.mjs';
import {RAIL_PROVIDER} from './vector-tile-validation.mjs';

const line = 'railway_line_high', stations = 'standard_railway_text_stations';
const platforms = 'standard_railway_platforms';
const extent = 4096, margin = 64;

export function snapshotTileRequest(address) {
  let url;
  try { url = new URL(address); } catch { return; }
  if (url.origin !== RAIL_PROVIDER || url.username || url.password || url.hash) return;
  const match = /^\/([a-z_,]+)\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/.exec(url.pathname);
  if (!match) return;
  const path = match[1], layer = path.split(',')[0], [z,x,y] = match.slice(2).map(Number);
  if (!Object.hasOwn(RAIL_TILE_RANGES,layer) || (path !== layer && RAIL_COMPOSITE_PATHS[layer] !== path)) return;
  const [min,max] = RAIL_TILE_RANGES[layer];
  // The complete-platform measurement also reads z15 neighbors.
  // Entrances share the station composite but retain a higher native zoom.
  const upper = layer === stations && path !== layer ? RAIL_TILE_RANGES.standard_station_entrances[1] : max;
  if (z < (layer === platforms ? 15 : min) || z > upper || x >= 2**z || y >= 2**z) return;
  if (url.search && (!layer.startsWith(stations) || !/^\?lang=[a-zA-Z0-9_-]+$/.test(url.search))) return;
  const family = z >= 10 ? 'detail' : layer.startsWith(stations) ? 'stations' :
    layer === line ? 'tracks' : layer.split('_')[0];
  const pz = Math.min(z,10), px = x >> (z-pz), py = y >> (z-pz);
  const region = z < 5 ? 'overview' : `${x >> (z-5)}-${y >> (z-5)}`;
  const key = `${pz}/${px}/${py}`;
  return {z,x,y,layer,family,region,key,px,py};
}

// The importer selects fewer features at z10 and 11. In particular, do not
// turn service tracks or historic lines into current main lines on zoom-out.
function visible(layer,p,z) {
  if (layer === 'railway_signals') return z >= 14 || p.type !== 'tram';
  if (z >= 12) return true;
  if (layer === stations) return p.station != null &&
    !['abandoned','razed'].includes(p.state) && !['funicular','miniature'].includes(p.station) &&
    (z === 11 || (p.state !== 'disused' && p.station !== 'tram'));
  if (layer !== line) return true;
  if (!['present','construction','proposed'].includes(p.state) && !(z === 11 && p.state === 'disused')) return false;
  if (['subway','tram','monorail'].includes(p.feature)) return p.service == null;
  return ['rail','narrow_gauge','light_rail','ferry'].includes(p.feature) &&
    (p.service == null || (z === 11 && ['spur','yard'].includes(p.service)));
}

function layerNames(layer,z) {
  if (layer === stations && z > 16) return ['standard_station_entrances'];
  if (layer === stations) return [stations, ...(z === 14 ? ['standard_railway_grouped_station_areas'] : []),
    ...(z >= 16 ? ['standard_station_entrances'] : [])];
  if (layer === platforms) return [platforms,'standard_railway_platform_edges'];
  return [layer];
}

// A z14 count alone reads nine children. Scan the parent's coordinate
// streams once, then decode properties only for intersecting features.
export function indexRailParent(bytes) {
  const parent = new VectorTile(new Pbf(bytes));
  const bounds = new Map();
  const count = Object.values(parent.layers).reduce((n,layer)=>n+layer.length,0);
  return {
    byteLength:bytes.buffer.byteLength+count*16,
    layer(name) {
      const source = parent.layers[name];
      if (!source) return;
      if (!bounds.has(name)) {
        const boxes = new Int32Array(4*source.length);
        for (let i=0; i<source.length; i++) boxes.set(source.feature(i).bbox(),i*4);
        bounds.set(name,boxes);
      }
      return {source,boxes:bounds.get(name)};
    },
  };
}

export function sliceRailParent(parent,{x,y,z,px,py,layer}) {
  const layers = {};
  for (const name of layerNames(layer,z)) {
    const indexed = parent.layer(name);
    if (!indexed) continue;
    const {source,boxes} = indexed;
    const features = [];
    const scale = 2**(z-10), size = source.extent / scale;
    // Preserve the clipper's margin in parent units. A track stroke or
    // marker can paint inside the child even when its geometry is outside.
    const buffer = size * margin / extent;
    const west = (x - px*scale)*size, north = (y - py*scale)*size;
    for (let i=0; i<source.length; i++) {
      const k = i*4;
      if (boxes[k+2] < west-buffer || boxes[k] > west+size+buffer ||
          boxes[k+3] < north-buffer || boxes[k+1] > north+size+buffer) continue;
      const feature = source.feature(i);
      if (!visible(name,feature.properties,z)) continue;
      if (layer === platforms) feature.properties.atlas_platform = true;
      features.push(feature.toGeoJSON(px,py,10));
    }
    if (!features.length) continue;
    // Clip lines/rings crossing a child boundary. Returning an over-scaled
    // parent here would duplicate track-count halos and corrupt distances.
    const tile = geojsonvt({type:'FeatureCollection',features},
      {extent,buffer:margin,tolerance:0,maxZoom:z,indexMaxZoom:0}).getTile(z,x,y);
    if (tile?.features.length) layers[name] = tile;
  }
  const result = encode.fromGeojsonVt(layers,{version:2,extent});
  return result.buffer.slice(result.byteOffset,result.byteOffset+result.byteLength);
}
