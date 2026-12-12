import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import Point from '@mapbox/point-geometry';
const stock=await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.10.js','utf8');
const reset='this._touches={},this._sum=new t.P(0,0)';
const gate='this._sum._add(l),this._sum.mag()<this._clickTolerance?void 0:{around:r.div(n),panDelta:l}';
const edit=(s,a,b)=>{assert.equal(s.split(a).length,2,a);return s.replace(a,b);};
const any=edit(edit(stock,reset,reset+',this._atlasTouchPanMoved=false'),gate,'this._sum._add(l),!this._atlasTouchPanMoved&&this._sum.mag()<this._clickTolerance?void 0:(this._atlasTouchPanMoved=true,{around:r.div(n),panDelta:l})');
const solo=edit(edit(edit(stock,reset,reset+',this._atlasTouchPanMoved=false,this._atlasTouchPanHadMultiple=false'),'_calculateTransform(e,i,o){o.length>0&&(this._active=!0);const a=pr(o,i)','_calculateTransform(e,i,o){o.length>1&&(this._atlasTouchPanHadMultiple=true);o.length>0&&(this._active=!0);const a=pr(o,i)'),gate,'this._sum._add(l),(!this._atlasTouchPanMoved||this._atlasTouchPanHadMultiple)&&this._sum.mag()<this._clickTolerance?void 0:(this._atlasTouchPanMoved=true,{around:r.div(n),panDelta:l})');
const bundles={stock,unqualified:any,singleStream:solo};

function classFor(bytes,needle){
 const i=bytes.indexOf(needle),start=bytes.lastIndexOf('class ',i),finish='isActive(){return this._active}}',end=bytes.indexOf(finish,i);
 assert.ok(i>0&&start>0&&end>i);
 return runInNewContext('('+bytes.slice(start,end+finish.length)+')',{t:{P:Point},pr:(a,b)=>Object.fromEntries(a.map((x,i)=>[x.identifier,b[i]]))});
}
const defs={stock:classFor(stock,gate),unqualified:classFor(any,'this._sum._add(l),!this._atlasTouchPanMoved'),singleStream:classFor(solo,'this._sum._add(l),(!this._atlasTouchPanMoved')};
function run(mode,steps,cooperative=false){
 const h=new defs[mode]({clickTolerance:3},{cooperativeGestures:{isEnabled:()=>cooperative,notifyGestureBlocked(){}}}); h.enable();
 return steps.map(([name,...xs])=>{
  const xy=xs.map(x=>Array.isArray(x)?x:[1,x]),r=h[name]({preventDefault(){}},xy.map(([,x,y=0])=>new Point(x,y)),xy.map(([identifier])=>({identifier})));
  return r?[r.panDelta.x,r.panDelta.y]:null;
 });
}
const s=[['touchstart',20],['touchmove',25],['touchmove',20],['touchend']];
const m=[['touchstart',[1,20],[2,80]],['touchmove',[1,25],[2,85]],['touchmove',[1,20],[2,80]],['touchend']];
const mixed=[['touchstart',20],['touchmove',26],['touchstart',[1,26],[2,86]],['touchmove',[1,30],[2,90]],['touchmove',[1,24],[2,76]],['touchend',[1,24]],['touchmove',20],['touchend'],...s];
const cancel=[['touchstart',20],['touchmove',27],['touchcancel'],['touchstart',40],['touchmove',41],['touchend'],...s];
const tap=[['touchstart',20],['touchmove',21],['touchmove',22],['touchmove',20],['touchend']];
const res=Object.fromEntries([['solo',s],['multi',m],['mixed',mixed],['cancel',cancel],['tap',tap],['cooperative',m,true]].map(([n,p,c])=>[n,Object.fromEntries(Object.keys(defs).map(k=>[k,run(k,p,c)]))]));
assert.deepEqual(res.solo.stock,[null,[5,0],null,null]);
assert.deepEqual(res.solo.singleStream,[null,[5,0],[-5,0],null]);
assert.deepEqual(res.multi.stock,res.multi.singleStream);
assert.notDeepEqual(res.multi.stock,res.multi.unqualified);
assert.deepEqual(res.mixed.stock.slice(0,8),res.mixed.singleStream.slice(0,8));
assert.deepEqual(res.mixed.singleStream.slice(-4),res.solo.singleStream);
assert.deepEqual(res.cancel.stock.slice(0,6),res.cancel.singleStream.slice(0,6));
assert.deepEqual(res.cancel.singleStream.slice(-4),res.solo.singleStream);
assert.deepEqual(res.tap.stock,res.tap.singleStream);
assert.deepEqual(res.cooperative.stock,res.cooperative.singleStream);
console.log(JSON.stringify(res,null,2));
