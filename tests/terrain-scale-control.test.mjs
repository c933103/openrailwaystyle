import test from 'node:test';
import assert from 'node:assert/strict';
import {createAtlasScaleControl} from '../styles/map-controls.mjs';

test('terrain scale reads after the GPU fence, rejects stale samples, and resumes on context restore', async t => {
  let nextFrame = 0, status = 1, sourceTile = {}, copies = 0, disposals = 0, planarReads = 0;
  const frames = new Map(), listeners = new Map(), bufferOffsets = [];
  const frame = async () => {
    const batch = [...frames.values()];
    frames.clear();
    batch.forEach(run => run());
    await Promise.resolve();
  };
  const globals = new Map(Object.entries({
    devicePixelRatio: 1,
    requestAnimationFrame: fn => {frames.set(++nextFrame, fn); return nextFrame;},
    cancelAnimationFrame: id => frames.delete(id),
    maplibregl: {
      Point: class {constructor(x, y) {Object.assign(this, {x, y});}},
      MercatorCoordinate: class {toLngLat() {return {x:150, distanceTo:() => 800};}},
    },
  }));
  const descriptors = [...globals.keys()].map(k => [k, Object.getOwnPropertyDescriptor(globalThis,k)]);
  for (const [key, value] of globals) Object.defineProperty(globalThis,key,{value, configurable:true});
  t.after(() => {
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis,key,descriptor);
      else delete globalThis[key];
    }
  });
  let bound = null, fb = null;
  const gl = {
    TIMEOUT_EXPIRED:1, CONDITION_SATISFIED:2,
    isContextLost:() => false, createBuffer:() => ({}), fenceSync:() => ({}),
    bindBuffer:(_, target) => {bound = target;}, bufferData:() => {}, flush:() => {},
    clientWaitSync:() => status,
    deleteSync:() => {disposals++;}, deleteBuffer:() => {disposals++;},
    readPixels(...args) {
      assert.ok(bound && fb);
      bufferOffsets.push(args.at(-1));
    },
    getBufferSubData(_, offset, bytes) {
      assert.ok(bound);
      assert.equal(offset,0);
      bytes[7] = 255; // Left pixel unavailable, right valid against slot 0.
      copies++;
    },
  };
  sourceTile = {tileID:{canonical:{z:1,x:0,y:0},wrap:0}};
  const terrain = {
    painter:{context:{gl,bindFramebuffer:{set:value => {fb = value;}}},
      pixelRatio:1,height:200,maybeDrawDepth(){},maybeDrawCoords(){}},
    coordsIndex:['fixture'],tileManager:{getTileByID:() => sourceTile},
    getFramebuffer:() => ({framebuffer:{}}),_coordsTextureSize:1024,getElevation:() => 0,
  };
  const map = {
    terrain,
    on(name, fn) {listeners.set(name,fn);},
    off(name) {listeners.delete(name);},
    getContainer:() => ({clientWidth:200,clientHeight:200}),
    getTerrain:() => ({source:'dem'}),
    triggerRepaint() {},
    transform:{screenPointToLocation(point) {
      planarReads++;
      return {x:point.x,distanceTo:() => 800};
    }},
    unproject() {assert.fail('terrain must not call synchronous unproject');},
    project(value) {return value;},
  };
  const control = createAtlasScaleControl({document:{createElement:() => ({style:{},remove(){}})},unit:'metric',detail:0});
  const node = control.onAdd(map);
  const render = () => listeners.get('render')();
  let sample = render();
  assert.deepEqual(bufferOffsets,[0,4]);
  assert.equal(bound,null);
  assert.equal(fb,null);
  await frame();
  assert.equal(copies,0);
  status = 2;
  await frame();
  await sample;
  assert.equal(node.textContent,'500 m');
  assert.equal(node.style.width,'62.5px');
  assert.equal(planarReads,1);
  assert.equal(disposals,2);

  listeners.get('sourcedata')({sourceId:'roads',sourceDataType:'content'});
  await render();
  assert.equal(frames.size,0);
  listeners.get('sourcedata')({sourceId:'dem',sourceDataType:'content'});
  sample = render();
  sourceTile = {...sourceTile}; // Replace the sampled tile without moving the camera.
  await frame(); await sample;
  assert.equal(node.hidden,true);
  sample = render(); await frame(); await sample;
  assert.equal(node.hidden,false);
  assert.equal(planarReads,2);

  control.setView('imperial',0);
  sample = render();
  listeners.get('webglcontextlost')();
  await sample;
  assert.equal(node.hidden,true);
  assert.equal(frames.size,0);
  assert.equal(copies,3);
  assert.equal(disposals,8);
  listeners.get('webglcontextrestored')();
  sample = render(); await frame(); await sample;
  assert.match(node.textContent,/ft$/);
  assert.equal(node.hidden,false);
  control.onRemove();
  assert.equal(listeners.size,0);
});
