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
const geoJsonOwnerReversals = [
  [
    "loadTile(t){return e._(this,void 0,void 0,(function*(){const{uid:e}=t,i=new s(t);i.abort=new AbortController;let attached=false;try{const s=this.loadVectorTile(t);if(!s)return null;const{vectorTile:r,rawData:o}=s;i.vectorTile=r,this.tileState.markLoaded(e,i);attached=true;const n={rawData:o};this.tileState.setParsing(e,n);try{return yield this._parseWorkerTile(i,t,n)}finally{if(this.tileState.parsing[e]===n)this.tileState.clearParsing(e);}}catch(t){i.status=\"done\";if(!attached||this.tileState.getLoaded(e)===i)this.tileState.markLoaded(e,i);throw t}}))}",
    "loadTile(t){return e._(this,void 0,void 0,(function*(){const{uid:e}=t,i=new s(t);i.abort=new AbortController;try{const s=this.loadVectorTile(t);if(!s)return null;const{vectorTile:r,rawData:o}=s;i.vectorTile=r,this.tileState.markLoaded(e,i);const n={rawData:o};this.tileState.setParsing(e,n);try{return yield this._parseWorkerTile(i,t,n)}finally{this.tileState.clearParsing(e);}}catch(t){throw i.status=\"done\",this.tileState.markLoaded(e,i),t}}))}"
  ],
  [
    "const atlasGeoOwner=new AbortController;e.abortController=atlasGeoOwner;let o;try{o=yield this.actor.sendAsync({type:t,data:i},atlasGeoOwner)}catch(atlasErr){if(e.abortController!==atlasGeoOwner||e.aborted||this._removed)return{atlasObsolete:true};delete e.abortController;throw atlasErr}if(e.abortController!==atlasGeoOwner||e.aborted||this._removed)return{atlasObsolete:true};delete e.abortController;e.unloadVectorData(),e.loadVectorData(o,this.map.painter,\"RT\"===t);",
    "e.abortController=new AbortController;const o=yield this.actor.sendAsync({type:t,data:i},e.abortController);delete e.abortController,e.unloadVectorData(),e.aborted||e.loadVectorData(o,this.map.painter,\"RT\"===t);"
  ]
];
// Independent fixed pre-ACK version, pinned to the exact draft that lost lookup data.
const geoJsonRawReversals = [
  ["e.unloadVectorData();if(!o||o.atlasRawToken!==i.atlasRawToken){e.latestRawTileData=undefined;e.latestEncoding=undefined;}e.loadVectorData(o,this.map.painter,\"RT\"===t);if(o?.rawTileData||o?.atlasRawToken===i.atlasRawToken&&e.latestRawTileData)this._atlasAcceptedRaw.set(e,o.atlasRawToken);else this._atlasAcceptedRaw.delete(e);", "e.unloadVectorData(),e.loadVectorData(o,this.map.painter,\"RT\"===t);"],
  ["this._atlasAcceptedRaw||(this._atlasAcceptedRaw=new WeakMap);const accepted=this._atlasAcceptedRaw.get(e);i.atlasRawToken=e.latestRawTileData?accepted:undefined;const atlasGeoOwner=new AbortController;", "const atlasGeoOwner=new AbortController;"],
  ["_parseWorkerTile(t,i,s){return e._(this,void 0,void 0,(function*(){this._atlasPendingRaw||(this._atlasPendingRaw=new WeakMap);s&&this._atlasPendingRaw.set(t,s);const n=this._atlasPendingRaw.get(t);const token=t.atlasRawToken??(t.atlasRawToken=++atlasGeoRawSerial);let r=yield t.parse(t.vectorTile,this.layerIndex,this.availableImages,this.actor,i.subdivisionGranularity);r.atlasRawToken=token;if(i.atlasRawToken!==token){const raw=n?n.rawData.slice(0):h(t.vectorTile).rawData;r=e.e({rawTileData:raw,encoding:\"mvt\"},r);}if(this._atlasPendingRaw.get(t)===n)this._atlasPendingRaw.delete(t);return r}))}", "_parseWorkerTile(t,i,s){return e._(this,void 0,void 0,(function*(){this._atlasPendingRaw||(this._atlasPendingRaw=new WeakMap);s&&this._atlasPendingRaw.set(t,s);const n=this._atlasPendingRaw.get(t);let r=yield t.parse(t.vectorTile,this.layerIndex,this.availableImages,this.actor,i.subdivisionGranularity);if(n){const{rawData:i}=n;r=e.e({rawTileData:i.slice(0),encoding:\"mvt\"},r);this._atlasPendingRaw.delete(t);}return r}))}"],
  ["let atlasGeoRawSerial=0;class p{constructor(e,t,i,s=f){", "class p{constructor(e,t,i,s=f){"]
];
function replaceOnce(text, from, to) {
  assert.equal(text.split(from).length, 2, 'exactly one historical edit point');
  return text.replace(from, () => to);
}
function pin(bytes, expected) {
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected);
  return bytes;
}
// Ordered UTF-16 spans in the pinned .13 distribution, reversed one at a time.
const ivsReversals = [
  [514851, 51, "const s=e[r].draw(String.fromCodePoint(o)),n="],
  [514634, 36, "_drawGlyph(e,i,o){const a=i===w"],
  [513113, 356, "_getAndCacheGlyphsPromise(e,i){return t._("],
  [565322, 86, "loadVectorData(e,i,o){if(!0!=="],
  [484661, 272, "glyphAtlasImage:k.image,imageAtlas:x"],
  [483401, 665, "k=new i(w),x=new e.cN(b,I)"],
  [482239, 148, "const g=e.bY(d.glyphDependencies,(e=>Object.keys(e).map(Number)))"],
  [326674, 24, "p+=S.advance*a.scale+u,w++;}"],
  [326281, 72, "let x;if(\"fontStack\"in a){if(x=cp(a,d,y,b,e,n)"],
  [326063, 58, "for(const s of o.text){const a=o.getSection(w)"],
  [311982, 881, "determineLineBreaks(t,e,n,r,i){const s=[],o=this.determineAverageLineWidth(t,e,n,r,i),a=this.hasZeroWidthSpaces();let l=0,u=0;const c=this.text[Symbol.iterator]();let h=c.next();const p=this.text[Symbol.iterator]();p.next();let f=p.next();const d=this.text[Symbol.iterator]();d.next(),d.next();let y=d.next();for(;!h.done;){const e=this.getSection(u),m=h.value.codePointAt(0);if(Ss(m)||(l+=Ph(m,e,n,r,t,i)),!f.done){const t=ws(m),n=f.value.codePointAt(0);(Th[m]||t||\"imageName\"in e||!y.done&&Fh[n])&&s.push(Bh(u+1,l,o,s,zh(m,n,t&&a),!1));}u++,h=c.next(),f=p.next(),y=d.next();}return Ch(Bh(this.length(),l,o,s,0,!0))}determineAverageLineWidth(t,e,n,r,i){let s=0,o=0;for(const e of this.text){const a=this.getSection(o);s+=Ph(e.codePointAt(0),a,n,r,t,i),o++;}return s/Math.max(1,Math.ceil(s/e))}}"],
  [309411, 405, "n.addTextSection(r,e);return n}length()"],
  [334198, 60, "for(const s of t)if(e[s.codePointAt(0)]=!0,(n||r)&&i)"],
  [335798, 67, "for(const t of v.sections)if(t.image)f[t.image.name]"],
  [307631, 1611, "class Vh{constructor(t=\"\",e=[],n=[])"]
];
export function restoreAtlas15(current) {
  let text = pin(Buffer.from(current), '25ea90cbfef1cbfc8a1e124ba3d8625eba3bb65d83b6efe5f669218c3fa29c37').toString('utf8');
  text = replaceOnce(text,"updateErrorLoop(e,t){const i=this._updateCount;if(this._cachedRenderContext.context.gl.isContextLost())this._atlasMeasured=null;return this._readbackQueue?","updateErrorLoop(e,t){const i=this._updateCount;return this._readbackQueue?");
  text = replaceOnce(text,"i>=this._lastReadbackFrame+this._measureWaitFrames&&(!this._atlasMeasured||!Object.is(e,this._atlasMeasured[0])||!Object.is(t,this._atlasMeasured[1]))&&(this._renderErrorTexture(e,t),this._readbackQueue.atlasInput=[e,t]),this._updateCount++","i>=this._lastReadbackFrame+this._measureWaitFrames&&this._renderErrorTexture(e,t),this._updateCount++");
  text = replaceOnce(text,"this._atlasMeasured=e.isContextLost()?null:this._readbackQueue.atlasInput,this._readbackQueue=null,this._measuredError=ni._parseRGBA8float(this._resultBuffer)","this._readbackQueue=null,this._measuredError=ni._parseRGBA8float(this._resultBuffer)");
  return pin(Buffer.from(text),'ba27f88efdb4a3595a0c9c3025dd98b46db1735703e088bf2bdcf6d3e1827ee3');
}
export function restoreAtlas14(current) {
  const text = restoreAtlas15(current).toString('utf8');
  const prior = replaceOnce(text,"url.startsWith('atlastext://')||url.startsWith('atlastracks://')","url.startsWith('atlastext://')");
  return pin(Buffer.from(prior),'3b84f89a64435154945a11d90ec4b227fd86f4aeec6be5fa49749e41b32ec186');
}
export function restoreAtlas13(current) {
  let text = restoreAtlas14(current).toString('utf8');
  const at = text.indexOf('_shouldBePrevented(e){return e<(this._map.cooperativeGestures.isEnabled()?2:1)}');
  assert.ok(at > 0);
  const start = text.lastIndexOf('class ',at), end = text.indexOf('class ',at);
  const reversals = [
   ['this._active=!1,this._touches={}','this._atlasSingleAccepted=!1,this._atlasPureSingle=!0,this._active=!1,this._touches={}'],
   ['_calculateTransform(e,i,o){o.length>0&&(this._active=!0);','_calculateTransform(e,i,o){o.length>0&&(this._active=!0);o.length>1&&(this._atlasPureSingle=!1,this._atlasSingleAccepted=!1);'],
   ['this._sum._add(l),this._sum.mag()<this._clickTolerance?void 0:{around:r.div(n),panDelta:l}','this._sum._add(l),this._sum.mag()<this._clickTolerance&&!(this._atlasPureSingle&&this._atlasSingleAccepted)?void 0:(()=>{const d=this._atlasPureSingle&&!this._atlasSingleAccepted?new t.P(this._sum.x,this._sum.y):l;this._atlasPureSingle&&(this._atlasSingleAccepted=!0);return {around:r.div(n),panDelta:d}})()']
  ];
  const handler = reversals.reduce((s,[prior,now])=>replaceOnce(s,now,prior), text.slice(start,end));
  text=text.slice(0,start)+handler+text.slice(end);
  return pin(Buffer.from(text),'eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8');
}
export function restoreAtlas12(current) {
  let text = restoreAtlas13(current).toString('utf8');
  for (const [offset,length,prior] of ivsReversals)
    text = text.slice(0,offset) + prior + text.slice(offset+length);
  return pin(Buffer.from(text),'2c31b14c4accedfdc629ca6b0dd3cf0139cf8c6167cd6fec79beef27369a781c');
}
export function restoreOwnershipOnly(current) {
  const text = geoJsonRawReversals.reduce((bytes,[from,to])=>replaceOnce(bytes,from,to),restoreAtlas12(current).toString('utf8'));
  return pin(Buffer.from(text), '753b7709977e238e5ed110fa990914dda719a901c713a15dc0269241d867e14d');
}
export function restoreAtlas11(current) {
  const text = geoJsonOwnerReversals.reduce((bytes,[from,to])=>replaceOnce(bytes,from,to),restoreOwnershipOnly(current).toString('utf8'));
  return pin(Buffer.from(text),'0c50f49ef1c8edf21103b7c44faeb693579beb7c4f897d09384b9674482ed31d');
}
export function restoreAtlas10(current) {
  const text = replaceOnce(restoreAtlas11(current).toString('utf8'),
    'r=((i-55296)<<10)+(r-56320)+65536,i=null',
    'r=i-55296<<10|r-56320|65536,i=null');
  return pin(Buffer.from(text), 'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86');
}
export function restoreAtlas9(current) {
  const atlas10 = restoreAtlas10(current);
  const text = workerReversals.reduce((source, [from,to]) => replaceOnce(source, from, to), Buffer.from(atlas10).toString('utf8'));
  return pin(Buffer.from(text),'222c0c8b82d954c2d22c26d1eb43e9b763c06ea923caf4329f07aed8c42b390c');
}
export function restoreAtlas7(current) {
  const text=replaceOnce(restoreAtlas9(current).toString('utf8'),
    'Math.acos(Math.max(-1,Math.min(1,t*n+e*r)));return -e*n+t*r>0?o:-o',
    'Math.acos(t*n+e*r);return -e*n+t*r>0?o:-o');
  return pin(Buffer.from(text),'270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038');
}
