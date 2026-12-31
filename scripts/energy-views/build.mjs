// Transcode the held schema-4 candidate locally. This never writes to its
// source, the live publisher, or the public map. The dry run and file writer
// execute the same compression, layout, hashing and budget calculation.
import {createHash} from 'node:crypto';
import {closeSync, openSync, writeFileSync, writeSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gzipSync} from 'node:zlib';
import {currentFilter} from '../extract-release.mjs';
import {validateEnergyNetwork} from '../validate-energy-network.mjs';
import {ENERGY_SOURCES} from '../energy-network-schema.mjs';
import {encodeDisplay, MAX_RAW} from './tile.mjs';
import {FORMAT, REF, LIMIT, RANGE, HASH, address} from './format.mjs';
import {measure} from './measure.mjs';

const sha = data => createHash('sha256').update(data).digest();
const zip = data => gzipSync(data, {level:9});

// Retain coordinates and fixed-width references, never all tile bodies.
// Reserve in chunks so a multi-million-tile zoom needs no large object graph.
class Layer {
  count = 0;
  chunks = [];

  add(cell, ref) {
    const i = this.count++ % 16384;
    if (!i) this.chunks.push({cells:new Float64Array(16384), refs:Buffer.alloc(16384 * REF)});
    const {cells, refs} = this.chunks.at(-1);
    cells[i] = cell;
    refs.set(ref, i * REF);
  }
  ref(i) {
    const offset = (i % 16384) * REF;
    return this.chunks[Math.floor(i / 16384)].refs.subarray(offset, offset + REF);
  }
  get cells() {
    const result = new Float64Array(this.count);
    for (const [i, part] of this.chunks.entries()) {
      const offset = 16384 * i;
      result.set(part.cells.subarray(0, this.count - offset), offset);
    }
    return result;
  }
  length = i => this.ref(i).readUInt32LE(8);
}

// Sort once, then stream sibling groups to their parents. Even at zoom 20
// only ten partially written pages are open at any given time.
function directory(z, layer, append) {
  if (!layer.count) return null;
  const width = 2 ** z, keys = layer.cells;
  for (let i = 0; i < keys.length; i++) {
    const cell = keys[i];
    keys[i] = address(z, cell % width, Math.floor(cell / width));
  }
  const order = new Uint32Array(keys.length);
  for (let i = 0; i < order.length; i++) order[i] = i;
  order.sort((a,b) => keys[a] - keys[b]);
  const depth = Math.ceil(z / 2), pages = [];
  let root;
  function flush(level) {
    const {mask, children, parent} = pages[level];
    const head = Buffer.alloc(2);
    head.writeUInt16LE(mask);
    const ref = append(Buffer.concat([head, ...children]));
    if (level + 1 === depth) root = ref;
    else add(level + 1, parent, ref);
  }
  function add(level, key, ref) {
    const parent = Math.floor(key / 16), bit = 1 << (key % 16);
    if (pages[level]?.parent !== parent) {
      if (pages[level]) flush(level);
      pages[level] = {parent, mask:0, children:[]};
    }
    const page = pages[level];
    if (page.mask & bit) throw Error('Duplicate energy tile');
    page.mask |= bit;
    page.children.push(ref);
  }
  for (const i of order) add(0, keys[i], layer.ref(i));
  for (let level = 0; level < depth; level++) flush(level);
  return root.toString('hex');
}

// Each extra range consumes a digest slot in the first. Allocate exactly
// enough slots that the stored bytes occupy 1 + n ranges. A failed request
// only needs its own bytes again, even for a very large inspection tile.
export function frame(body) {
  if (body.length <= RANGE) return body;
  const n = Math.ceil((body.length - RANGE) / (RANGE - HASH));
  if (body.length + n * HASH >= LIMIT || n * HASH >= RANGE) throw Error('Oversized energy view block');
  const bytes = Buffer.allocUnsafe(n * HASH + body.length);
  bytes.set(body, n * HASH);
  for (let i = 0; i < n; i++) {
    const start = (i + 1) * RANGE;
    bytes.set(sha(bytes.subarray(start, start + RANGE)), i * HASH);
  }
  return bytes;
}

export function writeTile(raw, z, append) {
  if (!raw.length || raw.length > MAX_RAW) throw Error('Invalid energy source tile size');
  const body = Buffer.concat([Buffer.from([0]), zip(raw)]);
  const source = append(frame(body));
  // Small individual tiles already compress well. Avoid a second range
  // on inspection wherever the display record would save very little.
  if (z < 8 || body.length >= 1800) {
    const drawing = encodeDisplay(raw, z);
    if (drawing.length > MAX_RAW) throw Error('Invalid energy drawing size');
    const reduced = Buffer.concat([Buffer.from([1]), source, zip(drawing)]);
    if (reduced.length < body.length) return append(frame(reduced));
  }
  return source;
}

// Bind the exact source contents as well as the selection and timestamps.
// Coordinates and lengths disambiguate paths and concatenated tile bodies.
export async function readSource(root, onTile) {
  const origin = await readFile(join(root, 'manifest.json'));
  const {schema, selectionFilters} = JSON.parse(origin);
  if (schema !== 4) throw Error('Expected schema 4');
  if (selectionFilters?.region !== currentFilter('region') || selectionFilters?.gap !== currentFilter('gap/0'))
    throw Error('Outdated energy selection filters');
  const tiles = createHash('sha256'), header = Buffer.alloc(16);
  const source = await validateEnergyNetwork(root, {onTile(z,x,y,raw) {
    header.writeUInt32LE(z);
    header.writeUInt32LE(x, 4);
    header.writeUInt32LE(y, 8);
    header.writeUInt32LE(raw.length, 12);
    tiles.update(header).update(raw);
    onTile?.(z,x,y,raw);
  }});
  if (!origin.equals(await readFile(join(root, 'manifest.json')))) throw Error('Energy source changed');
  return {source:sha(origin).toString('hex'), tilesSha256:tiles.digest('hex'),
    tiles:source.tiles, selectionFilters:source.selectionFilters};
}

export async function buildEnergyViews(root, write = () => {}) {
  const zooms = new Map(), roots = {}, pack = createHash('sha256');
  for (const {minzoom,maxzoom} of Object.values(ENERGY_SOURCES)) {
    for (let z = minzoom; z <= maxzoom; z++) zooms.set(z, new Layer());
  }
  let size = 0, blocks = 0, drawings = 0;
  function append(bytes) {
    if (!bytes.length || bytes.length >= LIMIT || !Number.isSafeInteger(size + bytes.length))
      throw Error('Invalid energy block size');
    const ref = Buffer.alloc(REF);
    ref.writeBigUInt64LE(BigInt(size));
    ref.writeUInt32LE(bytes.length, 8);
    ref.set(sha(bytes.subarray(0, RANGE)), 12);
    write(bytes, size);
    pack.update(bytes);
    size += bytes.length;
    blocks++;
    return ref;
  }
  const input = await readSource(root, (z,x,y,raw) => {
    const before = blocks;
    const ref = writeTile(raw, z, append);
    if (blocks - before === 2) drawings++;
    zooms.get(z).add(y * 2 ** z + x, ref);
  });
  const tileBytes = size;
  for (const [z, layer] of zooms) roots[z] = directory(z, layer, append);
  const metadata = {format:FORMAT, ...input, size, sha256:pack.digest('hex'), tileBytes, roots};
  const manifest = Buffer.from(JSON.stringify(metadata));
  if (manifest.length >= LIMIT) throw Error('Oversized energy view manifest');
  const report = {metadata, manifestSha256:sha(manifest).toString('hex'), blocks, drawings,
    tileBytes, directoryBytes:size - tileBytes, ...measure(zooms, manifest.length)};
  return {manifest, report};
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [, , root, output] = process.argv;
  if (!root) throw Error('Usage: node scripts/energy-views/build.mjs candidate [output-prefix]');
  const fd = output ? openSync(output + '.pack', 'wx') : undefined;
  try {
    const write = fd === undefined ? undefined : bytes => {
      for (let i = 0; i < bytes.length;) {
        const n = writeSync(fd, bytes, i);
        if (!n) throw Error('Short energy file write');
        i += n;
      }
    };
    const {manifest, report} = await buildEnergyViews(root, write);
    if (output) writeFileSync(output + '.json', manifest, {flag:'wx'});
    console.log(JSON.stringify(report, null, 2));
    if (!report.withinBudget) process.exitCode = 1;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
