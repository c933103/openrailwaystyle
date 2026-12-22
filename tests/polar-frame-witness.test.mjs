import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createPolarFrameWitness} from '../scripts/polar-frame-witness.mjs';
class Map extends EventEmitter{triggerRepaint(){this.repainted=true;}}
function fixture(){
  const map=new Map(),reports=[];let now=100,timer,ms,closed=0,finished=0;
  const frame=createPolarFrameWitness(map,{snapshot:()=>({loaded:now>100}),store:r=>reports.push(r),
    finish:()=>finished++,now:()=>now,setTimer:(fn,delay)=>{timer=fn;ms=delay;return 1;},clearTimer:()=>closed++});
  return{map,reports,frame,advance(t){now+=t},fire(){timer()},get ms(){return ms},get closed(){return closed},get finished(){return finished}};
}
test('only idle completes the original gate, with a fresh GPU finish',async()=>{
  const f=fixture(),p=f.frame('styled camera');
  f.map.emit('render');f.map.emit('sourcedata');f.advance(15);
  assert.equal(f.reports.length,0);
  f.map.emit('idle');await p;
  assert.equal(f.ms,30000);assert.equal(f.finished,1);assert.equal(f.closed,1);
  assert.deepEqual(f.reports[0].events,{render:1,sourcedata:1,styledata:0,idle:1,error:0});
  assert.deepEqual(f.reports[0].before,{loaded:false});
  assert.deepEqual(f.reports[0].after,{loaded:true});
  assert.equal(f.map.listenerCount('render'),0);
});
test('timeout is still a rejection; partial render and source events cannot pass',async()=>{
  const f=fixture(),p=f.frame('pole to horizontal');
  f.map.emit('render');f.map.emit('styledata');f.advance(30000);
  const failed=assert.rejects(p,/30 seconds: pole to horizontal/);f.fire();await failed;
  assert.equal(f.finished,0);assert.equal(f.reports[0].outcome,'timeout');
  assert.equal(f.reports[0].elapsedMs,30000);assert.equal(f.reports[0].events.idle,0);
  for(const name of ['render','idle','styledata','sourcedata','error'])assert.equal(f.map.listenerCount(name),0);
  f.map.emit('idle');assert.equal(f.finished,0);
});
test('serialized function is standalone in the fixture browser scope',async()=>{
  const copy=Function('return ('+createPolarFrameWitness.toString()+')')();
  const map=new Map(),receipt=[];
  const frame=copy(map,{snapshot:()=>({tilesLoaded:false}),store:r=>receipt.push(r),finish:()=>{}});
  const p=frame('fixture injection');
  map.emit('idle');await p;
  assert.equal(receipt[0].outcome,'idle');
});
