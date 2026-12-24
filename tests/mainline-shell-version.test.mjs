import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const token='20261224-reference-decoder';
test('mainline reader change is bound to one complete app and shell generation',async()=>{
 const [app,index,worker]=await Promise.all([
  readFile(new URL('../styles/app.mjs',import.meta.url),'utf8'),
  readFile(new URL('../styles/index.html',import.meta.url),'utf8'),
  readFile(new URL('../styles/sw.js',import.meta.url),'utf8'),
 ]);
 assert.ok((app.match(new RegExp('\\?v='+token,'g'))||[]).length>30);
 assert.doesNotMatch(app,/20261220-single-touch-pan/);
 assert.match(app,new RegExp("from './mainline-reference\\.mjs\\?v="+token+"'"));
 assert.match(app,new RegExp("assetVersion = .* \\|\\| '"+token+"'"));
 assert.match(index,new RegExp('app\\.mjs\\?v='+token));
 assert.doesNotMatch(index,/20261220-single-touch-pan/);
 assert.match(worker,/CACHE = `\$\{PREFIX\}143`/);
 assert.match(worker,/'mainline-reference\.mjs'/);
 for(const module of ['reference-decode.mjs','reference-decode-pool.mjs','reference-decode-worker.mjs'])assert.ok(worker.includes(module),module);
});
