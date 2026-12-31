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

test('a literal mode placeholder needs independent track evidence, with or without a primary stage',()=>{
  for(const key of STATES){
    const field=key+':railway';
    for(const primary of [false,true])for(const evidence of [
      {gauge:'1435',tracks:'1',usage:'main'}, {[key+':tracks']:'2'},
      {service:'siding'}, {[key+':service']:'yard'}, {'railway:track_ref':'A'},
    ]){
      const tags={...(primary&&{railway:key}),[field]:'*',...evidence};
      assert.ok(isLifecycleWay(way(tags)),JSON.stringify(tags));
      const [f]=selected(tags);
      assert.ok(f,JSON.stringify(tags));
      assert.deepEqual([f.properties.state,f.properties.feature,f.properties.lifecycle_source],
        [key,'railway',(primary?'railway='+key+' · ':'')+field+'=*']);
      assert.deepEqual(f.geometry.coordinates,[[120,22],[120.01,22]]);
    }
    const [typed]=selected({[field]:'*',[key]:'tram'});
    assert.equal(typed.properties.feature,'tram');
    assert.equal(typed.properties.lifecycle_source,field+'=* · '+key+'=tram');
  }
  const [adjacent]=selected({railway:'abandoned','disused:railway':'*',service:'spur'});
  assert.deepEqual([adjacent.properties.state,adjacent.properties.feature,adjacent.properties.lifecycle_source],
    ['abandoned','railway','railway=abandoned · disused:railway=*']);
  const [shared]=selected({'removed:railway':'*','removed:tracks':'2',highway:'service',maxspeed:'30'});
  assert.equal(shared.properties.maxspeed,undefined);
  assert.equal(shared.properties.speed_unscoped,'maxspeed=30');
});

test('neither a placeholder nor another stage can turn a road, facility or a present line into an untyped line',()=>{
  const scoped={'disused:railway':'*'};
  const line={...scoped,railway:'disused',gauge:'1435'};
  for(const tags of [
    scoped, {...scoped,railway:'disused',usage:'main',owner:'Owner',name:'Line'},
    {...scoped,railway:'disused',gauge:'*',tracks:'?', 'railway:track_ref':'*'},
    {...scoped,'removed:gauge':'1435'}, {...scoped,highway:'service',service:'yard'},
    {...scoped,'disused:railway':'**',gauge:'1435'}, {railway:'*',gauge:'1435'},
    {...line,railway:'rail'}, {...line,railway:'station'}, {...line,area:'yes'},
    {...line,landuse:'railway'}, {...line,building:'yes'}, {...line,'disused:building':'station'},
    {...line,'disused:area':'yes'}, {...line,'disused:public_transport':'platform'},
    {...line,'disused:platform':'yes'}, {railway:'proposed','proposed:railway':'*','proposed:station':'subway',tracks:'2'},
    {...line,disused:'no'}, {...line,disused:'platform_edge'}, {...line,proposed:'yes'},
    {...line,'abandoned:railway':'*'}, {...line,'was:railway':'rail'},
    {railway:'proposed','disused:railway':'*',gauge:'1435'},
  ])assert.deepEqual(selected(tags),[],JSON.stringify(tags));
  assert.deepEqual(selected({railway:'rail','disused:railway':'*',construction:'yes',gauge:'1435'}),[]);
  const ring=[...geometry,{lon:120,lat:21.9},geometry[0]];
  assert.deepEqual(project({...way(scoped),geometry:ring}),[]);
  assert.deepEqual(project({...way({...line,man_made:'bridge'}),geometry:ring}),[]);
  assert.equal(selected({railway:'disused','disused:railway':'rail',gauge:'1435'})[0].properties.feature,'rail');
});

test('only independently supported placeholder alignments reach the per-way stage writers',async()=>{
  const tags={railway:'disused','disused:railway':'*',gauge:'1435',tracks:'1','railway:etcs':'no',owner:'Owner'};
  const siding={'abandoned:railway':'*',service:'siding'};
  const elements=[way(tags),way({...tags,platform:'yes'},2),way(siding,3),way({'abandoned:railway':'*'},4)];
  const stages=[];
  const {features}=await lifecycleFeatures('fixture',{read:async(pbf,{keep,onElement})=>{
    const accepted=elements.filter(keep);
    accepted.forEach(onElement);
    return {read:elements.length,kept:accepted.length,withoutGeometry:0};
  },onStage:(...args)=>stages.push(args)});
  assert.deepEqual(features.map(f=>f.id),[1,3]);
  assert.deepEqual(stages,[[1,4,'disused',tags],[3,4,'abandoned',siding]]);
});
