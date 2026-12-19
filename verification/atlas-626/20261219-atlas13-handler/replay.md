# Atlas #626: replay the atlas.13 touch-pan handler

Dec 19, 2026, 05:30 UTC follow-through. Local Node v24.24.0 and @mapbox/point-geometry 0.1.0. This uses the atlas.13 asset retained in the earlier #648 base build, not the atlas.8 bytes from #627 or the atlas.10 bytes from the earlier touch-transition test. Full vendor SHA-256: `eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8`. The hash of the stock handler extracted for replay is `66527f5762e9e5e8fc64514adc0ad8d3d40f285d0b74f0487fb43a686e6d4f7e`.

| Handler trace | Stock emitted net horizontal delta | Scoped one-contact probe |
|---|---:|---:|
| One contact, 25 px out and exactly back | −25 px | 0 px |
| Same, with symmetric two-contact motion before second contact lifts | −25 px | 0 px |
| Subthreshold tap | 0 px | 0 px |
| Cancel, followed by a new subthreshold tap | −25 px from first drag only | same |
| Pure two-contact reversal | −20 px | −20 px, unchanged, not fixed |
| One contact with cooperative gesture mode | 0 px (two blocks) | same |

The probe changes only the already accepted one-contact dead-zone decision. This mechanism test substitutes coordinate and touch-index values, not a real browser or a physical device. It does **not** establish camera closure, globe or terrain behavior, tile aborts, painted rail, or offline update. Do not integrate the old atlas.8 diff or deploy this probe. Next: move the earlier real-contact negative and paired controls onto the exact current packaged renderer; separate globe and pure two-contact behavior from #626’s one-contact acceptance.

Extract the fenced script verbatim as `handler-replay.cjs` (SHA-256 `34d35f543cd54793acb3f5f4be977414094067d58b4b815ee2386d72e896863c`) and run `node handler-replay.cjs <atlas.13-js-file> <absolute-point-geometry-module-directory>`.

```javascript
const assert=require('node:assert/strict');
const fs=require('node:fs');
const sha=require('node:crypto').createHash;
const vm=require('node:vm');
const src=fs.readFileSync(process.argv[2],'utf8');
const Point=require(process.argv[3]);
const marker='_shouldBePrevented(e){return e<(this._map.cooperativeGestures.isEnabled()?2:1)}';
assert.equal(src.split(marker).length,2);
const pos=src.indexOf(marker);
const code=src.slice(src.lastIndexOf('class ',pos),src.indexOf('class ',pos));
const threshold='this._sum._add(l),this._sum.mag()<this._clickTolerance?void 0:{around:r.div(n),panDelta:l}';
assert.equal(code.split(threshold).length,2);
const reset='this._active=!1,this._touches={}';
assert.equal(code.split(reset).length,2);
const probe=code.replace(reset,'this._atlasAcceptedSingle=!1,'+reset).replace(threshold,'this._sum._add(l),this._sum.mag()<this._clickTolerance&&!(o.length===1&&n===1&&this._atlasAcceptedSingle)?void 0:(o.length===1&&n===1&&(this._atlasAcceptedSingle=!0),{around:r.div(n),panDelta:l})');
function run(handler,trace,coop=false){
 const Handler=vm.runInNewContext('('+handler+')',{t:{P:Point},pr:(ids,points)=>Object.fromEntries(ids.map((x,i)=>[x.identifier,points[i]]))});
 let prevented=0,blocked=0;
 const h=new Handler({clickTolerance:3},{cooperativeGestures:{isEnabled:()=>coop,notifyGestureBlocked:()=>blocked++}});
 const event={preventDefault:()=>prevented++};
 const dx=trace.map(([mode,pts])=>h[mode](event,pts.map(([,x,y])=>new Point(x,y)),pts.map(([id])=>({identifier:id})))?.panDelta.x??null);
 return {dx,sum:dx.reduce((s,x)=>s+(x??0),0),prevented,blocked};
}
const a=(x)=>[0,x,0],b=(x)=>[1,x,0],start=(...p)=>['touchstart',p],move=(...p)=>['touchmove',p],end=(...p)=>['touchend',p],cancel=['touchcancel',[]];
const traces={
 single:[start(a(100)),move(a(75)),move(a(100)),end()],
 mixed:[start(a(100)),move(a(75)),start(a(75),b(55)),move(a(65),b(45)),move(a(75),b(55)),end(a(75)),move(a(100)),end()],
 tiny:[start(a(100)),move(a(101)),move(a(100)),end()],
 cancel:[start(a(100)),move(a(75)),cancel,start(a(100)),move(a(101)),end()],
 two:[start(a(100),b(70)),move(a(80),b(50)),move(a(100),b(70)),end()],
 cooperative:[start(a(100)),move(a(75)),move(a(100)),end()]
};
const rows=Object.fromEntries(Object.entries(traces).map(([name,trace])=>[name,{stock:run(code,trace,name==='cooperative'),probe:run(probe,trace,name==='cooperative')}]));
for (const k of ['single','mixed']){assert.equal(rows[k].stock.sum,-25);assert.equal(rows[k].probe.sum,0);}
for (const k of ['tiny','cancel','two','cooperative']) assert.deepEqual(rows[k].probe,rows[k].stock,k);
console.log(JSON.stringify({node:process.version,vendorSha256:sha('sha256').update(src).digest('hex'),handlerSha256:sha('sha256').update(code).digest('hex'),rows},null,2));
```
