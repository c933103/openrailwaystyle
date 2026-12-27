import test from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import Pbf from 'pbf';
import {VectorTile} from '@mapbox/vector-tile';
import {buildTiles, LAYER, speedLabel, speedTags, speedUnit, toFeatures} from '../scripts/branch-lines.mjs';
import {mainlineChains} from '../scripts/mainline-chains.mjs';
import {mainlineTiles, MAINLINE_LAYER, normalizeMainlineWay} from '../scripts/mainline-overview.mjs';
import {parseMaxspeed, toGeoJSON} from '../scripts/lifecycle.mjs';
import {formatSpeed} from '../styles/map-model.mjs';

const way = (id, tags) => ({type:'way', id, version:1, nodes:[id,id+1], tags:{railway:'rail', usage:'branch', ...tags},
  geometry:[{lon:id,lat:0}, {lon:id+1,lat:0}]});
const speed = p => [p.speed_label, p.maxspeed, p.speed_unit];

test('plain limits fill only directions without their own limit', () => {
  // First two reproduce the speed tags on OSM ways 637245177 v8 and 631980842 v8.
  for (const [base, forward, backward, preferred, label, limit, unit] of [
    ['70 mph', undefined, '50 mph', undefined, '70 mph / 50 mph', 112.654, 'mph'],
    ['20 mph', undefined, '60 mph', undefined, '20 mph / 60 mph', 96.561, 'mph'],
    ['70', '80', undefined, 'both', '80 / 70', 80, 'km/h'],
    ['140', '50', '60 mph', 'both', '50 / 60 mph', 96.561, 'mph'],
    ['100', '60 mph', undefined, 'forward', '60 mph / 100', 96.561, 'mph'],
    ['100', '80 mph', undefined, 'backward', '80 mph / 100', 100, 'km/h'],
    ['140', '80 mph;150', '30 knots', 'backward', '80 mph;150 / 30 knots', 55.56, 'knots'],
    ['30 mph;100', undefined, '60 mph', undefined, '30 mph;100 / 60 mph', 100, 'km/h'],
    ['90', '0', undefined, 'forward', '0 / 90', 0, 'km/h'],
    ['90', 'signals', undefined, undefined, '- / 90', 90, 'km/h'],
    ['90', 'signals', 'none', undefined, undefined, undefined, undefined],
    ['90', '40', '40', undefined, '40 / 40', 40, 'km/h'],
    ['90', undefined, undefined, 'forward', '90', 90, 'km/h'],
    [undefined, undefined, '35', 'forward', '- / 35', 35, 'km/h'],
  ]) {
    const tags = {maxspeed:base, 'maxspeed:forward':forward, 'maxspeed:backward':backward, 'railway:preferred_direction':preferred};
    const expected = [label, limit, unit];
    const main = normalizeMainlineWay(way(1,tags));
    const [branch, metro] = toFeatures({elements:[way(2,tags),way(3,{...tags,railway:'subway'})]});
    for (const f of [main,branch,metro]) assert.deepEqual(speed(f.properties),expected,JSON.stringify(tags));
    assert.deepEqual([speedLabel(tags),parseMaxspeed(speedTags(tags),'present',true),speedUnit(tags)],expected);
  }
});

test('oppositely drawn ways with the same override keep their orientation and labels through MVT', () => {
  const tags = {maxspeed:'20 mph', 'maxspeed:backward':'60 mph'};
  const one = way(1, tags), two = way(2, tags);
  two.nodes.reverse();
  two.geometry.reverse();
  const {features} = mainlineChains([one,two].map(normalizeMainlineWay));
  assert.equal(features.length,2);
  assert.deepEqual(features[1].geometry.coordinates,[[3,0],[2,0]]);
  const {tiles} = mainlineTiles(features,{allowChains:true});
  const overview = new VectorTile(new Pbf(gunzipSync(tiles.get('0/0/0')))).layers[MAINLINE_LAYER];
  assert.equal(overview.length,2);
  const branches = toFeatures({elements:[one,way(3,{...tags,railway:'subway'})]});
  const local = buildTiles(new Map(branches.map(f=>[f.id,f])));
  const seen = new Set();
  for (const [key, layer] of [['0/0/0',overview], ...[...local].map(([k,v])=>[k,new VectorTile(new Pbf(v)).layers[LAYER]])]) {
    for (let i=0;i<layer.length;i++) {
      const p = layer.feature(i).properties;
      seen.add(Number(key.split('/')[0]));
      assert.deepEqual(speed(p), ['20 mph / 60 mph',96.561,'mph']);
      assert.deepEqual(formatSpeed(p),{mapped:'96.6 km/h (60 mph)',tagged:'20 mph / 60 mph'});
      assert.equal(formatSpeed(p,'imperial').mapped,'60 mph');
    }
  }
  assert.deepEqual([...seen].sort(),[0,4,5,6,7,8,9]);
});

test('lifecycle speeds apply directional overrides within the selected state only', () => {
  for (const railway of ['proposed','construction','disused','abandoned']) {
    const tags = {railway, maxspeed:'150', 'maxspeed:backward':'200', [railway+':maxspeed']:'60',
      [railway+':maxspeed:forward']:'80', [railway+':maxspeed:conditional']:'40 @ (night)'};
    const [feature] = toGeoJSON({elements:[way(1,tags)]}).features;
    assert.equal(feature.properties.maxspeed,80);
    delete tags[railway+':maxspeed'];
    assert.equal(parseMaxspeed(tags,railway),80);
    delete tags[railway+':maxspeed:forward'];
    assert.equal(parseMaxspeed(tags,railway),200);
  }
  assert.equal(parseMaxspeed({'maxspeed:conditional':'40 @ (night)'},'present'),undefined);
});
