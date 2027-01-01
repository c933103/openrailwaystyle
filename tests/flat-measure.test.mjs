import test from 'node:test';
import assert from 'node:assert/strict';
import {flatMeasureAdapter} from '../styles/flat-measure.mjs';
import {flatCamera} from '../styles/flat-camera.mjs';
import {Measure} from '../styles/draw.mjs';

const canvas={style:{}}, event={button:0};
const camera=flatCamera({center:[179.8,0],zoom:7,width:500,height:300});
const context=output=>new Proxy({}, {get(_,name){return (...args)=>output.push([name,...args]);}});

test('shared Measure paints a dateline crossing and the selected handles stay local and draggable',()=>{
  let redraws=0;
  const adapter=flatMeasureAdapter(canvas,()=>redraws++);
  adapter.setCamera(camera);
  const tool=new Measure(adapter.map);
  tool.setMode('distance');
  tool.click({lng:179.7,lat:0});
  tool.click({lng:-179.9,lat:0});
  tool.end();
  const out=[];
  adapter.draw(context(out),camera);
  const start=out.find(([name])=>name==='moveTo');
  const end=out.find(([name])=>name==='lineTo');
  assert.ok(Math.abs(end[1]-start[1])<100);
  assert.ok(out.some(([name,text])=>name==='fillText'&&text.includes('44.5 km')));
  const point=camera.project([179.7,0]);
  assert.equal(adapter.emit('mousedown',point,event),true);
  adapter.emit('mousemove',[point[0]+14,point[1]],event);
  adapter.emit('mouseup',[point[0]+14,point[1]],event);
  assert.notEqual(tool.points[0][0],179.7);
  assert.ok(redraws>=5);
  assert.equal(tool.dragging(),true);
  tool.setMode('radius');
  assert.equal(tool.dragging(),false,'changing modes retires the old handle click suppression');
  assert.equal(adapter.emit('mousedown',point,event),false);
});

test('profile marker is painted and clears without a WebGL renderer',()=>{
  const adapter=flatMeasureAdapter(canvas,()=>{});
  const out=[];
  adapter.marker([179.8,0]);adapter.draw(context(out),camera);
  const arc=out.find(([name])=>name==='arc');
  assert.ok(Math.abs(arc[1]-250)<1e-9);
  assert.deepEqual(arc.slice(2,4),[150,6]);
  out.length=0;
  adapter.marker(null);adapter.draw(context(out),camera);
  assert.ok(!out.some(([name])=>name==='arc'));
});

test('ordinary inspector opens and closes cannot repaint an absent profile marker',()=>{
  let frames=0;
  const adapter=flatMeasureAdapter(canvas,()=>frames++);
  adapter.setCamera(camera);
  for(let i=0;i<4;i++)adapter.marker(null);
  assert.equal(frames,0);
  adapter.marker([179.8,0]);
  adapter.marker(null);
  adapter.marker(null);
  assert.equal(frames,2,'show and first clear still repaint');
  const out=[];
  adapter.draw(context(out),camera);
  assert.ok(!out.some(([name])=>name==='arc'));
});

test('a profile sample is an independent position snapshot, not a pointer event',()=>{
  let frames=0;
  const adapter=flatMeasureAdapter(canvas,()=>frames++), point=[179.8,0];
  adapter.marker(point);
  point[0]=-179.9;
  const out=[];
  adapter.draw(context(out),camera);
  assert.ok(Math.abs(out.find(([name])=>name==='arc')[1]-250)<1e-9);
  adapter.marker(point);
  adapter.marker([...point]);
  adapter.marker(point);
  assert.equal(frames,2);
  point[1]=0.2;
  adapter.marker(point);
  assert.equal(frames,3);
  out.length=0;
  adapter.draw(context(out),camera);
  assert.deepEqual(out.find(([name])=>name==='arc').slice(1,3),camera.project(point));
  adapter.marker(null);
  adapter.marker(point);
  assert.equal(frames,5);
});

test('clearing one overlay does not swallow new measurement data or affect a second map',()=>{
  let a=0,b=0;
  const one=flatMeasureAdapter(canvas,()=>a++), two=flatMeasureAdapter(canvas,()=>b++);
  one.marker([0,0]);
  two.marker([0,0]);
  two.marker([0,0]);
  one.marker(null);
  one.map.getSource('atlas-measure').setData({features:[]});
  one.marker(null);
  assert.deepEqual([a,b],[3,1]);
  const out=[];
  two.draw(context(out),camera);
  assert.ok(out.some(([name])=>name==='arc'));
});
