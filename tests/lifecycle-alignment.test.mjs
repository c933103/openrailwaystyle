import test from 'node:test';
import assert from 'node:assert/strict';
import {toGeoJSON, TRACKS} from '../scripts/lifecycle.mjs';
import {stateCounts} from '../scripts/lifecycle-files.mjs';
import {isLifecycleWay, lifecycleFeatures} from '../scripts/build-extract-lifecycle.mjs';
import {inactiveRailwayNames} from '../styles/map-model.mjs';
import {stageWay} from '../styles/stage-gauges.mjs';

const way = (tags, id=42) => ({type:'way', id, version:3, tags, geometry:[{lon:8,lat:51},{lon:8.1,lat:51}]});
const features = tags => toGeoJSON({elements:[way(tags)]}).features;
function check(tags,state,kind,evidence) {
  const element = way(tags);
  assert.equal(isLifecycleWay(element),true,JSON.stringify(tags));
  const selected = features(tags);
  assert.equal(selected.length,1,JSON.stringify(tags));
  const [feature] = selected;
  const p = feature.properties;
  assert.deepEqual([p.state,p.feature,p.lifecycle_source],[state,kind,evidence]);
  assert.equal(stateCounts(selected)[state],1);
  assert.equal(stageWay({...feature,source:'inactiveRegional',sourceLayer:'lifecycle'}),42);
  return p;
}

test('former alignments and plans keep their actual evidence independently of current service',()=>{
  for (const key of ['dismantled','destroyed','historic','was','planned']) {
    const state = key==='planned'?'proposed':'former';
    if (key!=='was') {
      check({railway:key},state,'railway','railway='+key);
      check({railway:key,[key]:'narrow_gauge'},state,'narrow_gauge','railway='+key+' · '+key+'=narrow_gauge');
    }
    for (const mode of TRACKS) {
      const prefix = key+':railway';
      const p=check({[prefix]:mode,'name:railway':'Old line',name:'Park Road',highway:'path',maxspeed:'30'},
        state,mode,prefix+'='+mode);
      assert.equal(p.maxspeed,undefined);
      assert.deepEqual(inactiveRailwayNames(p),['Old line']);
      assert.deepEqual(features({[prefix]:mode,railway:'rail'}),[]);
    }
  }
  check({'was:railway':'rail',man_made:'cutline'},'former','rail','was:railway=rail');
  assert.equal(check({railway:'planned',planned:'tram','planned:maxspeed':'50',maxspeed:'10'},
    'proposed','tram','railway=planned · planned=tram').maxspeed,50);
  assert.equal(check({'was:railway':'light_rail',highway:'primary','was:maxspeed':'70',maxspeed:'40'},
    'former','light_rail','was:railway=light_rail').maxspeed,70);
});

test('alternative railway observations do not turn objects, conflicts or current alignments into former track',()=>{
  for (const tags of [
    {railway:'planned',planned:'platform'}, {railway:'planned','planned:railway':'station'},
    {railway:'planned',planned:'road'}, {railway:'dismantled',public_transport:'platform'},
    {railway:'historic',building:'train_station'}, {railway:'historic','demolished:building':'yes'},
    {'historic:railway':'rail',landuse:'industrial'},
    {'was:railway':'tram',area:'yes'}, {'destroyed:railway':'rail',man_made:'bridge'},
    {railway:'station','was:railway':'rail'}, {railway:'no','was:railway':'tram'},
    {railway:'dismantled','planned:railway':'rail'}, {'historic:railway':'rail','was:railway':'tram'},
    {railway:'planned',planned:'rail','planned:railway':'tram'}, {railway:'historic',historic:'locomotive'},
    {'was:railway':'yes'},{'planned:railway':'station'}, {historic:'railway'}, {'not:railway':'rail'},
    {railway:'rail',historic:'yes'}, {railway:'rail','was:railway':'tram'},
    {railway:'preserved','historic:railway':'rail'},
  ]) assert.deepEqual(features(tags),[], JSON.stringify(tags));
  assert.equal(features({railway:'rail',disused:'yes'})[0].properties.state,'disused');
  assert.equal(features({'disused:railway':'tram','was:railway':'rail'})[0].properties.state,'disused');
  assert.equal(isLifecycleWay({...way({railway:'planned'}),type:'relation'}),false);
});

test('regional and extract conversion agree and join only the classified way to stage evidence',async()=>{
  const mixed = [way({railway:'planned',planned:'platform'},2),way({railway:'dismantled',gauge:'1000'},3),
    way({'was:railway':'rail','historic:railway':'rail',owner:'Example'},4),
    way({'planned:railway':'subway'},5),way({railway:'rail','historic:railway':'rail'},6)];
  const observations=[];
  const {features:converted}=await lifecycleFeatures('unused',{read:async(file,{keep,onElement})=>{
    const kept=mixed.filter(keep);
    kept.forEach(onElement);
    return {read:mixed.length,kept:kept.length,withoutGeometry:0};
  },onStage:(id,v,state,tags)=>observations.push([id,v,state,tags.gauge||tags.owner])});
  assert.deepEqual(converted,toGeoJSON({elements:mixed}).features);
  assert.deepEqual(observations,[[3,3,'former','1000'],[4,3,'former','Example'],[5,3,'proposed',undefined]]);
  assert.equal(converted[1].properties.lifecycle_source,'historic:railway=rail · was:railway=rail');
  assert.equal(Object.values(stateCounts(converted)).reduce((a,b)=>a+b,0),converted.length);
});
