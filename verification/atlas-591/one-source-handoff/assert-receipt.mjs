import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const doc = JSON.parse(await readFile(process.argv[2], 'utf8'));
assert.equal(doc.base,'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86');
assert.deepEqual(doc.results.map(r=>r.scenario), Array.from({length:5},()=>['same-text','renamed','moved-across-tile','empty']).flat());
const hasInk = f => f.provider>0||f.fallback>0;
const summary = doc.results.map(({repetition,scenario,baseline,frames:groups,final,errors})=>{
  assert.deepEqual(errors,[]);
  const frames=groups.flatMap(({row,count})=>Array(count).fill(row));
  assert.ok(baseline.fallback>0&&baseline.provider===0&&frames.length>0);
  assert.ok([baseline,...frames,final].every(f=>f.peer>0&&
    f.rows.filter(r=>r[0]==='node/20').length===1&&f.rows.filter(r=>r[0]==='node/10').length<=1));
  assert.ok(!frames.some(f=>f.provider>0&&f.fallback>0));
  assert.equal(final.fallback,0);
  if(scenario==='empty'){
    assert.equal(final.provider,0);
    assert.deepEqual(final.rows,[['node/20','Central']]);
  } else {
    assert.ok(final.provider>0);
    assert.deepEqual(final.rows,[['node/10',scenario==='renamed'?'New Junction':'Central'],['node/20','Central']]);
  }
  const first=frames.findIndex(f=>f.provider>0);
  const blank=first<0?null:frames.slice(0,first).filter(f=>!hasInk(f)).length;
  if(scenario==='same-text' || doc.candidate && scenario==='renamed')assert.equal(blank,0);
  if(scenario!=='empty'){
    assert.ok(baseline.symbols.length&&final.symbols.length,'missing typed symbol keys');
    if(doc.candidate)assert.ok([...baseline.symbols,...final.symbols].every(s=>s.key===10));
    if(!doc.candidate&&scenario==='renamed')
      assert.ok(baseline.symbols.every(a=>final.symbols.every(b=>a.key!==b.key)));
  }
  if(scenario==='renamed'&&doc.candidate)
    assert.deepEqual(final.symbols.map(s=>s.crossTileID),baseline.symbols.map(s=>s.crossTileID));
  if(scenario==='moved-across-tile')
    assert.ok(baseline.symbols.every(a=>final.symbols.every(b=>a.tile!==b.tile&&a.crossTileID!==b.crossTileID)));
  return {repetition,scenario,blankBeforeProvider:blank,firstProviderPixelCount:first<0?0:frames[first].provider,
    settledProviderPixels:final.provider,settledPeerPixels:final.peer};
});

console.log(JSON.stringify(summary,null,2));
