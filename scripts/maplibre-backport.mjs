import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

// The npm archive contains the original TypeScript and its distribution map.
// Verify that the tiny distribution edit corresponds to the reviewed source,
// rather than accepting a same-looking minified loop from an unknown release.
export async function verifyMapLibreBackportSource(root = 'node_modules/maplibre-gl') {
  await verifyMapLibreGeoJSONSource(root);
  const source = await readFile(`${root}/src/util/dom.ts`);
  assert.equal(createHash('sha256').update(source).digest('hex'),
    '185a0ae3e1f09e40d3cfa2b40fa863be7b814526cea45479e89e38545c932364');
  const mapBytes = await readFile(`${root}/dist/maplibre-gl.js.map`);
  assert.equal(createHash('sha256').update(mapBytes).digest('hex'),
    'a09ebdfe7d8a259b7c67a470caa2d4e57d31262bc99020ec41983d3325fa9901');
  const map = JSON.parse(mapBytes), index = map.sources.indexOf('../src/util/dom.ts');
  const pbfPath = '../node_modules/pbf/index.js';
  assert.equal(map.sources.filter(path => path === pbfPath).length, 1);
  const bundledPbf = map.sourcesContent[map.sources.indexOf(pbfPath)];
  assert.equal(createHash('sha256').update(bundledPbf).digest('hex'),
    '2ed4c1b4184b61946771788c6c6691bf4e683b751f9d9189236e3e5b7ac329fd');
  assert.equal(bundledPbf.split('c = lead - 0xD800 << 10 | c - 0xDC00 | 0x10000;').length, 2);
  assert.equal(bundledPbf, await readFile(`${root}/node_modules/pbf/index.js`, 'utf8'));
  const angleSource=await readFile(`${root}/src/util/util.ts`, 'utf8');
  assert.equal(createHash('sha256').update(angleSource).digest('hex'),
    '2ae8b36ef18efc2cf4292a9e8e6e3409848d66b95afd840309e99041e31b7af2');
  assert.equal(map.sourcesContent[map.sources.indexOf('../src/util/util.ts')],angleSource);
  assert.equal(angleSource.split('const angle = Math.acos(dot);').length,2);

  const demandSources = [
    ['src/style/style_layer_index.ts', '8a33791b2c122a7fc6cd06e77a30d33f87e2a5d8c9ef7b9731cb6ba69be2b1d2'],
    ['src/source/geojson_source.ts', 'e99e3802e6c58e25a41a332e28b7e27aa35d39f3a4bbcea805bbc495e776ef3b'],
    ['src/source/vector_tile_source.ts', '56c194decefe9278c8ad7d12529ce505b06730ee7ce79d83c4ad17b8a64966e5'],
    ['src/source/vector_tile_worker_source.ts', 'abf4253185c46ed604b46d6ffc7e499a2997d091a3a848e8b5d942b1047d30ef'],
    ['src/style/style.ts', 'd7c145463897f3a07cb379c5d29df18c2793ffa359eccf70ee8b03e7f83816d8'],
    ['src/ui/handler/touch_pan.ts', '84eb2ada1ea6bc247fbd1afcaaf8138024b3108a78b10bc061d13d4aa8898f6d'],
    ['src/ui/map.ts', '796a5bb616f87ee26de1241c5375db0569a6a5ce0122954e16ce1c11c574763e'],
    ['src/tile/tile.ts', 'e40cf65d5ff780cc1cbd043196c8e5487814c31268f4fd3386befb0778aa6aab'],
    ['src/source/vector_tile_overzoomed.ts', '44fe65749c92fe0f47e1c95d7bd88da115e62b8f65827649a8a78022fb3af136'],
    ['src/tile/tile_manager.ts', '85eb7378a8e127d8d99c931899c2c87a49dd388f0c538ff74647a2972ee326ce'],
    ['src/util/ajax.ts', '6218f2bebd558afd5ae92b256a44bbdc5428be0b55d203f4882a32e5a08aa557'],
  ];
  for (const [path, sha256] of demandSources) {
    const raw = await readFile(`${root}/${path}`);
    assert.equal(createHash('sha256').update(raw).digest('hex'), sha256, path);
    const entries = map.sources.map((value, i) => value === '../' + path ? i : -1).filter(i => i >= 0);
    assert.equal(entries.length, 1, path);
    assert.equal(map.sourcesContent[entries[0]], raw.toString('utf8'), path);
  }
  assert.ok(index >= 0);
  assert.equal(map.sourcesContent[index], source.toString('utf8'));
  const original = 'for (const {name, value} of elem.attributes) {';
  assert.equal(source.toString('utf8').split(original).length, 2);
  // Exact source change from upstream's public fix commit 1da69f3cd913a39fa948708e01478663bf48bc27.
  return source.toString('utf8').replace(original,
    'for (const {name, value} of Array.from(elem.attributes)) {');
}

// Atlas-local repair, not an upstream release: a second interrupted reload
// consumes no ParsingState, so preserve each worker tile's raw bytes until a
// parse actually returns. Weak keys cannot retain removed worker tiles.
export async function verifyMapLibreGeoJSONSource(root = 'node_modules/maplibre-gl') {
  const source = await readFile(`${root}/src/source/geojson_worker_source.ts`, 'utf8');
  assert.equal(createHash('sha256').update(source).digest('hex'),
    'ede54a37fe4e9a5ba5a80941127ed5942d0d9d77ad921af3138c46d488b3cb14');
  const mapBytes = await readFile(`${root}/dist/maplibre-gl.js.map`);
  assert.equal(createHash('sha256').update(mapBytes).digest('hex'),
    'a09ebdfe7d8a259b7c67a470caa2d4e57d31262bc99020ec41983d3325fa9901');
  const map = JSON.parse(mapBytes), index = map.sources.indexOf('../src/source/geojson_worker_source.ts');
  assert.ok(index >= 0);
  assert.equal(map.sourcesContent[index], source);
  const edits = [
    ['    tileState: WorkerTileState;', '    tileState: WorkerTileState;\n    _atlasPendingRaw?: WeakMap<WorkerTile, ParsingState>;'],
    ['    async _parseWorkerTile(workerTile: WorkerTile, params: WorkerTileParameters, parseState?: ParsingState): Promise<WorkerTileResult> {',
      '    async _parseWorkerTile(workerTile: WorkerTile, params: WorkerTileParameters, parseState?: ParsingState): Promise<WorkerTileResult> {\n        this._atlasPendingRaw ||= new WeakMap();\n        if (parseState) this._atlasPendingRaw.set(workerTile, parseState);\n        const pendingRaw = this._atlasPendingRaw.get(workerTile);'],
    ['        if (parseState) {\n            const {rawData} = parseState;', '        if (pendingRaw) {\n            const {rawData} = pendingRaw;'],
    ["            result = extend({rawTileData: rawData.slice(0), encoding: 'mvt'}, result);", "            result = extend({rawTileData: rawData.slice(0), encoding: 'mvt'}, result);\n            this._atlasPendingRaw.delete(workerTile);"],
  ];
  let patched = source;
  for (const [before, after] of edits) {
    assert.equal(patched.split(before).length, 2);
    patched = patched.replace(before, after);
  }
  return patched;
}
