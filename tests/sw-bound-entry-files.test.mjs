// Exercise the exact selector used by both worker install and navigation,
// against the final producer output, not merely the pre-binding bundle.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {runInNewContext} from 'node:vm';
import {packageStartup} from '../scripts/package-startup.mjs';
import {bindShellGeneration,verifyShellGeneration} from '../scripts/bind-shell-generation.mjs';

const worker=await readFile(new URL('../styles/sw.js',import.meta.url),'utf8');
function select(source,html,scope,expr='shellFiles(html)'){
  return Array.from(runInNewContext(source+';'+expr,{
    URL,Response,Headers,AbortController,setTimeout,clearTimeout,html,
    self:{registration:{scope},addEventListener(){}},
  }));
}
const modules=list=>list.filter(x=>x.endsWith('.mjs')).sort();
const expected=['app.mjs','imagery-regions.mjs','reference-decode-worker.mjs','reference-decode.mjs'];
const scope='https://example.test/atlas/';

test('final integrity binding must not reinstall the entire native source tree',async t=>{
  const root=await mkdtemp(join(tmpdir(),'atlas-bound-files-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const packaged=await packageStartup();
  await writeFile(join(root,'index.html'),packaged['index.html']);
  await writeFile(join(root,'sw.js'),worker);
  for(const path of select(worker,'',scope,'PRECACHE').filter(x=>x!=='./')){
    await mkdir(dirname(join(root,path)),{recursive:true});
    await writeFile(join(root,path),packaged[path]??('fixture:'+path));
  }
  const binding=await bindShellGeneration(root);
  assert.deepEqual(await verifyShellGeneration(root),binding);
  const bound=await readFile(join(root,'index.html'),'utf8');
  const finalWorker=await readFile(join(root,'sw.js'),'utf8');
  assert.ok(bound.includes('integrity="sha256-'+Buffer.from(binding.files['app.mjs'],'hex').toString('base64')+'"'));
  for(const url of ['https://example.test/',scope]){
    const original=select(worker,packaged['index.html'],url);
    const final=select(finalWorker,bound,url);
    assert.deepEqual(modules(original),expected);
    assert.deepEqual(final,original,'a digest is not a change of dependency graph');
    assert.ok(final.includes('vendor/flat-browser.js'));
    assert.ok(final.includes('vendor/track-worker.js'));
    assert.ok(final.includes('world.style.json'));
    assert.ok(!final.some(name=>name.includes('maplibre-gl-')));
    const legacy=select(finalWorker,bound.replace('data-flat-entry="staged"',''),url);
    assert.deepEqual(modules(legacy),expected);
    assert.equal(legacy.filter(name=>name.includes('maplibre-gl-')).length,2);
  }
});

test('unknown, unbundled and malformed entry declarations keep the full source graph',()=>{
  const digest='sha256-'+'A'.repeat(43)+'=';
  const tag='<script type="module" src="app.mjs?v=example" data-atlas-bundle="1" integrity="'+digest+'"></script>';
  const all=modules(select(worker,'',scope));
  assert.ok(all.includes('map-model.mjs'));
  for(const other of [tag.replace('bundle="1"','bundle="2"'),tag.replace(' data-atlas-bundle="1"',''),
    tag.replace(digest,'unknown'),tag.replace('app.mjs','other.mjs'),tag.replace(' integrity=', ' async integrity=')]){
    assert.deepEqual(modules(select(worker,other,scope)),all,other);
  }
});
