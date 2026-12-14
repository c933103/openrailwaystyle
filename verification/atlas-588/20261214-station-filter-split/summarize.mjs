import {readdirSync,readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const bundles={exact:'efcd5928ebb4264588d71b501f72a039ccaaa5d774663d33414416b9641f5257',split:'0c2080a0ef38e2ff4d80a82d343e862b01514cc509106b953f3045d81cc91098',membership:'e5e84e8794b36da2ec9e160c986273b5826aa8a8713e66a19a4b7c98ce2320c2'};
const items={}, rejected=[];
const percent=(raw,q)=>{const a=[...raw].sort((a,b)=>a-b);return Math.round(a[Math.ceil(q*a.length)-1]*100)/100;};
const q=(raw)=>[percent(raw,.5),percent(raw,.95)];
for(const name of readdirSync('.').filter(n=>/^(chromium|firefox)-(192|768)-(exact|membership|split)-([abc]|mix)\.json$/.test(n)).sort()){
  const [engine,density,arm,caseFile]=name.split('-');
  const fixture=caseFile==='mix.json'?'mixed':'homogeneous';
  const blob=readFileSync(name,'utf8');if(!blob.trim())continue;
  const res=JSON.parse(blob);
  if(res.sha!==bundles[arm]){rejected.push({name,sha:res.sha});continue;}
  assert.equal(res.engine,engine);assert.equal(res.density,Number(density));
  const [r]=res.runs;
  assert.equal(r.held.length,2);assert.deepEqual(r.delivered.toSorted(),r.held.toSorted());
  const expected=['AlphaMarker','PeerMarker'];
  assert.deepEqual([...new Set(r.visual.names)].sort(),expected);
  assert.ok(r.pending.paint.every(p=>expected.every(n=>p.names.includes(n))));
  assert.ok(r.post.paint.some(p=>p.names.includes('BetaMarker')));
  const visual={rgba:r.visual.rgba,background:r.visual.background,names:r.visual.names,positions:r.visual.positions,hash:r.visual.hash};
  const a=items[engine+'-'+density+'-'+fixture]??={engine,fixture,density:Number(density),throttle:res.throttle,version:res.version,visual,runs:[]};
  assert.deepEqual(a.visual,visual,engine+' '+density+' '+fixture+' '+name);
  const pending=r.pending.paint;
  const markers=arm==='split'?{
     batches:q(pending.map(p=>p.candidateBreakdown.batches)),
     filters:q(pending.map(p=>p.candidateBreakdown.filters)),
     filterRejected:q(pending.map(p=>p.candidateBreakdown.filterRejected)),
     expressions:q(pending.map(p=>p.candidateBreakdown.expressions)),
     emitted:q(pending.map(p=>p.candidateBreakdown.emitted)),
     pointScans:q(pending.map(p=>p.candidateBreakdown.pointScans)),
     batchMs:q(pending.map(p=>p.candidateBreakdown.batchMs)),
     filterMs:q(pending.map(p=>p.candidateBreakdown.filterMs)),
     expressionMs:q(pending.map(p=>p.candidateBreakdown.expressionMs)),
     unattributedBatchMs:q(pending.map(p=>p.candidateBreakdown.batchMs-p.candidateBreakdown.filterMs-p.candidateBreakdown.expressionMs))}:null;
  a.runs.push({name,arm,frames:pending.length,callbackMs:q(pending.map(p=>p.ms)),
    rafMs:q(r.pending.gaps),waitingHeap:r.heap.waiting?.usedSize??null,markers});
}
console.log(JSON.stringify({bundles,rejected,cases:Object.values(items)},null,2));
