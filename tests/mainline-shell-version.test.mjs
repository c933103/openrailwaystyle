import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('mainline decoder remains bound to the current complete app and shell generation',async()=>{
 const [app,index,worker,pool,ref,decodeWorker]=await Promise.all([
  'app.mjs','index.html','sw.js','reference-decode-pool.mjs','mainline-reference.mjs','reference-decode-worker.mjs',
 ].map(path=>readFile(new URL('../styles/'+path,import.meta.url),'utf8')));
 const match=index.match(/src="app\.mjs\?v=([\w.-]+)"/);
 assert.ok(match,'versioned app entry');const token=match[1];
 const imports=[...app.matchAll(/(?:from |import\()['"]\.\/[\w-]+\.mjs\?v=([\w.-]+)/g)];
 assert.ok(imports.length>30);
 assert.ok(imports.every(row=>row[1]===token),'no mixed app imports');
 assert.doesNotMatch(app,/20261220-single-touch-pan/);
 assert.ok(app.includes("from './mainline-reference.mjs?v="+token+"'"));
 assert.ok(app.includes("|| '"+token+"'"));
 for(const [text,label] of [[ref,'reader'],[pool,'pool'],[decodeWorker,'worker']]){
  const versions=[...text.matchAll(/\?v=([\w.-]+)/g)];
  assert.ok(versions.length>0,label);
  assert.ok(versions.every(row=>row[1]===token),label+' version consistency');
 }
 const cache=worker.match(/\bLEGACY_CACHE = `\$\{PREFIX\}(\d+)`/);
 assert.ok(cache&&Number(cache[1])>=143,'legacy cache generation must retain reference decoder change');
 assert.match(worker,/\bCACHE = BOUND_GENERATION \? BOUND_PREFIX\+BOUND_GENERATION : LEGACY_CACHE/);
 assert.match(worker,/'mainline-reference\.mjs'/);
 for(const module of ['reference-decode.mjs','reference-decode-pool.mjs','reference-decode-worker.mjs'])assert.ok(worker.includes(module),module);
});
