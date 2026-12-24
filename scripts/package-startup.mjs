// Assemble only the three startup files. Preserve the source tree used for
// style reproducibility, debugging and compatibility with older workers.
import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {MAPLIBRE_MONGOLIAN_SOURCE, createMapLibreTileDemand} from '../styles/map-controls.mjs';

export async function packageStartup(root = resolve('styles')) {
  const html = await readFile(join(root, 'index.html'), 'utf8');
  const entry = /<script type="module" src="app\.mjs\?v=([\w.-]+)">/;
  const version = html.match(entry)?.[1];
  assert.ok(version, 'Missing versioned Atlas entry');
  const regions = './imagery-regions.mjs?v=' + version;
  const result = await build({
    absWorkingDir: root, entryPoints: ['app.mjs'], bundle: true, write: false,
    platform: 'browser', format: 'esm', target: 'es2022', charset: 'utf8',
    minify: true, legalComments: 'eof', metafile: true, external: [regions],
    // Cache recovery embeds these exact definitions into pinned renderer
    // bytes. Function.toString() on the minified functions would differ.
    define: {
      'import.meta.atlasMongolianSource': JSON.stringify(MAPLIBRE_MONGOLIAN_SOURCE),
      'import.meta.atlasDemandSource': JSON.stringify(createMapLibreTileDemand.toString()),
    },
    logOverride: {'empty-glob': 'error'},
  });
  // All other native imports are contained in app.mjs. Keep optional imagery
  // data lazy and the worker's bundled shell in step with that contract.
  const [output] = Object.values(result.metafile.outputs);
  assert.equal(result.outputFiles.length, 1);
  assert.deepEqual(output.imports, [{path: regions, kind: 'dynamic-import', external: true}]);
  assert.deepEqual(output.exports, ['map']);
  const source = await readFile(join(root, 'world.style.json'), 'utf8');
  const compact = JSON.stringify(JSON.parse(source)) + '\n';
  return {
    'app.mjs': result.outputFiles[0].contents,
    'world.style.json': compact,
    'index.html': html.replace(entry, match => match.slice(0, -1) + ' data-atlas-bundle="1">'),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = process.argv[2];
  if (!directory) throw new Error('Specify a new output directory for the packaged startup files');
  const files = await packageStartup();
  await mkdir(directory);
  for (const [name, data] of Object.entries(files)) await writeFile(join(directory, name), data);
}
