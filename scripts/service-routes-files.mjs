// The files a service-route snapshot publishes, whichever source built its
// table (build-service-routes.mjs from Overpass or the railway-ways store,
// build-extract-service-routes.mjs from the Geofabrik extracts): the table
// (service-routes.ndjson.gz), the tiles (<z>/<x>/<y>.pbf.gz) and their
// index (index.json).
import {createWriteStream} from 'node:fs';
import {mkdir, mkdtemp, rename, rm, writeFile} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createGunzip, createGzip, gzipSync} from 'node:zlib';
import {buildTiles, readTable, tableRows} from './service-routes.mjs';

const dirUrl = out => out instanceof URL ? out : pathToFileURL(String(out).replace(/\/?$/, '/'));

// Decode UTF-8 across compressed blocks and pass complete records to the
// same parser as the small fixtures. Keep just the unfinished row as carry.
const CHUNK_SIZE = 256 * 1024;
export async function readServiceTable(bytes) {
  const stream = createGunzip({chunkSize: CHUNK_SIZE}).setEncoding('utf8');
  stream.end(bytes);
  const table = readTable('');
  let tail = '';
  for await (const chunk of stream) {
    const text = tail + chunk, end = text.lastIndexOf('\n') + 1;
    if (end) readTable(text.slice(0, end), table, false);
    tail = text.slice(end);
  }
  return readTable(tail, table);
}

function* chunks(table) {
  let text = '';
  for (const row of tableRows(table)) {
    text += row;
    if (text.length >= CHUNK_SIZE) {
      yield text;
      text = '';
    }
  }
  if (text) yield text;
}

export async function writeServiceTable(dir, table) {
  const target = new URL('service-routes.ndjson.gz', dir);
  const scratch = await mkdtemp(new URL('.routes-', dir));
  const temp = join(scratch, 'table.gz');
  try {
    await pipeline(chunks(table), createGzip({level: 9}), createWriteStream(temp, {flags: 'wx'}));
    await rename(temp, target);
  } finally {
    await rm(scratch, {recursive: true, force: true});
  }
}

export async function writeServiceFiles(out, table) {
  const dir = dirUrl(out);
  await mkdir(dir, {recursive: true});
  await writeServiceTable(dir, table);
  const index = [];
  let tileBytes = 0;
  for (const [key, data] of buildTiles(table)) {
    const [z, x] = key.split('/');
    await mkdir(new URL(`${z}/${x}/`, dir), {recursive: true});
    const gz = gzipSync(data, {level: 9});
    tileBytes += gz.length;
    await writeFile(new URL(`${key}.pbf.gz`, dir), gz);
    index.push(key);
  }
  await writeFile(new URL('index.json', dir), JSON.stringify({tiles: index.sort()}));
  return {tiles: index.length, tileBytes};
}
