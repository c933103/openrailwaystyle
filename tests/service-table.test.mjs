import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gzipSync} from 'node:zlib';
import {readTable, writeTable} from '../scripts/service-routes.mjs';
import {readServiceTable, writeServiceTable} from '../scripts/service-routes-files.mjs';

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), 'service-table-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return pathToFileURL(dir + '/');
}
const name = 'service-routes.ndjson.gz';

test('Service table keeps UTF-8, long rows, legacy geometry and canonical gzip bytes across chunks', async t => {
  const dir = await folder(t);
  const prefix = '{"type":"route","key":"r9","label":"';
  const long = prefix + 'a'.repeat(256 * 1024 - prefix.length - 1) + '𠮷線'.repeat(50000) + '"}';
  const short = '{"type":"route","key":"r2","label":"Métro"}';
  const way = '{"type":"way","id":3,"lines":[[[2,3],[3,4]]],"nextLines":{"B":[[[4,5],[5,6]]]}}';
  const input = [long, '', way, short].join('\n');
  const table = await readServiceTable(gzipSync(input));
  assert.deepEqual(table, readTable(input), 'includes an unterminated final record');
  await writeServiceTable(dir, table);
  const bytes = await readFile(new URL(name, dir));
  assert.deepEqual(bytes, gzipSync(writeTable(table), {level: 9}));
  assert.deepEqual(await readServiceTable(bytes), table);
  await writeServiceTable(dir, readTable(''));
  assert.deepEqual(await readFile(new URL(name, dir)), gzipSync('\n', {level: 9}));
});

test('publication sorts routes by key and ways numerically with a final newline', async t => {
  const dir = await folder(t);
  const table = {routes: new Map([['r2', {key: 'r2'}], ['r10', {key: 'r10'}]]),
    ways: new Map([[100, {id: 100}], [30, {id: 30}]])};
  const expected = [
    '{"type":"route","key":"r10"}', '{"type":"route","key":"r2"}',
    '{"type":"way","id":30}', '{"type":"way","id":100}', '',
  ].join('\n');
  assert.equal(writeTable(table), expected);
  await writeServiceTable(dir, table);
  assert.deepEqual(await readFile(new URL(name, dir)), gzipSync(expected, {level: 9}));
});

test('Service table rejects truncated gzip and malformed rows and keeps the previous file on write failure', async t => {
  const dir = await folder(t), file = new URL(name, dir);
  const ok = gzipSync('{"type":"route","key":"r1"}\n');
  await assert.rejects(readServiceTable(ok.subarray(0, -4)), {code: 'Z_BUF_ERROR'});
  await assert.rejects(readServiceTable(gzipSync('{bad}\n')), SyntaxError);
  await assert.rejects(readServiceTable(gzipSync('{"type":"route","key":"r2"}\n{')), SyntaxError);
  await writeFile(file, ok);
  const bad = readTable('{"type":"route","key":"r1"}');
  bad.routes.get('r1').self = bad.routes.get('r1');
  await assert.rejects(writeServiceTable(dir, bad), TypeError);
  assert.deepEqual(await readFile(file), ok);
  assert.deepEqual(await readdir(dir), [name]);
});
