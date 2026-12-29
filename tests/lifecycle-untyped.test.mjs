import test from 'node:test';
import assert from 'node:assert/strict';
import {toGeoJSON,STATES} from '../scripts/lifecycle.mjs';
import {isLifecycleWay,lifecycleFeatures} from '../scripts/build-extract-lifecycle.mjs';
const geometry=[{lon:120,lat:22},{lon:120.01,lat:22}];
const way=(tags,id=1)=>({type:'way',id,version:4,tags,geometry});
const project=(...elements)=>toGeoJSON({elements}).features;
const selected=tags=>project(way(tags));
const nested={'abandoned:railway':'disused',gauge:'1435',owner:'Owner',operator:'Operator'};

test('independent line evidence can locate a railway without inferring a vehicle mode or the survival of the rails',()=>{
  for(const [tags,stage,literal] of [
    [nested,'former','abandoned:railway=disused'],
    [{'disused:railway':'disused',service:'spur'},'disused','disused:railway=disused'],
    [{'disused:railway':'abandoned',tracks:'2'},'former','disused:railway=abandoned'],
    [{railway:'demolished',demolished:'railway','railway:track_ref':'22'},'demolished','railway=demolished · demolished=railway'],
    [{railway:'construction',construction:'railway',service:'yard'},'construction','railway=construction · construction=railway'],
    [{'proposed:railway':'yes','proposed:gauge':'1000;1435'},'proposed','proposed:railway=yes'],
    [{'removed:railway':'railway','removed:service':'siding'},'removed','removed:railway=railway'],
    [{'razed:railway':'abandoned',highway:'cycleway',gauge:'760',maxspeed:'40'},'former','razed:railway=abandoned'],
  ]){
    assert.ok(isLifecycleWay(way(tags)),JSON.stringify(tags));
    const features=selected(tags);
    assert.equal(features.length,1,JSON.stringify(tags));
    const p=features[0].properties;
    assert.deepEqual([p.feature,p.state,p.lifecycle_source],['railway',stage,literal]);
    assert.equal(p.maxspeed,undefined);
    if(tags.highway)assert.match(p.speed_unscoped,/40/);
  }
  const [tram]=selected({'abandoned:railway':'yes',abandoned:'tram'});
  assert.deepEqual([tram.properties.feature,tram.properties.lifecycle_source],
    ['tram','abandoned:railway=yes · abandoned=tram']);
  for(const [tags,expected] of [
    [{'demolished:railway':'disused',disused:'rail'},'rail'],
    [{railway:'abandoned','abandoned:railway':'disused',disused:'narrow_gauge',gauge:'750'},'narrow_gauge'],
    [{'abandoned:railway':'abandoned',disused:'narrow_gauge',gauge:'750'},'railway'],
  ]){
    const [f]=selected(tags);
    assert.equal(f.properties.feature,expected);
    if(expected!=='railway')assert.ok(f.properties.lifecycle_source.endsWith('disused='+expected));
    else assert.doesNotMatch(f.properties.lifecycle_source,/disused=/);
  }
  for(const state of STATES)for(const service of ['siding','spur','yard','crossover']){
    const [f]=selected({[state+':railway']:'yes',service});
    assert.equal(f.properties.state,state);
  }
});

test('a status alone, adjacent facility use, road or route labels and conflicted stages are insufficient',()=>{
  for(const tags of [
    {'abandoned:railway':'disused',owner:'Owner',operator:'Operator',name:'Old railway',usage:'freight'},
    {railway:'proposed',proposed:'railway'},
    {'demolished:railway':'yes',highway:'service',service:'driveway'},
    {'demolished:railway':'yes',highway:'service',service:'yard'},
    {'abandoned:railway':'yes',tracks:'0',gauge:'0'},
    {'abandoned:railway':'yes',gauge:'unknown',tracks:'-2'},
    {'abandoned:railway':'yes','disused:gauge':'1435'},
    {'abandoned:railway':'construction',service:'siding'},
    {'construction:railway':'disused',gauge:'1435'},
    {...nested,railway:'station'}, {...nested,railway:'rail'}, {...nested,railway:'platform'},
    {...nested,building:'yes'}, {...nested,landuse:'railway'}, {...nested,area:'yes'},
    {...nested,'disused:railway':'yes'}, {...nested,'proposed:railway':'yes'},
    {'disused:railway':'yes',disused:'no',gauge:'1435'},
    {'disused:railway':'yes','railway:track_ref':'unknown'},
    {...nested,abandoned:'tram',disused:'rail'},
    {...nested,disused:'station'}, {...nested,disused:'road'},
    {...nested,abandoned:'station'}, {...nested,public_transport:'platform'},
    {railway:'abandoned',abandoned:'roads',tracks:'1'},
    {railway:'abandoned',abandoned:'railway','abandoned:railway':'platform',tracks:'1'},
    {'demolished:railway':'bus',gauge:'1435'},
  ])assert.deepEqual(selected(tags),[],JSON.stringify(tags));
  assert.equal(selected({'abandoned:railway':'tram',gauge:'1435'})[0].properties.feature,'tram');
});

test('scoped status and unchanged raw ownership, gauge and control evidence reach the same extract callback',async()=>{
  const elements=[way(nested),way({...nested,public_transport:'station'},2),
    way({'disused:railway':'yes',gauge:'1000','railway:etcs':'no',owner:'Another'},3)];
  const stages=[];
  const {features}=await lifecycleFeatures('fixture',{read:async(pbf,{keep,onElement})=>{
    const accepted=elements.filter(keep);
    accepted.forEach(onElement);
    return {read:elements.length,kept:accepted.length,withoutGeometry:0};
  },onStage:(...args)=>stages.push(args)});
  assert.deepEqual(features,project(...elements));
  assert.deepEqual(stages,[[1,4,'former',nested],[3,4,'disused',elements[2].tags]]);
});
