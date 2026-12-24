import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const token='20261224-provider-cluster-identity';

test('provider-cluster identity change has a complete shell generation after current 138 and reserved 139',async()=>{
  const [app,index,worker,label]=await Promise.all([
    readFile(new URL('../styles/app.mjs',import.meta.url),'utf8'),
    readFile(new URL('../styles/index.html',import.meta.url),'utf8'),
    readFile(new URL('../styles/sw.js',import.meta.url),'utf8'),
    readFile(new URL('../styles/flat-labels.mjs',import.meta.url),'utf8'),
  ]);
  assert.ok((app.match(new RegExp('\\?v='+token,'g'))||[]).length>30);
  assert.doesNotMatch(app,/20261223-canvas-station-continuity/);
  assert.match(index,new RegExp('app\\.mjs\\?v='+token));
  assert.doesNotMatch(index,/20261223-canvas-station-continuity/);
  assert.match(worker,/CACHE = `\$\{PREFIX\}140`/);
  assert.match(label,/const providerStationIdentity = /);
});
