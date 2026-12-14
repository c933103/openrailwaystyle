import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const docs=await Promise.all(process.argv.slice(2).map(p=>readFile(p,'utf8').then(JSON.parse)));
assert.equal(docs.length,3,'supply default stationary, no-fade stationary, and zero-paint receipts');
const [base,noFade,zero]=docs.map(d=>d.rows[0]);
const pin='bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86';
assert.ok(docs.every(d=>d.base===pin&&d.rows.length===1));
assert.deepEqual([base.test,noFade.test,zero.test],['stationary','stationary-no-fade','zero-paint']);
for(const r of [base,noFade,zero]) {
  assert.ok(!r.fixtureError);
  assert.ok(r.renderFrames.length>0 && r.renderFrames.every(f=>Array.isArray(f.buckets)));
  assert.ok(r.renderFrames.every(f=>f.buckets.every(b=>b.wrap===0)));
}
for(const r of [base,noFade]) {
  assert.ok(r.failed>0&&r.recovered>0);
  assert.ok(r.renderFrames.some(f=>f.fallback>0&&f.normal===0));
  assert.ok(r.renderFrames.at(-1).normal>0&&r.renderFrames.at(-1).fallback===0);
}
const native=f=>f.buckets.filter(b=>b.layer==='station-stations-normal-names');
function witness(r,p){
  const f=r.renderFrames.find(f=>f.buckets.length>0&&p(f,native(f)));
  assert.ok(f,r.test+' missing required visual witness');
  return f;
}
const decode=witness(base,(f,bs)=>f.normal===0&&f.fallback===0&&
  bs.some(b=>b.state==='loaded'&&b.glyphQuads>0&&b.glyphQuads===b.words&&b.uploaded&&
    b.tileAtlas&&b.segments>0&&!b.bucketVisible&&b.placedHidden.includes(1)));
const fade=witness(base,(f,bs)=>f.t>decode.t&&f.normal===0&&f.fallback===0&&f.names.includes('stations')&&
  bs.some(b=>b.bucketVisible&&b.constantPaint===1&&b.packed.some(([target,opacity])=>target===1&&opacity===0)&&
    b.fadeDuration===300&&b.fade<0.1));
const first=base.renderFrames.find(f=>f.t>fade.t&&f.normal>0);
assert.ok(first&&first.fallback===0);
const both=witness(noFade,(f,bs)=>f.normal>0&&f.fallback>0&&f.names.includes('stations')&&
  f.names.includes('openmaptiles')&&bs.some(b=>b.fadeDuration===0&&b.fade===1));
const off=witness(zero,(f,bs)=>f.normal===0&&f.names.includes('stations')&&
  bs.some(b=>b.bucketVisible&&b.constantPaint===0&&b.packed.some(([target,opacity])=>target===1&&opacity===127)));
console.log(JSON.stringify({decodedButHidden:decode.t,placedButBelowShaderCutoff:fade.t,
  firstNativeInk:first.t,noFadeDualInk:[both.t,both.normal,both.fallback],
  queryAndPackedVisibleButZeroPaint:off.t},null,2));
