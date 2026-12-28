// The staged and extract publishers use temporary Git worktrees. Split the
// compressed bytes there only. Every consumer gets the same single gzip,
// preserving ODbL hashes, service snapshots and section bindings.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync, readFileSync, readdirSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

export const SERVICE_FILE = 'service-routes.ndjson.gz';
const MANIFEST = SERVICE_FILE + '.parts.json';
const PART_BYTES = 80 * 1024 ** 2, SINGLE_LIMIT = 96 * 1024 ** 2;
const LEGACY_LIMIT = 100 * 1024 ** 2; // allow existing blobs up to GitHub's limit
const MAX_BYTES = 1024 ** 3; // same input bound as the ODbL publication reader
const count = bytes => Math.ceil(bytes / PART_BYTES);
const partName = i => SERVICE_FILE + '.part-' + String(i).padStart(3, '0');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const tableNames = names => names.filter(name => name.startsWith(SERVICE_FILE));

export function readPublishedService(names, read) {
  const files = tableNames(names);
  if (files.length === 1 && files[0] === SERVICE_FILE) {
    const data = read(SERVICE_FILE, LEGACY_LIMIT);
    if (!Buffer.isBuffer(data) || !data.length || data.length > LEGACY_LIMIT) throw Error('Invalid service table size');
    return data;
  }
  if (!files.includes(MANIFEST) || files.includes(SERVICE_FILE))
    throw Error('Missing or ambiguous service table');
  const meta = read(MANIFEST, 1024);
  if (!Buffer.isBuffer(meta) || meta.length > 1024) throw Error('Invalid service table manifest');
  const {schema, bytes, sha256: expected} = JSON.parse(meta) ?? {};
  if (schema !== 1 || !Number.isSafeInteger(bytes) || bytes <= SINGLE_LIMIT || bytes > MAX_BYTES ||
      typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected)) throw Error('Invalid service table manifest');
  const parts = Array.from({length: count(bytes)}, (_, i) => partName(i));
  if (files.length !== parts.length + 1 || parts.some(name => !files.includes(name)))
    throw Error('Missing or extra service table part');
  const result = Buffer.alloc(bytes);
  for (const [i, name] of parts.entries()) {
    const offset = i * PART_BYTES, length = Math.min(PART_BYTES, bytes - offset);
    const part = read(name, length);
    if (!Buffer.isBuffer(part) || part.length !== length) throw Error('Wrong service table part length');
    part.copy(result, offset);
  }
  if (sha256(result) !== expected) throw Error('Service table checksum mismatch');
  return result;
}

export function splitForPublication(directory) {
  const path = name => join(directory, name);
  const files = tableNames(readdirSync(directory));
  if (files.length !== 1 || files[0] !== SERVICE_FILE) throw Error('Expected one unsplit service table');
  const stat = lstatSync(path(SERVICE_FILE));
  if (!stat.isFile() || !stat.size || stat.size > MAX_BYTES) throw Error('Invalid service table size');
  if (stat.size <= SINGLE_LIMIT) return;
  const data = readFileSync(path(SERVICE_FILE));
  if (data.length !== stat.size) throw Error('Service table size changed');
  const manifest = {schema: 1, bytes: data.length, sha256: sha256(data)};
  for (let i = 0; i < count(data.length); i++)
    writeFileSync(path(partName(i)), data.subarray(i * PART_BYTES, (i + 1) * PART_BYTES), {flag: 'wx'});
  writeFileSync(path(MANIFEST), JSON.stringify(manifest) + '\n', {flag: 'wx'});
  // Do not drop the input until its exact reconstruction has been checked.
  const names = readdirSync(directory).filter(name => name !== SERVICE_FILE);
  readPublishedService(names, name => readFileSync(path(name)));
  unlinkSync(path(SERVICE_FILE));
}

export function readServiceFromGit(git = (args, options) => execFileSync('git', args, options)) {
  const names = git(['ls-tree', '-z', '--name-only', 'FETCH_HEAD']).toString().split('\0');
  return readPublishedService(names, (name, maxBuffer) => git(['show', 'FETCH_HEAD:' + name], {maxBuffer}));
}

export function restoreFromGit(directory) {
  writeFileSync(join(directory, SERVICE_FILE), readServiceFromGit(), {flag: 'wx'});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, directory] = process.argv.slice(2);
  if (action === 'split' && directory) splitForPublication(directory);
  else if (action === 'restore' && directory) restoreFromGit(directory);
  else throw Error('Usage: service-table-parts.mjs split|restore <directory>');
}
