// One-to-one display records for a staged energy-network MVT. The companion
// source tile is immutable and is fetched only to inspect a selected object.
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import encode from 'vt-pbf';
import {EXTENT, displayStep, styleFields, position, coordinates, displayPath, locator} from './display.mjs';

const layerName = 'atlas_energy_network';
const invalid = () => new Error('Invalid energy display tile');
export const MAX_RAW = 16 * 1024 * 1024;

function ordered(raw, zoom) {
  const layers = new VectorTile(new Pbf(raw)).layers;
  const layer = layers[layerName], step = displayStep(zoom);
  if (!layer?.length || layer.extent !== EXTENT || Object.keys(layers).length !== 1) throw invalid();
  const records = [];
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i), paths = feature.loadGeometry();
    if (!paths[0]?.length || Object.hasOwn(feature.properties, locator)) throw invalid();
    records.push({i, feature, paths, first:position(paths[0][0], step)});
  }
  return records.sort((a, b) => a.first - b.first || a.i - b.i);
}

// The paint dictionary retains the actual values used by the style. Never
// infer numerical voltages from a colour or label a bucket as an observation.
function checkStyle(fields, z) {
  const [type, state, domain, line, voltage, min, tier] = fields;
  if (fields.length !== styleFields.length + 1 || ![1, 2, 3].includes(type) ||
      ![state, domain, line, tier].every(value => typeof value === 'string' && value) ||
      !Number.isFinite(voltage) || !Number.isInteger(min) || min < 5 ||
      (z === 20 ? min !== z : min > z)) throw invalid();
  return type;
}

const strides = [1, 4, 8];
const residual = (step, type, stride) => step > 1 && (type === 3 || type === 2 && stride === 1);

// Separate columns keep the large spatial deltas out of the highly repetitive
// style and path streams. Each path starts independently, including holes.
// Store the grid in the length code. Each of the three coordinate streams
// contains interleaved (dx,dy) pairs at a single resolution.
export function encodeDisplay(raw, zoom) {
  const records = ordered(raw, zoom), step = displayStep(zoom);
  const columns = Array.from({length:9}, () => new Pbf());
  const [dictionary, styles, parts, lengths, starts, offsets, ...deltas] = columns;
  const labels = new Map();
  let previous = 0;
  for (const {feature, paths} of records) {
    const {type, properties:p} = feature;
    const fields = [type, ...styleFields.map(k => p[k])];
    checkStyle(fields, zoom);
    const key = JSON.stringify(fields);
    if (!labels.has(key)) {
      labels.set(key, labels.size);
      dictionary.writeString(key);
    }
    styles.writeVarint(labels.get(key));
    parts.writeVarint(paths.length);
    for (const original of paths) {
      const first = original[0], code = position(first, step);
      const {path, stride} = displayPath(original, type, paths.length, step);
      const index = strides.indexOf(stride);
      const delta = deltas[index];
      lengths.writeVarint(path.length * strides.length + index);
      starts.writeSVarint(code - previous);
      previous = code;
      if (residual(step, type, stride)) {
        const [x,y] = coordinates(code, step);
        offsets.writeVarint((first.x - x + 4) * 8 + first.y - y + 4);
      }
      for (let i = 1; i < path.length; i++) {
        delta.writeSVarint(path[i].x - path[i-1].x);
        delta.writeSVarint(path[i].y - path[i-1].y);
      }
    }
  }
  const packed = new Pbf();
  packed.writeVarint(records.length);
  packed.writeVarint(labels.size);
  for (const column of columns) packed.writeBytes(column.finish());
  return packed.finish();
}

function bounded(n, min, max) {
  if (!Number.isSafeInteger(n) || n < min || n > max) throw invalid();
  return n;
}
const point = (x,y) => [bounded(x, -68, EXTENT + 68), bounded(y, -68, EXTENT + 68)];

// Inverse of encodeDisplay. Keep tiny paths, multipart lines, winding and
// every original ring distinct. Bound decoded work before constructing MVT.
export function decodeDisplay(bytes, z, x, y, generation) {
  const stream = new Pbf(bytes), step = displayStep(z);
  const count = bounded(stream.readVarint(), 1, 100000);
  const styleCount = bounded(stream.readVarint(), 1, count);
  const columns = Array.from({length:9}, () => new Pbf(stream.readBytes()));
  if (stream.pos !== stream.length) throw invalid();
  const [dictionary, styles, parts, lengths, starts, offsets, ...deltas] = columns;
  const labels = [];
  for (let i = 0; i < styleCount; i++) {
    const fields = JSON.parse(dictionary.readString());
    const type = checkStyle(fields, z);
    labels.push({type, tags:Object.fromEntries(styleFields.map((k,j) => [k, fields[j+1]]))});
  }
  const features = [];
  let code = 0, remaining = 1000000;
  for (let i = 0; i < count; i++) {
    const {type, tags} = labels[bounded(styles.readVarint(), 0, labels.length - 1)];
    const geometry = [], n = bounded(parts.readVarint(), 1, remaining);
    for (let j = 0; j < n; j++) {
      const length = lengths.readVarint(), index = length % strides.length;
      const stride = strides[index], delta = deltas[index];
      const size = bounded(Math.floor(length / strides.length), 1, type === 1 ? Math.min(1, remaining) : remaining);
      remaining -= size;
      if (stride !== 1 && !(step > 1 && (type === 2 && stride === step || type === 3 && stride === 4 && n === 1))) throw invalid();
      code = bounded(code + starts.readSVarint(), 0, (1 << 26) - 1);
      let [a,b] = coordinates(code, step);
      if (residual(step, type, stride)) {
        const bits = bounded(offsets.readVarint(), 0, 63);
        a += (bits >> 3) - 4;
        b += (bits & 7) - 4;
      }
      const path = [point(a,b)];
      for (let k = 1; k < size; k++) {
        a += stride * delta.readSVarint();
        b += stride * delta.readSVarint();
        path.push(point(a,b));
      }
      if (type === 3) path.push(path[0]);
      geometry.push(type === 1 ? path[0] : path);
    }
    features.push({type, geometry, tags:{...tags, [locator]:[generation,z,x,y,i].join('/')}});
  }
  if (columns.some(c => c.pos !== c.length)) throw invalid();
  return encode.fromGeojsonVt({[layerName]:{features}}, {version:2, extent:EXTENT});
}

export function inspectionFeature(raw, z, x, y, index) {
  const rows = ordered(raw, z);
  return rows[bounded(index, 0, rows.length - 1)].feature.toGeoJSON(x, y, z);
}
