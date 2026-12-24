import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('provider cluster normalization is bound to the current complete shell generation',async()=>{
 const [app,index,worker,label]=await Promise.all([
  'app.mjs','index.html','sw.js','flat-labels.mjs',
 ].map(path=>readFile(new URL('../styles/'+path,import.meta.url),'utf8')));
 const match=index.match(/src="app\.mjs\?v=([\w.-]+)"/);
 assert.ok(match,'versioned app entry');const token=match[1];
 const versions=[...app.matchAll(/(?:from |import\()['"]\.\/[\w-]+\.mjs\?v=([\w.-]+)/g)];
 assert.ok(versions.length>30);
 assert.ok(versions.every(row=>row[1]===token),'no mixed app imports');
 assert.ok(index.includes('vendor/tile-labels.js?v='+token));
 assert.match(app,/loadModule\('tile-labels'\)/);
 assert.match(worker,/'vendor\/tile-labels\.js'/);
 assert.doesNotMatch(app,/20261223-canvas-station-continuity/);
 assert.doesNotMatch(index,/20261223-canvas-station-continuity/);
 const cache=worker.match(/CACHE = `\$\{PREFIX\}(\d+)`/);
 assert.ok(cache&&Number(cache[1])>=144,'cache generation must retain provider identity after reference decoder shell 143');
 assert.match(label,/const providerStationIdentity = /);
});
