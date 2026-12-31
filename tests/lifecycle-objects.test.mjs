import test from 'node:test';
import assert from 'node:assert/strict';
import {toGeoJSON, STATES, TRACKS} from '../scripts/lifecycle.mjs';
import {lifecycleFeatures} from '../scripts/build-extract-lifecycle.mjs';

const point = (lon,lat)=>({lon,lat});
const line = [point(11,50),point(11.01,50),point(11.01,50.01)];
const loop = [...line,point(11,50)];
const way = (id,tags,geometry=loop)=>({type:'way',id,version:3,tags,geometry});
const project = (...elements)=>toGeoJSON({elements}).features;
const facility = [
  {railway:'construction',station:'subway',building:'construction',public_transport:'station'},
  {railway:'station','disused:railway':'rail'},
  {railway:'platform','proposed:railway':'subway'},
  {railway:'turntable','abandoned:railway':'rail'},
  {railway:'construction','proposed:railway':'platform'},
  {railway:'proposed','proposed:public_transport':'platform'},
  {railway:'disused','disused:public_transport':'station'},
  {railway:'construction','construction:railway':'subway',landuse:'construction'},
  {railway:'construction',construction:'rail',landuse:'railway'},
  {railway:'abandoned','abandoned:building':'train_station'},
  {railway:'abandoned',man_made:'bridge',bridge:'yes'},
  {'disused:railway':'rail',area:'yes'},
];

test('area and facility geometries cannot establish track, even when the lifecycle key is an explicit railway type',()=>{
  for (const tags of facility) assert.deepEqual(project(way(4,tags)),[],JSON.stringify(tags));
  for (const state of STATES) for (const type of TRACKS) {
    const tags = {[state+':railway']:type};
    for (const extra of [{building:'yes'},{area:'yes'},{railway:'platform_edge'},{public_transport:'stop_area'},
        {station:'subway'},{platform:'island'},{[state+':public_transport']:'platform'}])
      assert.deepEqual(project(way(5,{...tags,...extra})),[],state+' '+type+' '+JSON.stringify(extra));
  }
});

test('a facility can be linear too, and a closed or elevated alignment can still be track',()=>{
  for(const tags of [
    {railway:'platform','disused:railway':'subway'}, {railway:'abandoned',public_transport:'platform'},
    {railway:'construction','construction:public_transport':'platform'}, {railway:'disused','disused:railway':'tram',public_transport:'station'},
  ]) assert.deepEqual(project(way(1,tags,line)),[],JSON.stringify(tags));
  for(const [tags,geometry] of [
    [{'disused:railway':'tram'},loop],
    [{railway:'construction',construction:'rail',building:'no',area:'no'},loop],
    [{'demolished:railway':'rail',bridge:'yes'},loop],
    [{railway:'disused',gauge:'1435','abandoned:building':'yes','abandoned:railway':'rail'},line],
    [{railway:'abandoned','abandoned:building':'rail',gauge:'1435',service:'yard'},line],
    [{railway:'abandoned','abandoned:building':'bunker',tunnel:'yes'},line],
    [{railway:'abandoned','abandoned:building':'rail',operator:'DB Netz',ref:'4420'},line],
    [{railway:'razed',man_made:'bridge'},line],
    [{'abandoned:railway':'rail',man_made:'bridge',bridge:'yes'},line],
    [{'destroyed:railway':'rail',man_made:'bridge',bridge:'viaduct',highway:'path'},line],
    [{railway:'abandoned',man_made:'embankment',highway:'cycleway'},line],
    [{'was:railway':'narrow_gauge',area:'no',man_made:'cutline'},line],
    [{railway:'construction','construction:railway':'subway',tunnel:'yes'},line],
    [{railway:'disused','disused:railway':'rail','proposed:railway':'station'},line],
  ]) assert.equal(project(way(2,tags,geometry)).length,1,JSON.stringify(tags));
});

test('the extract and regional conversion exclude the same objects from both line geometry and stage callbacks',async()=>{
  const elements=facility.map((tags,i)=>way(i+1,tags));
  elements.push(way(30,{railway:'abandoned',gauge:'1435',bridge:'yes',man_made:'bridge'},line));
  const ids=[];
  const {features}=await lifecycleFeatures('fixture',{read:async(pbf,{keep,onElement})=>{
    const selected=elements.filter(keep);
    selected.forEach(onElement);
    return {read:elements.length,kept:selected.length,withoutGeometry:0};
  },onStage:(id,v,stage,tags)=>ids.push([id,v,stage,tags.gauge])});
  assert.deepEqual(features,project(...elements));
  assert.deepEqual(features.map(f=>f.id),[30]);
  assert.deepEqual(ids,[[30,3,'abandoned','1435']]);
});
