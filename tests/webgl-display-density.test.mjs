import test from 'node:test';
import assert from 'node:assert/strict';
import {trackWebglDisplayDensity} from '../styles/map-controls.mjs';
function fixture(initialDetail=0){
  const listeners=new Map(),frames=new Map(),queries=[];
  let serial=0,detail=initialDetail,repaints=0;
  const calls=[];
  const win=Object.assign(new EventTarget(),{devicePixelRatio:1,visualViewport:new EventTarget(),document:new EventTarget(),
    matchMedia(text){const q=new EventTarget();let added=0;q.text=text;q.addEventListener=(...args)=>{added++;EventTarget.prototype.addEventListener.apply(q,args)};q.removeEventListener=(...args)=>{added--;EventTarget.prototype.removeEventListener.apply(q,args)};q.attached=()=>added;queries.push(q);return q;},
    requestAnimationFrame(fn){frames.set(++serial,fn);return serial;},cancelAnimationFrame(id){frames.delete(id);}});
  const fire=(name)=>{for(const fn of [...(listeners.get(name)||[])])fn()};
  const map={ratio:1/2**detail,getPixelRatio(){return this.ratio;},setPixelRatio(v){this.ratio=v;calls.push(v);fire('render');},triggerRepaint(){repaints++;},
    on(name,fn){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);},
    off(name,fn){listeners.get(name)?.delete(fn);}};
  const dispose=trackWebglDisplayDensity(map,()=>detail,win);
  const flush=()=>{for(const [k,f] of [...frames]){frames.delete(k);f();}};
  return{win,map,fire,frames,queries,flush,calls,dispose,repaints:()=>repaints,detail(v){detail=v;}};
}
test('observes changing media density at idle and coalesces duplicate notifications without rendering recursively',()=>{
  const f=fixture();
  assert.equal(f.frames.size,0);
  assert.equal(f.queries[0].text,'(resolution: 1dppx)');
  f.win.devicePixelRatio=2;
  f.queries[0].dispatchEvent(new Event('change'));
  f.win.dispatchEvent(new Event('resize'));f.win.visualViewport.dispatchEvent(new Event('resize'));f.fire('render');
  assert.equal(f.frames.size,1);assert.deepEqual(f.calls,[]);
  f.flush();assert.deepEqual(f.calls,[2]);assert.equal(f.repaints(),1);
  assert.equal(f.queries[0].attached(),0);
  assert.equal(f.queries[1].text,'(resolution: 2dppx)');
  for(let i=0;i<20;i++)f.fire('render');
  assert.equal(f.frames.size,0);
});
test('render-only detection for silent DPR changes, detail layout and fractional scales',()=>{
  for(let level=0;level<=2;level++){
    const f=fixture(level);
    for(const dpr of [1.5,2,0.8,1,3]){
      f.win.devicePixelRatio=dpr;
      f.fire('render');f.flush();
      assert.equal(f.map.ratio,dpr/2**level);
      assert.equal(f.frames.size,0);
    }
    // Detail click already updates the override, so observer must not do it again.
    f.detail(0);f.map.ratio=f.win.devicePixelRatio;
    f.fire('render');assert.equal(f.frames.size,0);
    assert.equal(f.calls.length,5);
  }
});
test('restoring a hidden or cached page detects density; final pagehide and map removal detach all work',()=>{
  for(const reason of ['remove','pagehide']){
    const f=fixture(1);
    f.win.devicePixelRatio=2;f.win.document.dispatchEvent(new Event('visibilitychange'));f.flush();
    const cache=new Event('pagehide');cache.persisted=true;f.win.dispatchEvent(cache);
    f.win.devicePixelRatio=1.25;f.win.dispatchEvent(new Event('pageshow'));f.flush();
    assert.deepEqual(f.calls,[1,0.625]);
    f.win.devicePixelRatio=3;f.fire('render');assert.equal(f.frames.size,1);
    if(reason==='remove')f.fire('remove');else f.win.dispatchEvent(new Event('pagehide'));
    assert.equal(f.frames.size,0);assert.equal(f.queries.at(-1).attached(),0);
    f.win.dispatchEvent(new Event('resize'));f.win.visualViewport.dispatchEvent(new Event('resize'));f.win.document.dispatchEvent(new Event('visibilitychange'));f.win.dispatchEvent(new Event('pageshow'));f.fire('render');f.flush();
    assert.deepEqual(f.calls,[1,0.625]);assert.equal(f.frames.size,0);
  }
});
test('queued changes use the current detail and final density, not an obsolete intermediate value',()=>{
  const f=fixture(0);
  f.win.devicePixelRatio=2;f.win.dispatchEvent(new Event('resize'));
  f.win.devicePixelRatio=1;f.win.dispatchEvent(new Event('resize'));
  f.flush();assert.deepEqual(f.calls,[]);
  f.win.devicePixelRatio=1.5;f.fire('render');
  f.detail(2);f.map.ratio=1.5/4; // detail control acted during the queued frame
  f.flush();assert.deepEqual(f.calls,[]);assert.equal(f.queries.at(-1).text,'(resolution: 1.5dppx)');
  f.win.devicePixelRatio=2;f.fire('render');f.flush();assert.deepEqual(f.calls,[.5]);
});
