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

test('a railway and a road sharing one way do not inherit each other’s speed', () => {
  for (const railway of ['rail','narrow_gauge','tram','light_rail','subway','monorail','funicular']) {
    const shared = {railway, highway:'secondary', maxspeed:'50', 'maxspeed:forward':'60', 'maxspeed:backward':'30'};
    assert.equal(parseMaxspeed(shared),undefined);
    assert.equal(speedLabel(shared),undefined);
    for (const key of ['railway:maxspeed','maxspeed:railway','maxspeed:' + railway]) {
      const scoped = {...shared,[key]:'20 mph'};
      assert.equal(speedLabel(scoped),'20 mph');
      assert.equal(parseMaxspeed(scoped,'present',true),32.187);
      assert.equal(speedLabel({...shared,[key+':backward']:'12'}),'- / 12');
      assert.equal(speedLabel({...scoped,[key+':forward']:'signals'}),'- / 20 mph');
      for(const suffix of [':conditional',':freight',':diverging',':straight'])
        assert.equal(parseMaxspeed({...shared,[key+suffix]:'45'}),undefined);
    }
    assert.equal(parseMaxspeed({...shared,'railway:maxspeed':'30','maxspeed:railway':'40'}),undefined);
    assert.equal(parseMaxspeed({...shared,'railway:maxspeed':'40','maxspeed:railway':'40'}),40);
    assert.equal(parseMaxspeed({...shared,highway:' '}),60);
  }
  assert.equal(parseMaxspeed({railway:'rail',highway:'service',maxspeed:'40','maxspeed:tram':'20'}),undefined);
  assert.equal(parseMaxspeed({railway:'rail',maxspeed:'40','maxspeed:tram':'20'}),40);
});

test('shared-way limits and their source fields remain separate in branch and chained mainline tiles', () => {
  const bridge = {highway:'tertiary',maxspeed:'30','maxspeed:railway':'40'};
  const ways = [way(1,bridge),way(2,{...bridge,maxspeed:'25'}),way(3,{highway:'service',maxspeed:'30'})];
  const {features, membership} = mainlineChains(ways.map(normalizeMainlineWay));
  assert.equal(features.length,3);
  assert.ok(membership.every(m => m.ways.length === 1));
  const chainIds = new Map(membership.map(m => [m.id, Number(m.ways[0].id.slice(4))]));
  const {tiles} = mainlineTiles(features,{allowChains:true});
  const overview = new VectorTile(new Pbf(gunzipSync(tiles.get('0/0/0')))).layers[MAINLINE_LAYER];
  const branches = toFeatures({elements:ways});
  const local = buildTiles(new Map(branches.map(f=>[f.id,f])));
  const seen = new Set(), inOverview = new Set();
  for (const layer of [overview,...[...local.values()].map(v=>new VectorTile(new Pbf(v)).layers[LAYER])]) {
    for(let i=0;i<layer.length;i++) {
      const p=layer.feature(i).properties;
      const id=layer === overview ? chainIds.get(p.id) : Number(p.osm_id);
      (layer === overview ? inOverview : seen).add(id);
      assert.equal(p.speed_unscoped,'maxspeed=' + ways[id-1].tags.maxspeed);
      assert.equal(p.speed_highway,ways[id-1].tags.highway);
      if(id===3) {
        assert.deepEqual(speed(p),[undefined,undefined,undefined]);
        assert.equal(p.speed_scoped,undefined);
      } else {
        assert.deepEqual(speed(p),['40',40,'km/h']);
        assert.equal(p.speed_scoped,'maxspeed:railway=40');
      }
    }
  }
  for(const ids of [inOverview,seen]) assert.deepEqual([...ids].sort(),[1,2,3]);
});

test('a present road on a former alignment does not become evidence of a former railway speed', () => {
  const feature = tags => toGeoJSON({elements:[way(1,tags)]}).features[0].properties;
  for (const r of ['abandoned','proposed','disused','construction','removed','razed','demolished']) {
    const road={railway:r,highway:'primary',maxspeed:'60','maxspeed:backward':'80'};
    const plain=feature(road);
    assert.equal(plain.maxspeed,undefined);
    assert.equal(plain.state,r);
    assert.equal(plain.speed_unscoped,'maxspeed=60 · maxspeed:backward=80');
    const stage={...road,[r+':maxspeed']:'30',[r+':maxspeed:forward']:'35'};
    assert.equal(feature(stage).maxspeed,35);
    assert.equal(feature({...stage,highway:r}).maxspeed,undefined);
    assert.equal(feature({...stage,[r+':highway']:'track'}).maxspeed,undefined);
    assert.equal(feature({...stage,highway:r,[r+':railway:maxspeed']:'45'}).maxspeed,45);
    assert.equal(feature({...road,'railway:maxspeed':'40'}).maxspeed,40);
  }
  const path={railway:'razed','razed:railway':'rail',highway:'path','railway:maxspeed':'50'};
  assert.equal(feature(path).maxspeed,50);
  assert.equal(feature({...path,'proposed:railway':'tram'}).maxspeed,undefined);
});

test('unstaged shared-way speeds cannot choose a railway stage from either mode spelling', () => {
  const stages = ['abandoned','proposed','disused','construction','removed','razed','demolished'];
  for (const railway of [...stages, 'rail']) {
    const state = railway === 'rail' ? 'present' : railway;
    const shared = {railway, highway:'path', 'railway:maxspeed':'120',
      ...(state !== 'present' && {[state+':railway']:'rail'})};
    assert.equal(parseMaxspeed(shared, state), 120);
    for (const other of stages) if (other !== state) {
      for (const key of [other, other+':railway']) {
        const two = {...shared, [key]:'tram'};
        assert.equal(parseMaxspeed(two, state), undefined, railway+' vs '+key);
        if (state !== 'present') {
          assert.equal(parseMaxspeed({...two, [state+':railway:maxspeed']:'45'}, state), 45);
        }
      }
    }
    assert.equal(parseMaxspeed({...shared, proposed:'cycleway'}, state), 120);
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
