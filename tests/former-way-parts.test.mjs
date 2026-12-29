import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {stageGaugeRecords} from '../scripts/stage-gauges.mjs';
import {controlRecords} from '../scripts/control-tags.mjs';
import {ownerRecords} from '../scripts/owner-tags.mjs';
import {readStagePart} from '../styles/stage-gauges.mjs';
import {readControlPart} from '../styles/control-tags.mjs';
import {readOwnerPart} from '../styles/owner-tags.mjs';

const manifest = {complete:true, extract:{index:'source'},
  oldestSource:'2026-12-26T23:00:00Z', newestSource:'2026-12-28T04:00:00Z'};
const cases = [
  [stageGaugeRecords,readStagePart,'gauge','1000'],
  [controlRecords,readControlPart,'railway:etcs','yes'],
  [ownerRecords,readOwnerPart,'owner','Example'],
];
for (const [build,read,key,value] of cases) {
  test('older '+key+' dictionaries remain readable and former IDs have independent deltas', async t=>{
    const root=await mkdtemp(join(tmpdir(),'former-way-'));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const store=build(), add=store.onStage || store.add;
    add(64,1,'abandoned',{railway:'abandoned',[key]:value,maxaxleload:'17'});
    add(128,3,'former',{railway:'dismantled',[key]:value,maxaxleload:'18'});
    add(192,6,'disused',{railway:'disused'});
    add(256,7,'former',{'was:railway':'tram'});
    add(320,8,'former',{'historic:railway':'rail'});
    await store.write(root,manifest);
    const raw=JSON.parse(gunzipSync(await readFile(join(root,'0.json.gz'))));
    assert.deepEqual(raw.ways,[64,1,0,128,6,1]);
    assert.deepEqual(raw.former.ways,[128,3,0,128,7,1,64,8,1]);
    assert.equal(raw.count+raw.former.count,store.totals.ways);
    assert.deepEqual(raw.dictionary.map(row=>row[0][1]),['abandoned','disused']);
    const prior=structuredClone(raw);
    delete prior.former;
    const original=read(prior,0,{strict:true}), current=read(structuredClone(raw),0,{strict:true});
    for (const id of [64,192]) assert.deepEqual(current(id),original(id));
    assert.equal(original(128).tags,undefined);
    assert.deepEqual(current(128).tags,[['stage','former'],[key,value]]);
    assert.equal(current(256).version,7);
    assert.deepEqual(current(320).tags,[['stage','former']]);
    assert.equal(current(384).tags,undefined);
    if(key==='gauge') {
      assert.deepEqual(current(128).axleTags,[['maxaxleload','18']]);
      assert.deepEqual(current(64).axleTags,[['maxaxleload','17']]);
    }
    for (const edit of [
      d=>{d.former.schema=2;}, d=>{d.former=null;}, d=>{d.former.count--;},
      d=>{d.former.ways[0]=64;}, d=>{d.former.ways[0]++;}, d=>{d.former.ways[1]=0;},
      d=>{d.former.ways[2]=5;}, d=>{d.former.dictionary[0][0][1]='disused';},
      d=>{d.former.dictionary[0][1][0]='unrelated';},
    ]) {
      const copy=structuredClone(raw);
      edit(copy);
      assert.throws(()=>read(copy,0,{strict:true}),/Invalid|Duplicate/);
    }
    const duplicate=build(), repeat=duplicate.onStage || duplicate.add;
    repeat(64,1,'disused',{railway:'disused'});
    repeat(64,1,'former',{railway:'dismantled'});
    await assert.rejects(duplicate.write(root,manifest),/record order/);
  });
}
