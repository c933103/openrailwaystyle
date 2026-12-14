import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {decide} from './handoff-contract.mjs';

const view = {identity:'node-18',copy:0,revision:12,requestedEpoch:4};
const label = {identity:'node-18',copy:0,viewRevision:12,drawable:true,onScreen:true};
const check=(expected, input)=>assert.equal(decide({view,committed:label,...input}),expected);
test('a pending pass still draws a valid previously committed resource',()=>{
  check('retain-drawable',{pending:{epoch:4,status:'pending'}});
  check('needs-staged-handoff',{committed:{...label,drawable:false},pending:{epoch:4,status:'pending'}});
});
test('exact newly admitted candidate replaces old in one action',()=>{
  check('publish-atomically',{pending:{epoch:4,status:'admitted',label}});
});
test('stale epoch and wrong world copy, identity, view, or visibility cannot publish',()=>{
  check('retain-drawable',{pending:{epoch:3,status:'admitted',label}});
  check('retain-drawable',{pending:{epoch:5,status:'admitted',label}});
  for(const mismatch of [{copy:1},{identity:'way-18'},{viewRevision:11},{onScreen:false},{drawable:false}])
    check('retain-drawable',{pending:{epoch:4,status:'admitted',label:{...label,...mismatch}}});
  check('needs-staged-handoff',{committed:{...label,viewRevision:11}});
});
test('native exclusion or real source absence is not stale text',()=>{
  for(const status of ['collision','absent']){
    check('publish-no-label',{pending:{epoch:4,status}});
    check('retain-drawable',{pending:{epoch:3,status}});
  }
});

for(const file of process.argv.slice(2)){
 const data=JSON.parse(readFileSync(file));
 test(data.arm+' archived browser evidence does not qualify a retired owner',()=>{
  const captured=data.rows.find(r=>r.test==='healthy-dense').lifecycle.frames;
  const key='0/node-97002', positives=[];
  for(const [i,f] of captured.entries()){
    if(f.phase!=='overlap-paced'||!f.pixels.neighbour||
      ['curated','provider','providerAtCurated','fallback'].some(k=>f.pixels[k]))continue;
    const old=new Map(f.owners).get(key);
    const candidates=f.renderable??[];
    const exact=candidates.find(x=>x.wrap===0&&x.id===old&&x.source==='stationMajor');
    assert.ok(old!=null);
    assert.ok(candidates.some(x=>x.wrap===0&&x.source.startsWith('station')));
    assert.ok(f.admission.activePending);
    assert.equal(decide({view,committed:{...label,drawable:!!exact},pending:{epoch:4,status:'pending'}}),'needs-staged-handoff');
    // Actual screenshots and native candidate snapshots, not a hypothetical
    // algorithm result. This is only a lower bound on a staging lifetime.
    const prior=captured.slice(0,i).reverse().find(g=>g.renderable?.some(x=>x.wrap===0&&x.id===old&&x.source==='stationMajor')&&g.pixels.curated>0);
    assert.ok(prior);
    positives.push(+((f.ms-prior.ms).toFixed(1)));
  }
  assert.equal(positives.length,7);
  console.log(JSON.stringify({arm:data.arm,gaps:positives,lowerBoundMs:Math.max(...positives)}));
 });
}
