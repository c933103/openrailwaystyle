import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {existsSync} from 'node:fs';
import {mkdir,copyFile,readFile,readdir,writeFile,rm} from 'node:fs/promises';
import {createHash,webcrypto} from 'node:crypto';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {BROWSER_LIBRARIES} from './browser-libraries.mjs';
import {backportMapLibre524} from '../styles/map-controls.mjs';
import {verifyMapLibreBackportSource} from './maplibre-backport.mjs';
// Embedded in the cached code bundle: never fetch the current remote HEAD.
const commit=process.env.GITHUB_SHA || '';
if(commit && !/^[a-f0-9]{40}$/i.test(commit))throw new Error('Invalid build commit');
const app=await readFile('styles/app.mjs','utf8');
const version=/const assetVersion[^\n]+\|\| '([^']+)'/.exec(app)?.[1];
if(!version)throw new Error('Missing application asset version');
// An installed shell stores only the page's exact asset generation on first
// visit. A transitive module carrying an old literal URL can work online but
// fail after disconnect, before the renderer even starts.
const html=await readFile('styles/index.html','utf8');
assert.equal(html.match(/src="app\.mjs\?v=([\w.-]+)"/)?.[1],version,'HTML and the application must use one asset version');
for (const name of (await readdir('styles')).filter(file=>/\.(?:mjs|html)$/.test(file))) {
  const code=await readFile(`styles/${name}`,'utf8');
  for (const [,literal] of code.matchAll(/\?v=([0-9][\w.-]*)/g))
    assert.equal(literal,version,`${name}: cached imports must use the page's complete shell`);
}
const repository=process.env.GITHUB_REPOSITORY || '';
if(repository && !/^[\w.-]+\/[\w.-]+$/.test(repository))throw new Error('Invalid build repository');
const server=new URL(process.env.GITHUB_SERVER_URL || 'https://github.com');
if(!['https:','http:'].includes(server.protocol) || server.username || server.password)throw new Error('Invalid build server');
const sourceUrl=commit && repository ? `${server.href.replace(/\/$/,'')}/${repository}/commit/${commit.toLowerCase()}` : '';
const buildInfo={version,commit:commit.toLowerCase(),sourceUrl};
// Publish the data builder's canonical tier contract into the browser shell.
await copyFile('scripts/energy-network-schema.mjs','styles/energy-network-schema.mjs');
await mkdir('styles/vendor',{recursive:true});
// Separate module for the decoder worker, never part of the UI thread bundle.
assert.equal(JSON.parse(await readFile('node_modules/fflate/package.json','utf8')).version,'0.8.3');
await build({entryPoints:['scripts/reference-gzip.mjs'],outfile:'styles/vendor/reference-gzip.js',
  bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof'});
await copyFile('node_modules/fflate/LICENSE','styles/vendor/fflate-0.8.3-LICENSE.txt');
for (const library of BROWSER_LIBRARIES) {
  const root = `node_modules/${library.package}`;
  const installed = JSON.parse(await readFile(`${root}/package.json`, 'utf8'));
  assert.equal(installed.version, library.version, `${library.package}: browser URL must pin its installed version`);
  const source = `${root}/${library.source}`;
  let bytes = await readFile(source);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), library.sourceSha256 || library.sha256,
    `${library.package}: immutable browser URL must contain the pinned distribution`);
  if (library.sourceSha256) {
    await verifyMapLibreBackportSource(root);
    bytes = await backportMapLibre524(bytes, webcrypto.subtle);
  }
  assert.equal(createHash('sha256').update(bytes).digest('hex'), library.sha256);
  await writeFile(`styles/${library.target}`, bytes);
}
// Package only the pinned DOM control rules (including the original embedded
// SVG artwork and forced-color rules) for the Canvas shell. The full MapLibre
// stylesheet and executable remain optional and are never requested in Canvas.
const controlDocument=new JSDOM('<!doctype html><html><head></head></html>');
try {
  const element=controlDocument.window.document.createElement('style');
  element.textContent=await readFile('styles/vendor/maplibre-gl-5.24.0.css','utf8');
  controlDocument.window.document.head.append(element);
  function controlRules(rules) {
    return Array.from(rules).flatMap(rule=>{
      if(rule.selectorText?.includes('.maplibregl-ctrl') || rule.name==='maplibregl-spin')
        return [rule.cssText];
      if(rule.cssRules){
        const nested=controlRules(rule.cssRules);
        if(nested.length)return [rule.cssText.slice(0,rule.cssText.indexOf('{'))+'{'+nested.join('\n')+'}'];
      }
      return [];
    });
  }
  const rules=controlRules(element.sheet.cssRules).join('\n');
  for(const selector of ['.maplibregl-ctrl-group','.maplibregl-ctrl-compass','.maplibregl-ctrl-zoom-in','.maplibregl-ctrl-geolocate','.maplibregl-ctrl-attrib-button','.maplibregl-ctrl-scale'])
    assert.ok(rules.includes(selector),'Missing pinned control CSS: '+selector);
  await writeFile('styles/vendor/flat-controls.css','/* MapLibre GL JS 5.24.0, BSD-3-Clause; see maplibre-gl-5.24.0-LICENSE.txt. */\n'+rules+'\n');
} finally {controlDocument.window.close();}
await copyFile('node_modules/maplibre-gl/LICENSE.txt','styles/vendor/maplibre-gl-5.24.0-LICENSE.txt');
await copyFile('scripts/licenses/pmtiles-4.2.1-LICENSE.txt','styles/vendor/pmtiles-4.2.1-LICENSE.txt');
await copyFile('scripts/licenses/fflate-0.8.2-LICENSE.txt','styles/vendor/fflate-0.8.2-LICENSE.txt');
await build({entryPoints:['styles/track-worker.mjs'],outfile:'styles/vendor/track-worker.js',bundle:true,format:'iife',platform:'browser',target:'es2022',minify:true,legalComments:'eof'});
const labelBundle=await build({entryPoints:['styles/tile-labels.mjs'],outfile:'styles/vendor/tile-labels.js',define:{__ATLAS_BUILD_INFO__:JSON.stringify(buildInfo)},bundle:true,metafile:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof'});
assert.ok(Object.keys(labelBundle.metafile.inputs).every(path=>!path.startsWith('scripts/atlas-637-ivs/')),
  'Preview font experiments must stay out of the public label bundle');
assert.ok(!labelBundle.metafile.outputs['styles/vendor/tile-labels.js'].inputs['styles/map-controls.mjs']?.bytesInOutput,
  'The label bundle must not duplicate the app’s controls and renderer recovery code');
await build({entryPoints:['styles/depth-worker.mjs'],outfile:'styles/vendor/depth-worker.js',bundle:true,format:'iife',platform:'browser',target:'es2022',minify:true,legalComments:'eof'});
await build({entryPoints:['styles/terrain-3d-worker.mjs'],outfile:'styles/vendor/terrain-3d-worker.js',bundle:true,format:'iife',platform:'browser',target:'es2022',minify:true,legalComments:'eof'});
await build({entryPoints:['styles/dem-worker.mjs'],outfile:'styles/vendor/dem-worker.js',bundle:true,format:'iife',platform:'browser',target:'es2022',minify:true,legalComments:'eof'});
await build({entryPoints:['styles/polar-layer.mjs'],outfile:'styles/vendor/polar-layer.js',bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof'});
await build({entryPoints:['styles/flat-browser.mjs'],outfile:'styles/vendor/flat-browser.js',bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof'});
// Keep optional Google/Auth dependencies outside the railway-data npm lock.
// The checked-in secondary lock is installed only for the optional browser bundle/server.
const adminModules=resolve('admin-backend/node_modules');
const adminLock=await readFile('admin-backend/package-lock.json');
const adminStamp=resolve('admin-backend/node_modules/.atlas-lock-sha256');
const expectedAdminHash=createHash('sha256').update(adminLock).digest('hex');
if (!existsSync(resolve(adminModules,'@googlemaps/js-api-loader/package.json')) ||
    !existsSync(resolve(adminModules,'express/package.json')) ||
    !existsSync(adminStamp) || (await readFile(adminStamp,'utf8'))!==expectedAdminHash) {
  execFileSync(process.platform==='win32'?'npm.cmd':'npm',
    ['ci','--prefix','admin-backend','--omit=dev','--ignore-scripts','--no-audit','--no-fund'],{stdio:'inherit'});
  await writeFile(adminStamp,expectedAdminHash);
}
await build({entryPoints:['scripts/google-maps-loader-entry.mjs'],nodePaths:[adminModules],outfile:'styles/vendor/google-maps-loader.js',bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof'});
await copyFile('node_modules/@maplibre/maplibre-gl-style-spec/LICENSE.txt','styles/vendor/maplibre-gl-style-spec-LICENSE.txt');
await copyFile('node_modules/geojson-vt/LICENSE','styles/vendor/geojson-vt-LICENSE.txt');
await copyFile('node_modules/earcut/LICENSE','styles/vendor/earcut-LICENSE.txt');
await copyFile('node_modules/maplibre-contour/dist/index.min.js','styles/vendor/maplibre-contour.js');
await copyFile('node_modules/maplibre-contour/LICENSE','styles/vendor/maplibre-contour-LICENSE.txt');
for (const [source,target] of [['@mapbox/point-geometry/LICENSE','point-geometry-LICENSE.txt'],['ieee754/LICENSE','ieee754-LICENSE.txt'],['vt-pbf/LICENSE','vt-pbf-LICENSE.txt'],['pbf/LICENSE','pbf-LICENSE.txt'],['@mapbox/vector-tile/LICENSE.txt','vector-tile-LICENSE.txt']]) await copyFile(`node_modules/${source}`,`styles/vendor/${target}`);

// A reused development/deployment directory may contain the old generated
// distribution. Only publish the fixed immutable asset after a successful build.
await rm('styles/vendor/maplibre-gl-5.24.0.js', {force:true});

await rm('styles/vendor/maplibre-gl-5.24.0-atlas.1.js', {force:true});

await rm('styles/vendor/maplibre-gl-5.24.0-atlas.2.js', {force:true});

await rm('styles/vendor/maplibre-gl-5.24.0-atlas.3.js', {force:true});

await rm('styles/vendor/maplibre-gl-5.24.0-atlas.4.js', {force:true});

await rm('styles/vendor/maplibre-gl-5.24.0-atlas.5.js', {force:true});

await rm('styles/vendor/maplibre-gl-5.24.0-atlas.6.js', {force:true});
await rm('styles/vendor/maplibre-gl-5.24.0-atlas.7.js', {force:true});
await rm('styles/vendor/maplibre-gl-5.24.0-atlas.9.js', {force:true});
await rm('styles/vendor/maplibre-gl-5.24.0-atlas.10.js', {force:true});
await rm('styles/vendor/maplibre-gl-5.24.0-atlas.11.js', {force:true});
await rm('styles/vendor/maplibre-gl-5.24.0-atlas.12.js', {force:true});
await rm('styles/vendor/maplibre-gl-5.24.0-atlas.13.js', {force:true});
await rm('styles/vendor/maplibre-gl-5.24.0-atlas.14.js', {force:true});
await rm('styles/vendor/maplibre-gl-5.24.0-atlas.15.js', {force:true});
