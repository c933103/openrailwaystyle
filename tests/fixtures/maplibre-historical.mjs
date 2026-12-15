import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Restore the exact historical distributions from the pinned npm-derived
// patched bundle. Keep this independent of the production rewrite constants:
// a missing or altered edit must not silently redefine the historical oracle.
const workerReversals = [
 ['delete this._layers[i.id];if(i.layout?.visibility!=="none"){const t=this._layers[i.id]=e.bT(i,s);t._featureFilter=e.ah(t.filter,s);}this.keyCache[i.id]&&delete this.keyCache[i.id];',
  'const t=this._layers[i.id]=e.bT(i,s);t._featureFilter=e.ah(t.filter,s),this.keyCache[i.id]&&delete this.keyCache[i.id];'],
 ['if(t.every(x=>x.layout?.visibility==="none"))continue;const i=t.map((x=>{if(this._layers[x.id])return this._layers[x.id];const y=this._layers[x.id]=e.bT(x,s);y._featureFilter=e.ah(y.filter,s);return y;})),s=i[0];if(s.isHidden())continue;',
  'const i=t.map((e=>this._layers[e.id])),s=i[0];if(s.isHidden())continue;'],
];
function replaceOnce(text, from, to) {
  assert.equal(text.split(from).length, 2, 'exactly one historical edit point');
  return text.replace(from, () => to);
}
function pin(bytes, expected) {
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected);
  return bytes;
}
export function restoreAtlas10(atlas11) {
  const text = replaceOnce(Buffer.from(atlas11).toString('utf8'),
    'r=((i-55296)<<10)+(r-56320)+65536,i=null',
    'r=i-55296<<10|r-56320|65536,i=null');
  return pin(Buffer.from(text), 'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86');
}
export function restoreAtlas9(atlas11) {
  const atlas10 = restoreAtlas10(atlas11);
  const text = workerReversals.reduce((source, [from,to]) => replaceOnce(source, from, to), Buffer.from(atlas10).toString('utf8'));
  return pin(Buffer.from(text),'222c0c8b82d954c2d22c26d1eb43e9b763c06ea923caf4329f07aed8c42b390c');
}
export function restoreAtlas7(atlas10) {
  const text=replaceOnce(restoreAtlas9(atlas10).toString('utf8'),
    'Math.acos(Math.max(-1,Math.min(1,t*n+e*r)));return -e*n+t*r>0?o:-o',
    'Math.acos(t*n+e*r);return -e*n+t*r>0?o:-o');
  return pin(Buffer.from(text),'270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038');
}
