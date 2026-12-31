import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync,
  statSync, truncateSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {readPublishedService, SERVICE_FILE as file, splitForPublication} from '../scripts/service-table-parts.mjs';
import {readTable, TABLES} from '../scripts/odbl-tables.mjs';

const cli = fileURLToPath(new URL('../scripts/service-table-parts.mjs', import.meta.url));
const MiB = 1024 * 1024, part0 = file + '.part-000', part1 = file + '.part-001', meta = file + '.parts.json';
const sha = data => createHash('sha256').update(data).digest('hex');
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-services-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}
function run(cwd, command, ...args) {
  return execFileSync(command, args, {cwd, stdio: 'pipe'});
}

test('both Git consumers retain a legacy gzip and restore refuses to overwrite', t => {
  const dir = fixture(t), git = (...args) => run(dir, 'git', ...args);
  const bytes = gzipSync('{"id":1}\n');
  writeFileSync(join(dir, file), bytes);
  run(dir, process.execPath, cli, 'split', '.');
  assert.deepEqual(readdirSync(dir), [file]);
  git('init', '-q', '-b', 'service-data');
  git('add', file);
  git('-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'table');
  git('remote', 'add', 'origin', '.');
  const result = readTable(TABLES.find(t => t.file === file), args => git(...args));
  assert.equal(result.commit, git('rev-parse', 'HEAD').toString().trim());
  assert.deepEqual(result.bytes, bytes);
  mkdirSync(join(dir, 'read'));
  const restore = () => run(dir, process.execPath, cli, 'restore', 'read');
  restore();
  assert.deepEqual(readFileSync(join(dir, 'read', file)), bytes);
  writeFileSync(join(dir, 'read', file), 'kept');
  assert.throws(restore, /EEXIST/);
  assert.equal(readFileSync(join(dir, 'read', file), 'utf8'), 'kept');
});

test('publisher splits only above 96 MiB, validates its output and preserves exact compressed bytes', t => {
  const dir = fixture(t), source = join(dir, file);
  writeFileSync(source, '');
  truncateSync(source, 96 * MiB);
  splitForPublication(dir);
  assert.deepEqual(readdirSync(dir), [file]);
  // Deflate stored blocks exercise the real boundary without random input.
  const data = gzipSync(Buffer.alloc(96 * MiB), {level: 0});
  const digest = sha(data);
  writeFileSync(source, data);
  writeFileSync(join(dir, 'state.json'), '{}');
  splitForPublication(dir);
  assert.equal(existsSync(source), false);
  assert.equal(statSync(join(dir, part0)).size, 80 * MiB);
  assert.equal(statSync(join(dir, part1)).size, data.length - 80 * MiB);
  const read = name => readFileSync(join(dir, name));
  assert.deepEqual(JSON.parse(read(meta)), {schema: 1, bytes: data.length, sha256: digest});
  const names = readdirSync(dir).reverse();
  assert.ok(readPublishedService(names, read).equals(data));
  assert.throws(() => readPublishedService(names, name => {
    const buf = read(name);
    if (name === part1) buf[0] ^= 1;
    return buf;
  }), /checksum/);
  assert.throws(() => readPublishedService(names, name => name === part0 ? read(part1) : read(name)), /length/);
});

test('invalid or already split inputs never replace the original', t => {
  const dir = fixture(t), source = join(dir, file);
  assert.throws(() => splitForPublication(dir), /unsplit/);
  writeFileSync(source, '');
  assert.throws(() => splitForPublication(dir), /size/);
  truncateSync(source, 1024 ** 3 + 1);
  assert.throws(() => splitForPublication(dir), /size/);
  writeFileSync(source, 'kept');
  writeFileSync(join(dir, meta), '{}');
  assert.throws(() => splitForPublication(dir), /unsplit/);
  assert.equal(readFileSync(source, 'utf8'), 'kept');
});

test('missing, ambiguous or damaged publications fail before reading any part', () => {
  const manifest = {schema: 1, bytes: 101 * MiB, sha256: 'a'.repeat(64)};
  const valid = Buffer.from(JSON.stringify(manifest));
  for (const names of [[], [file, meta], [file, part0], [part0, part1], [meta], [meta, part0],
    [meta, part0, part0], [meta, part0, part1, part1], [meta, part0, part1 + '\n'], [meta, part0, part1 + '/other']])
    assert.throws(() => readPublishedService(names, name => {
      assert.equal(name, meta);
      return valid;
    }), /Missing/);
  for (const data of [undefined, Buffer.alloc(0)]) assert.throws(() => readPublishedService([file], () => data), /size/);
  for (const data of [undefined, Buffer.alloc(1025), Buffer.from('null'), Buffer.from('!'),
    ...[{schema: 2}, {bytes: 96 * MiB}, {bytes: 1.5}, {bytes: 1024 ** 3 + 1}, {sha256: 'x'}]
      .map(fields => Buffer.from(JSON.stringify({...manifest, ...fields})))])
    assert.throws(() => readPublishedService([meta, part0, part1], name => {
      assert.equal(name, meta);
      return data;
    }), /manifest|JSON/);
});
