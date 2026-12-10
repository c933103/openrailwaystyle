import assert from 'node:assert/strict';
import test from 'node:test';
import {webcrypto} from 'node:crypto';
import {backportMapLibre524,MAPLIBRE_BACKPORT} from '../styles/map-controls.mjs';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import Point from '@mapbox/point-geometry';

const upstream=await readFile(new URL('../node_modules/maplibre-gl/dist/maplibre-gl.js',import.meta.url));
const output=Buffer.from(await backportMapLibre524(upstream,webcrypto.subtle)).toString('utf8');
const reset='this._touches={},this._sum=new t.P(0,0)';
const gate='this._sum._add(l),this._sum.mag()<this._clickTolerance?void 0:{around:r.div(n),panDelta:l}';
const patchedGate='this._sum._add(l),!this._atlasTouchPanMoved&&this._sum.mag()<this._clickTolerance?void 0:(this._atlasTouchPanMoved=true,{around:r.div(n),panDelta:l})';
function onlyOnce(s,before,after){
  assert.equal(s.split(before).length,2);
  return s.replace(before,after);
}
const text=onlyOnce(onlyOnce(output,reset+',this._atlasTouchPanMoved=false',reset),patchedGate,gate);
const sha=s=>createHash('sha256').update(s).digest('hex');
function actualClass(bytes,needle){
  const i=bytes.indexOf(needle), start=bytes.lastIndexOf('class ',i);
  assert.ok(i>start&&start>0);
  const finish='isActive(){return this._active}}';
  const end=bytes.indexOf(finish,i);
  assert.ok(end>i);
  const clazz=bytes.slice(start,end+finish.length);
  const touches=(list,pts)=>Object.fromEntries(list.map((x,i)=>[x.identifier,pts[i]]));
  return runInNewContext('('+clazz+')',{t:{P:Point},pr:touches});
}
test('an active vendor touch pan emits the final delta even when net displacement returns to zero',()=>{
assert.equal(sha(text),MAPLIBRE_BACKPORT.atlas7Sha256);
assert.equal(sha(output),MAPLIBRE_BACKPORT.sha256);
for(const [label,Class] of [['base',actualClass(text,gate)],['latch',actualClass(output,patchedGate)]]){
  const fixture=(cooperative=false)=>{
    let blocked=0, prevented=0;
    const h=new Class({clickTolerance:3},{cooperativeGestures:{isEnabled:()=>cooperative,
      notifyGestureBlocked(){blocked++;}}});
    h.enable();
    const e={preventDefault(){prevented++;}};
    const send=(name,xs)=>h[name](e,xs.map(x=>new Point(x,0)),xs.map((x,i)=>({identifier:i+1})));
    return {h,send,d:()=>({blocked,prevented})};
  };
  for(const dx of [7,28,125]){
    const {send}=fixture();
    assert.equal(send('touchstart',[20]),undefined);
    assert.equal(send('touchmove',[20+dx]).panDelta.x,dx);
    const back=send('touchmove',[20])?.panDelta.x??0;
    assert.equal(back,label==='base'?0:-dx);
    send('touchend',[]);
    send('touchstart',[20]);
    assert.equal(send('touchmove',[21]),undefined,'a new tap must stay below the threshold');
  }
  {
    const {h,send}=fixture();
    send('touchstart',[20]);
    assert.equal(send('touchmove',[24]).panDelta.x,4);
    h.touchcancel();
    send('touchstart',[20]);
    assert.equal(send('touchmove',[21]),undefined,'a cancelled drag cannot arm the next gesture');
    send('touchend',[]);
  }
  {
    const {send,d}=fixture(true);
    send('touchstart',[20]);
    assert.equal(send('touchmove',[50]),undefined,'cooperative mode still blocks a single finger');
    assert.equal(d().blocked,1);
    send('touchstart',[50,100]);
    send('touchmove',[60,110]);
    assert.equal(send('touchmove',[65,115]).panDelta.x,5,'cooperative two-finger pan still works');

  }
}
});
