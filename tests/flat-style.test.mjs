import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {compileFlatGeometryStyle} from '../styles/flat-style.mjs';
import {railwayThemeProperties} from '../scripts/branch-lines.mjs';

test('dual track retains a grey half for an unmeasured gauge, in either order', () => {
  const {layers} = JSON.parse(readFileSync(new URL('../styles/world.style.json', import.meta.url)));
  for (const [first, second, zoom, feature] of [
    ['gauge-branch-overview', 'gauge-branch-dual', 6, 'rail'],
    ['gauge-metro-overview', 'gauge-metro-dual', 9, 'subway'],
    ['gauge-tracks', 'gauge-dual', 14, 'rail'],
  ]) {
    const styles = [first, second].map(id => compileFlatGeometryStyle(layers.find(l => l.id === id)));
    const draw = fields => styles.map(s => s.resolve({zoom}, {type:2, properties:{feature, state:'present', ...fields}}));
    const paint = gauge => draw(railwayThemeProperties({gauge}));
    const [standard, absent] = paint('1435');
    const [unknown] = paint('narrow');
    assert.equal(absent, null);
    assert.equal(standard.offset, 0);
    assert.equal(unknown.color, 'rgba(137,145,151,1)');
    assert.notEqual(standard.color, unknown.color);
    for (const [value, left, right] of [
      ['1435;broad', standard, unknown], ['narrow;1435', unknown, standard],
      ['narrow;broad', unknown, unknown], ['1435;1067', standard, paint('1067')[0]],
    ]) {
      const [a, b] = paint(value);
      assert.ok(b, `${second} must draw ${value}`);
      assert.deepEqual([a.color, b.color], [left.color, right.color]);
      assert.equal(a.width, standard.width / 2);
      assert.equal(b.width, a.width);
      assert.equal(a.offset, -b.offset);
      assert.ok(b.offset > 0);
    }
    assert.ok(draw({gaugeint0:1435, gaugeint1:1067})[1], 'numeric-only provider data');
    assert.equal(draw({gaugeint0:1435, gauge1:'', gaugeint1:0})[1], null);
  }
});

test('flat style reuses MapLibre filtering, paint defaults, and feature and camera expressions', () => {
  const style=compileFlatGeometryStyle({
    id:'speed', source:'rails', 'source-layer':'speed', type:'line', minzoom:4, maxzoom:10,
    filter:['==',['get','railway'],'rail'],
    paint:{'line-color':['match',['get','maxspeed'],160,'#c80000','#000000'],
      'line-width':['interpolate',['linear'],['zoom'],4,2,10,8],
      'line-opacity':0.5,'line-dasharray':[2,1]},
    layout:{'line-cap':'round'},
  });
  const feature={id:4,type:2,properties:{railway:'rail',maxspeed:160}};
  assert.deepEqual([style.source,style.sourceLayer],['rails','speed']);
  assert.equal(style.visibleAt(3.99),false);
  assert.equal(style.visibleAt(4),true);
  assert.equal(style.visibleAt(10),false);
  assert.equal(style.resolve({zoom:6},{...feature,properties:{railway:'tram'}}),null);
  const p=style.resolve({zoom:6},feature);
  assert.equal(p.width,4);
  assert.equal(p.color.replaceAll(' ',''),'rgba(200,0,0,1)');
  assert.equal(p.opacity,0.5);
  assert.deepEqual(p.dashPixels,[8,4]);
  assert.equal(p.lineCap,'round');
  assert.equal(p.lineJoin,'miter');
});

test('every current Atlas line, fill and circle layer compiles its filter and paint', () => {
  const style=JSON.parse(readFileSync(new URL('../styles/world.style.json',import.meta.url)));
  const lines=style.layers.filter(layer=>['line','fill','circle'].includes(layer.type));
  assert.ok(lines.length>200);
  for(const layer of lines) assert.doesNotThrow(()=>compileFlatGeometryStyle(layer),layer.id);
});
