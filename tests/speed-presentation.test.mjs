import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createExpression} from '@maplibre/maplibre-gl-style-spec';
import {formatSpeed, speedLabel} from '../styles/map-model.mjs';
import {compileFlatTextLabel} from '../styles/flat-labels.mjs';

test('imperial track labels keep direction, missing sides and original mph on both renderers',async()=>{
  const style=JSON.parse(await readFile(new URL('../styles/world.style.json',import.meta.url)));
  const layer=style.layers.find(l=>l.id==='speed-labels');
  const imperial=speedLabel('imperial'), metric=speedLabel('metric');
  assert.deepEqual(metric,layer.layout['text-field']);
  const flat=compileFlatTextLabel({...layer,layout:{...layer.layout,'text-field':imperial}});
  const [mph,kmh]=[imperial,metric].map(field=>{
    const compiled=createExpression(field);
    assert.equal(compiled.result,'success');
    return compiled.value;
  });
  // First two use the published provider rules on OSM 3510929 v33
  // and 4081249 v28. A single numeric maximum cannot supply both sides.
  for(const [label,speed,target] of [
    ['300 (270)',300,'186 mph (168 mph)'],['35 mph / 20',56.32704,'35 mph / 12 mph'],
    ['60 / 60 mph',96.56064,'37 mph / 60 mph'],['40 / 0',40,'25 mph / 0 mph'],
    ['- / 60',60,'- / 37 mph'],['90 (-)',90,'56 mph (-)'],
    ['40.5 / 65',65,'25 mph / 40 mph'],['40 / 40',40,'25 mph / 25 mph'],
    ['70 mph (50 mph)',112.654,'70 mph (50 mph)'],['- (80)',undefined,'- (80)'],
    ['100 (90)',undefined,'100 (90)'],['100;120',120,'100;120'],
    ['unknown / 80',80,'unknown / 50 mph'],['80 km/h',80,'50 mph'],
    ['65mph',104.607,'65mph'],['none',undefined,'none'],['10 / ',10,'6 mph / '],
  ]) {
    const f={type:2,id:1,properties:{state:'present',feature:'rail',usage:'main',speed_label:label,maxspeed:speed}};
    const g={zoom:15};
    assert.equal(kmh.evaluate(g,f),label);
    assert.equal(mph.evaluate(g,f),target,label);
    assert.equal(flat.resolve(g,f,{z:15,x:100,y:100})?.label,target.trim(),label);
  }
});

test('mixed-unit source labels identify each limit independently of the chosen colour value',()=>{
  const mixed={speed_label:'35 mph / 20',maxspeed:20};
  assert.deepEqual(formatSpeed(mixed),{mapped:'20 km/h',tagged:'35 mph / 20 km/h'});
  assert.deepEqual(formatSpeed(mixed,'imperial'),{mapped:'12.4 mph (20 km/h)',tagged:'35 mph / 20 km/h'});
  assert.deepEqual(formatSpeed({speed_label:'60 (60 mph)',maxspeed:96.561}),{mapped:'96.6 km/h (60 mph)',tagged:'60 km/h (60 mph)'});
  assert.equal(formatSpeed({...mixed,maxspeed:58}).mapped,'58 km/h');
  assert.equal(formatSpeed({...mixed,maxspeed:58,speed_unit:'mph'}).mapped,'58 km/h (36 mph)');
  assert.equal(formatSpeed({speed_label:'30 knots;100 / -'}).tagged,'30 knots;100 km/h / -');
  assert.equal(formatSpeed({speed_label:'unknown'}).tagged,'unknown');
});
