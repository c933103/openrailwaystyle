import test from 'node:test';
import assert from 'node:assert/strict';
import {createAtlasScaleControl} from '../styles/map-controls.mjs';

function fixture({unit = 'metric', detail = 0} = {}) {
  const handlers = new Map(), size = {clientWidth:1000, clientHeight:600}, samples = [];
  let factor = 31, visibleWidth = 1, repaints = 0, removed = false;
  const map = {
    on(event, cb) {handlers.set(event, cb);},
    off(event, cb) {assert.equal(handlers.get(event), cb); handlers.delete(event);},
    getContainer: () => size,
    unproject(point) {samples.push(point);return {x:point[0], distanceTo:other => (other.x - point[0]) * factor};},
    project:point => ({x:point.x * visibleWidth}),
    triggerRepaint:() => {repaints++;},
  };
  const control = createAtlasScaleControl({
    document:{createElement:() => ({style:{}, remove(){removed = true;}})}, unit, detail,
  });
  const node = control.onAdd(map);
  return {control, node, fire:event => handlers.get(event)?.(), samples, size, handlers,
    factor:value => {factor=value;}, visibleWidth:value=>{visibleWidth=value;},
    repaints:() => repaints, removed:() => removed};
}

test('camera and terrain updates do not sample until render, then sample only once', () => {
  const f = fixture();
  assert.equal(f.node.hidden, true);
  for (const event of ['move', 'terrain', 'move', 'resize', 'projectiontransition']) f.fire(event);
  assert.deepEqual(f.samples, [], 'camera stack must not do a GPU depth read for the scale');
  f.fire('render'); f.fire('render');
  assert.deepEqual(f.samples, [[450,300],[550,300]]);
  assert.equal(f.node.textContent, '3 km');
  assert.equal(f.node.hidden, false);
  assert.ok(Math.abs(parseFloat(f.node.style.width) - 100 * 3 / 3.1) < 0.001);
  f.control.onRemove();
  assert.equal(f.handlers.size, 0);
  assert.equal(f.removed(), true);
});

test('unit and detail changes repaint once, keeping the visible bar at most 100 pixels', () => {
  const f = fixture();
  f.control.setView('imperial', 2);
  f.control.setView('imperial', 2);
  assert.equal(f.repaints(), 1);
  f.fire('render');
  assert.deepEqual(f.samples, [[300,300],[700,300]]);
  assert.equal(f.node.textContent, '5 mi');
  assert.ok(parseFloat(f.node.style.width) <= 100);
  f.factor(0.03);
  f.control.setView('metric', 0);
  f.fire('render');
  assert.equal(f.node.textContent, '3 m');
});

test('a globe limb can shorten the scale, and an unusable projection hides it until recovery', () => {
  const f = fixture({unit:'imperial'});
  f.factor(2); f.visibleWidth(0.4);
  f.fire('render');
  assert.equal(f.node.textContent, '500 ft');
  assert.ok(parseFloat(f.node.style.width) <= 40);
  f.visibleWidth(0);
  f.fire('projectiontransition'); f.fire('render');
  assert.equal(f.node.hidden, true);
  f.visibleWidth(1);
  f.fire('projectiontransition'); f.fire('render');
  assert.equal(f.node.hidden, false);
});
