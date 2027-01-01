// Local-only transport for the existing cold browser check. The browser
// requests each range separately. The input candidate must match the pack.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {open, readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {readSource} from './build.mjs';
import {FORMAT, LIMIT, PAGE, RANGE} from './format.mjs';
import {ENERGY_VIEWPORT_BUDGET} from '../energy-viewport-acceptance.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export async function openViewFixture(prefix, candidate) {
  if (!candidate) throw Error('ENERGY_NETWORK_CANDIDATE is required with ENERGY_VIEW_PACK');
  const manifest = await readFile(prefix + '.json');
  const metadata = JSON.parse(manifest);
  assert.ok(manifest.length < LIMIT && metadata.format === FORMAT);
  const input = await readSource(candidate);
  for (const key of Object.keys(input)) assert.deepEqual(metadata[key], input[key], 'Wrong energy source ' + key);
  const file = await open(prefix + '.pack', 'r');
  try {
    assert.equal((await file.stat()).size, metadata.size);
    const hash = createHash('sha256');
    for await (const chunk of file.createReadStream({autoClose:false})) hash.update(chunk);
    assert.equal(hash.digest('hex'), metadata.sha256, 'Energy pack checksum mismatch');

    const manifestSha256 = sha(manifest);
    const module = await browserModule(manifestSha256);
    async function respond(path, requests) {
      let body, kind;
      if (path === 'manifest.json') {
        body = manifest;
        kind = 'manifest';
      } else {
        const match = /^pack\/(\d+)\/(\d+)$/.exec(path);
        assert.ok(match, 'Unexpected energy range');
        const [offset, size] = match.slice(1).map(Number);
        const page = offset >= metadata.tileBytes;
        assert.ok(size > 0 && size <= (page ? PAGE : RANGE));
        assert.ok(Number.isSafeInteger(offset + size) && offset + size <= (page ? metadata.size : metadata.tileBytes));
        body = Buffer.alloc(size);
        const {bytesRead} = await file.read(body, 0, size, offset);
        assert.equal(bytesRead, size, 'Truncated energy range');
        kind = page ? 'page' : 'tile';
      }
      requests.push({path, kind, bytes:body.length, status:200, sha256:sha(body)});
      return body;
    }
    return {manifestSha256, module, respond, close:() => file.close()};
  } catch (error) {
    await file.close();
    throw error;
  }
}

async function browserModule(manifestSha256) {
  // Keep all body reads in the renderer, including retries and cancellations.
  const contents = `
  import {createViewReader} from './reader.mjs';
  export function createEnergyNetworkProtocol({root,active}) {
    const read = async (path,signal) => {
      const response = await fetch(new URL(path,root), {signal});
      if (!response.ok) throw Error('Local energy read failed');
      return new Uint8Array(await response.arrayBuffer());
    };
    return createViewReader({
      active, manifestSha256:'${manifestSha256}',
      manifest:signal => read('manifest.json', signal),
      range:(offset,size,signal) => read('pack/' + offset + '/' + size, signal)
    }).protocol;
  }`;
  const result = await build({
    stdin:{contents, resolveDir:fileURLToPath(new URL('.', import.meta.url))},
    bundle:true, write:false, platform:'browser', format:'esm', target:'es2022'
  });
  return result.outputFiles[0].text;
}

export function assertViewDemand({requests, protocolRequests, errors, active, camera, populated}) {
  assert.equal(LIMIT, ENERGY_VIEWPORT_BUDGET);
  assert.deepEqual(errors, [], 'Renderer or range failure invalidates sample');
  for (const url of protocolRequests)
    assert.match(url, /^energynetwork:\/\/(overview|context|detail|equipment)\/\d+\/\d+\/\d+$/);
  for (const row of requests) {
    assert.equal(row.status, 200);
    assert.match(row.sha256, /^[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(row.bytes) && row.bytes > 0 && row.bytes < LIMIT);
    assert.ok(['manifest','tile','page'].includes(row.kind));
    if (row.kind !== 'manifest') assert.ok(row.bytes <= (row.kind === 'page' ? PAGE : RANGE));
  }
  if (active) {
    assert.ok(protocolRequests.length);
    assert.equal(requests[0]?.kind, 'manifest');
    assert.ok(requests.some(r => r.kind === 'page'), 'Cold energy directory required');
    if (camera.expectedBundle) {
      const tier = camera.expectedBundle.split('/')[0], [lon, lat] = camera.center;
      const z = camera.zoom, n = 2 ** z;
      const x = Math.floor((lon + 180) / 360 * n);
      const y = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) * n / 2);
      const url = ['energynetwork:','',tier,z,x,y].join('/');
      assert.ok(protocolRequests.includes(url) && populated.includes(url) && requests.some(r => r.kind === 'tile'),
        'Cold view missed the populated tile from the largest source bundle');
    }
  } else {
    assert.equal(protocolRequests.length, 0);
    assert.equal(requests.length, 0);
  }
  const sum = rows => rows.reduce((n,r) => n + r.bytes, 0);
  const bytes = sum(requests), metadataBytes = sum(requests.filter(r => r.kind !== 'tile'));
  const uniqueFiles = new Set(requests.map(r => r.path)).size;
  assert.ok(bytes < LIMIT, `Energy viewport requires ${bytes} bytes`);
  return {bytes, metadataBytes, tileBytes:bytes - metadataBytes, requests:requests.length,
    uniqueFiles, repeatedResponses:requests.length - uniqueFiles, protocolRequests:protocolRequests.length,
    budget:LIMIT, withinBudget:true};
}
