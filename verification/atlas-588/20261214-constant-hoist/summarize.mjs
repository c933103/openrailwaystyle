import assert from 'node:assert/strict';
import fs from 'node:fs';
const quality=JSON.parse(fs.readFileSync('contract.json','utf8'));
const num=(xs,p)=>{const sorted=[...xs].sort((a,b)=>a-b); return Math.round(sorted[Math.ceil(p*sorted.length)-1]*100)/100;};
const runs={};
for(const filename of fs.readdirSync('.').filter(a=>/^(chromium|firefox)-\d+-(exact|hoist)-[ab]\.json$/.test(a)).sort()){
 if(!fs.statSync(filename).size)continue;
 const j=JSON.parse(fs.readFileSync(filename,'utf8'));
 assert.equal(j.runs.length,1);
 const d=j.runs[0], metrics={};
 for(const phase of ['pre','pending','post']){
   const r=d[phase], expected=phase==='post'?'BetaMarker':'AlphaMarker';
   metrics[phase]={n:r.paint.length,withBoth:r.paint.filter(f=>f.names.includes(expected)&&f.names.includes('PeerMarker')).length,
     background:[Math.min(...r.paint.map(f=>f.background)),Math.max(...r.paint.map(f=>f.background))],
     paintMsP50:num(r.paint.map(x=>x.ms),.50),paintMsP95:num(r.paint.map(x=>x.ms),.95),gapMsP95:num(r.gaps,.95)};
 }
 assert.ok(d.visual.names.includes('AlphaMarker')&&d.visual.names.includes('PeerMarker'));
 const byte=(x)=>x===null?null:Math.round(x.usedSize/1024);
 runs[filename]={engine:j.engine,version:j.version,density:j.density,throttle:j.throttle,sha:j.sha,metrics,
   pendingRgba:d.visual.rgba,encodedPngSha256:d.visual.pixel,viewportHash:d.visual.hash,
   candidatePaint:d.visual.positions, background:d.visual.background,
   gcHeapKiB:{pre:byte(d.heap.before),pending:byte(d.heap.waiting),post:byte(d.heap.after)}};
}
for(const a of Object.values(runs)){
 for(const b of Object.values(runs).filter(b=>b.engine===a.engine&&b.density===a.density)){
   assert.equal(a.pendingRgba,b.pendingRgba);assert.equal(a.viewportHash,b.viewportHash);
   assert.deepEqual(a.candidatePaint,b.candidatePaint);assert.equal(a.background,b.background);
 }
}
console.log(JSON.stringify({quality,runs},null,2));
