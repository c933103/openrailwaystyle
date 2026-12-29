import test from 'node:test';
import assert from 'node:assert/strict';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {shapeEnergyRelations} from '../scripts/energy-site-relations.mjs';
import {energyNetworkGeoJSON,railRelationship} from '../scripts/energy-network-data.mjs';
import {networkTiles} from '../scripts/build-extract-energy-network.mjs';

const node = {type:'node',ref:4,lon:1.05,lat:1.05};
const outer = {type:'way',ref:2,role:'outer',geometry:[[1,1],[1.1,1],[1.1,1.1],[1,1.1],[1,1]].map(([lon,lat])=>({lon,lat}))};
const inner = {...outer,ref:3,role:'inner',geometry:outer.geometry.map(p=>({...p,lon:p.lon+1}))};
const spur = {type:'way',id:5,tags:{railway:'rail',service:'spur'},geometry:[{lon:0.98,lat:1.05},{lon:1.05,lat:1.05}]};
const relation = (members,type='multipolygon')=>({type:'relation',id:1,tags:{type,power:'plant'},members});

test('unjoined member lines survive, with no area or adjacency from only part of a relation', () => {
  const open = {...inner,geometry:inner.geometry.slice(1)};
  for (const members of [[inner],[open],[outer,open],[outer,inner]]) {
    const site = relation(members);
    const [feature] = energyNetworkGeoJSON([site,spur]).features;
    assert.deepEqual(feature.geometry, {type:'GeometryCollection',geometries:members.map(m=>({
      type:'LineString',coordinates:m.geometry.map(p=>[p.lon,p.lat]),
    }))});
    assert.match(feature.properties.siding_evidence,/member geometry only/i);
    assert.equal(feature.properties.rail_served,false);
    assert.equal(feature.properties.rail_sidings,undefined);
    const line = spur.geometry.map(p=>[p.lon,p.lat]);
    assert.equal(railRelationship(site,[{id:'way-5',line,tags:spur.tags}]).rail_served,false);
  }
  const [complete] = energyNetworkGeoJSON([relation([outer]),spur]).features;
  assert.equal(complete.geometry.type,'Polygon');
  assert.equal(complete.properties.rail_sidings,'way-5');
});

test('mapped members, including points, reach the tiles as traces with an explicit qualification', () => {
  for (const type of ['multipolygon','network']) {
    const data = energyNetworkGeoJSON([relation([node],type)]);
    const feature = data.features[0];
    assert.deepEqual(feature.geometry.geometries,[{type:'Point',coordinates:[1.05,1.05]}]);
    assert.equal(feature.properties.rail_served,false);
    assert.match(feature.properties.siding_evidence,/member geometry only/i);
    const tiles = networkTiles(data,{minZoom:12,maxZoom:12});
    assert.ok(tiles.size);
    for (const bytes of tiles.values()) {
      const [layer] = Object.values(new VectorTile(new Pbf(bytes)).layers);
      const m = layer.feature(0);
      assert.equal(m.type,1);
      assert.equal(m.properties.osm_id,'1');
      assert.match(m.properties.siding_evidence,/member geometry only/i);
    }
  }
});

test('outer relations and their nested way members have no inferred enclosing footprint', async () => {
  const root = relation([{type:'relation',role:'outer',ref:8}]);
  const child = {...relation([{type:'way',role:'outer',ref:2}]),id:8};
  const way = {...outer,id:2,tags:{power:'plant'}};
  const options = records=>({subset:async(pbf,ids)=>{
    assert.deepEqual(ids,['r1']);
    return {file:'fixture',remove:async()=>{}};
  },read:async(pbf,{onElement})=>{records.forEach(onElement);return {withoutGeometry:0};}});
  const shaped = await shapeEnergyRelations('fixture',[root],options([root,child,way]));
  const [feature] = energyNetworkGeoJSON(shaped.relations).features;
  assert.deepEqual(feature.geometry.geometries[0].geometries[0].type,'LineString');
  assert.match(feature.properties.siding_evidence,/member geometry only/i);
  await assert.rejects(shapeEnergyRelations('fixture',[root],options([root,child])),/Missing/);
  await assert.rejects(shapeEnergyRelations('fixture',[root],options([root,{...child,members:[{type:'relation',ref:1}]}])),/Cyclic/);
});

test('a self-referencing ring invalidates the boundary and leaves only independent member traces', async () => {
  const self = {type:'relation',ref:1,role:'inner'};
  const shape = async members=>{
    const root = relation(members);
    const {relations} = await shapeEnergyRelations('fixture',[root],{
      subset:async()=>({file:'fixture',remove:async()=>{}}),
      read:async(pbf,{onElement})=>{
        onElement(root);
        onElement({...outer,id:outer.ref});
        return {withoutGeometry:0};
      },
    });
    return energyNetworkGeoJSON([...relations,spur]).features[0];
  };
  const feature = await shape([{type:'way',role:'outer',ref:outer.ref},self]);
  assert.deepEqual(feature.geometry.geometries.map(g=>g.type),['LineString']);
  assert.equal(feature.properties.rail_served,false);
  assert.match(feature.properties.siding_evidence,/self-referencing boundary/);
  await assert.rejects(shape([self]),/Empty energy relation/);
});

test('point roles distinguish valid labels from broken boundaries', () => {
  const feature = role=>energyNetworkGeoJSON([relation([outer,{...node,role}]),spur]).features[0];
  assert.equal(feature('label').geometry.type,'Polygon');
  assert.equal(feature('generator').properties.rail_served,true);
  for(const role of ['inner','outer']){
    assert.equal(feature(role).geometry.type,'GeometryCollection');
    assert.equal(feature(role).properties.rail_served,false);
  }
  const line=energyNetworkGeoJSON([relation([outer,node],'network')]).features[0];
  assert.equal(line.geometry.type,'MultiLineString');
});

test('unjoined outlines must still have complete and valid member geometry', () => {
  for (const members of [[],[{type:'node',ref:3}],[{...inner,geometry:undefined}],[{...inner,geometry:[node]}],
    [{...inner,geometry:[node,null]}],[{...inner,geometry:[node,{lon:1,lat:91}]}],
    [{type:'relation',ref:8,members:[]}],[outer,{type:'way',ref:8,geometry:[]}],
    [{...outer,geometry:[{lon:-179,lat:1},{lon:179,lat:1}]}]]) {
    assert.throws(()=>energyNetworkGeoJSON([relation(members)]),/Incomplete|Invalid|dateline|Empty/);
  }
});
