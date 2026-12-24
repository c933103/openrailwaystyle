import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createPolarFrameWitness,parsePolarFrameWitness} from '../scripts/polar-frame-witness.mjs';

function fixture({missingInternals=false}={}) {
  let clock=100, next=0, callbacks=new Map(), finished=0, repaints=0, record, draws=0;
  const map=new EventEmitter();
  Object.assign(map, {
    getCenter:()=>({toArray:()=>[0,88.5]}), getZoom:()=>9.75, getPitch:()=>0,
    getTerrain:()=>null, isMoving:()=>false, loaded:()=>false,
    areTilesLoaded:()=>false, isStyleLoaded:()=>false,
    getStyle:()=>({sources:{terrain3d:{},empty:{}}}), isSourceLoaded:id=>id==='empty',
    triggerRepaint:()=>{repaints++;}, _sourcesDirty:true,
  });
  if(!missingInternals)map.style={tileManagers:{terrain3d:{_inViewTiles:{getAllTiles:()=>[{state:'loading'},{state:'loaded'}]},loaded:()=>false,used:false,usedForTerrain:false,_sourceLoaded:true,_updated:true}}};
  const observer=createPolarFrameWitness(map,{finish:()=>{finished++;},draws:()=>draws,requests:()=>({started:4,completed:4}),
    now:()=>clock,schedule:(fn,delay)=>{assert.equal(delay,30000);callbacks.set(++next,fn);return next;},
    cancel:id=>callbacks.delete(id),record:w=>{record=w;}});
  const tick=()=>{clock+=30000;for(const fn of [...callbacks.values()])fn();};
  const render=()=>{draws++;map.emit('render',{});};
  return {map,observer,tick,render,counts:()=>({finished,repaints,callbacks:callbacks.size}),witness:()=>record};
}
test('real idle still required, no timeout or frame-only pass',async()=>{
  const f=fixture();const p=f.observer('return from pole');let resolved=false;p.then(()=>{resolved=true;});
  f.render();await Promise.resolve();assert.equal(resolved,false);
  f.map.emit('idle',{});await p;assert.equal(resolved,true);
  assert.deepEqual(f.counts(),{finished:1,repaints:1,callbacks:0});assert.equal(f.witness(),undefined);
});
test('same 30s timeout records phase and bounded state; late idle cannot pass or finish',async()=>{
  const f=fixture();for(let i=0;i<40;i++)f.map.emit('sourcedata',{sourceId:'terrain3d',sourceDataType:'content'});
  const p=f.observer('return from pole to initial flat camera');
  f.render();f.render();f.map.emit('terrain',{});f.tick();
  await assert.rejects(p,/did not settle within 30 seconds:.*return from pole to initial flat camera/);
  const w=f.witness();assert.equal(w.elapsedMs,30000);assert.equal(w.delta.render,2);
  assert.equal(w.delta.terrain,1);assert.equal(w.delta.sourcedata,0);
  assert.equal(w.tail.length,32);assert.equal(w.end.terrain,null);
  assert.equal(w.end.sources[0].states.loading,1);
  assert.equal(w.end.sources[0].usedForTerrain,false);assert.equal(w.end.dirty.sources,true);
  assert.equal(w.end.requests.started,w.end.requests.completed);
  f.map.emit('idle',{});assert.deepEqual(f.counts(),{finished:0,repaints:1,callbacks:0});
});
test('missing private internals do not turn a failure into a pass',async()=>{
  const f=fixture({missingInternals:true});const p=f.observer('missing internals');
  f.tick();await assert.rejects(p,/missing internals/);
  assert.equal(f.witness().end.sources[0].managerLoaded,null);
  assert.equal(f.witness().end.sources[0].inView,null);
  assert.equal(f.witness().end.sources[0].states,null);
});
test('sequential waits independently retain real draw and idle deltas',async()=>{
  const f=fixture();const first=f.observer('one');f.map.emit('idle');await first;
  const second=f.observer('two');f.render();f.tick();await assert.rejects(second,/two/);
  assert.equal(f.witness().delta.render,1);assert.equal(f.witness().delta.idle,0);
  assert.equal(f.counts().finished,1);
});
test('serialized helper runs without imports in the actual page context',async()=>{
  const serialized=(0,eval)('('+createPolarFrameWitness.toString()+')');
  const f=fixture();const p=serialized(f.map,{finish:()=>{},draws:()=>0,requests:()=>({})})('fixture injection');
  f.map.emit('idle');await p;
});

test('extracts exact witness from Playwright error without a second browser call',()=>{
  const witness={schema:1,label:'return from pole',end:{loaded:false}};
  const msg='page.evaluate: Error: Polar terrain frame did not settle within 30 seconds: '+JSON.stringify(witness)+'\n at fixture:67';
  assert.deepEqual(parsePolarFrameWitness(msg),witness);
  assert.equal(parsePolarFrameWitness('Polar terrain frame did not settle within 30 seconds'),null);
  assert.equal(parsePolarFrameWitness('Polar terrain frame did not settle within 30 seconds: malformed'),null);
});
