import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
import vm from 'node:vm';
import {test} from 'node:test';
import {backportMapLibre524} from '../styles/map-controls.mjs';
import {restoreAtlas13} from './fixtures/maplibre-historical.mjs';

// Evaluate the actual stock and candidate handler bodies with deterministic
// Pointer deltas (not a second hand-written copy of the policy).
const P=class P {constructor(x,y){this.x=x;this.y=y} sub(p){return new P(this.x-p.x,this.y-p.y)} _add(p){this.x+=p.x;this.y+=p.y;return this} mag(){return Math.hypot(this.x,this.y)} div(d){return new P(this.x/d,this.y/d)}};
const pr=(touches,points)=>Object.fromEntries(touches.map(({identifier},i)=>[identifier,points[i]]));
const script=s=>vm.runInNewContext('('+s+')',{t:{P},pr});
function extract(bytes) {
  const raw = Buffer.from(bytes).toString('utf8');
  const marker='_shouldBePrevented(e){return e<(this._map.cooperativeGestures.isEnabled()?2:1)}';
  assert.equal(raw.split(marker).length,2);
  const i=raw.indexOf(marker),a=raw.lastIndexOf('class ',i),b=raw.indexOf('class ',i);
  return script(raw.slice(a,b));
}
const input=await readFile(new URL('../node_modules/maplibre-gl/dist/maplibre-gl.js',import.meta.url));
const fixedBytes=await backportMapLibre524(input,webcrypto.subtle);
const stockBytes=restoreAtlas13(fixedBytes);
const Handler={stock:extract(stockBytes),fixed:extract(fixedBytes)};
const c=(...xs)=>xs.map((x,i)=>[i+1,x,x]);
const e=(type,points)=>[type,points];
const startAt=e('touchstart',c(0));
const step=x=>e('touchmove',c(x));
const endAll=e('touchend',[]);
const paths={
 reversal:[startAt,step(1),step(2),step(25),step(0)],
 small:[startAt,step(1),step(2),endAll],
 secondFingerNoMotion:[startAt,step(1),step(2),e('touchstart',c(2,60)),e('touchend',c(2)),step(25)],
 secondFingerAfterActivation:[startAt,step(16),e('touchstart',c(16,60)),e('touchend',c(16)),step(0)],
 resetAfterMulti:[startAt,e('touchstart',c(0,60)),endAll,startAt,step(1),step(25)],
 continuousTwoFinger:[e('touchstart',c(0,60)),e('touchmove',c(1,61)),e('touchmove',c(20,80)),e('touchmove',c(0,60)),endAll],
 cancelReset:[startAt,step(20),e('touchcancel',[]),startAt,step(1),step(25)]
};
function replay(Handler,path,cooperative=false){
 const out=[];const handler=new Handler({clickTolerance:4},{cooperativeGestures:{isEnabled:()=>cooperative,notifyGestureBlocked(){}}});
 for(const [type,points] of path){
  const event={preventDefault(){}};
  const v=handler[type](event,points.map(([,x,y])=>new P(x,y)),points.map(([identifier])=>({identifier})));
  out.push(v?[v.panDelta.x,v.panDelta.y]:null);
 }
 return out;
}
test('single-touch adjusts the pan only after crossing tolerance, including exact reversal',()=>{
  const stock=replay(Handler.stock,paths.reversal), fixed=replay(Handler.fixed,paths.reversal);
  assert.deepEqual(stock,[null,null,null,[23,23],null]);
  assert.deepEqual(fixed,[null,null,null,[25,25],[-25,-25]]);
  assert.deepEqual(replay(Handler.fixed,paths.small),[null,null,null,null]);
});
test('a second touch even without motion leaves mixed and cooperative behavior unchanged',()=>{
  for(const name of ['secondFingerNoMotion','secondFingerAfterActivation','continuousTwoFinger'])
    assert.deepEqual(replay(Handler.fixed,paths[name]),replay(Handler.stock,paths[name]),name);
  for(const [name,path] of Object.entries(paths))
    assert.deepEqual(replay(Handler.fixed,path,true),replay(Handler.stock,path,true),name);
});
test('a new isolated drag carries only its own prefix after lift or cancel',()=>{
  for(const name of ['resetAfterMulti','cancelReset'])
    assert.deepEqual(replay(Handler.fixed,paths[name]).at(-1),[25,25],name);
});
test('exact atlas.13 can be upgraded and tampered atlas.13 cannot',async ()=>{
  assert.deepEqual(await backportMapLibre524(stockBytes,webcrypto.subtle),fixedBytes);
  const bad=Buffer.from(stockBytes);bad[0]^=1;
  await assert.rejects(backportMapLibre524(bad,webcrypto.subtle),/Unexpected MapLibre input/);
});
