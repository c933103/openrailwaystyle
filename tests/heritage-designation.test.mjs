import test from 'node:test';
import assert from 'node:assert/strict';
import {isHeritageElement} from '../scripts/build-extract-heritage.mjs';
import {heritageFeatures, heritageInventory, heritageKind, heritageQuery} from '../scripts/heritage-data.mjs';
import {EXTRACT_FILTERS, overpassFilters, selectsTag} from '../scripts/extract-filter.mjs';

const ring = [[0,0],[1,0],[1,1],[0,1],[0,0]].map(([lon,lat])=>({lon,lat}));
const way = (id, tags) => ({type:'way',id,tags,geometry:ring});
const relation = (id, type, tags) => ({type:'relation',id,tags:{type,...tags},
  members:[{...way(54,{}),role:'outer'}]});

test('a registration on a closed line cannot establish an enclosed area', () => {
  const tags = [
    {barrier:'city_wall',historic:'citywalls',tourism:'attraction'},
    {barrier:'wall',historic:'wall'}, {barrier:'fence',building:'no'}, {highway:'footway'},
    {railway:'rail'}, {waterway:'ditch'}, {route:'hiking'}, {man_made:'pipeline'}, {power:'line'}
  ];
  for (const heritage of ['1','2','yes']) {
    const lines=tags.map((v,i)=>way(i,{...v,heritage}));
    const inventory=heritageInventory();
    assert.deepEqual(heritageFeatures({elements:lines},inventory),[]);
    assert.equal(inventory.summary().linearWays,lines.length);
    assert.equal(inventory.summary().waysWithoutArea,lines.length);
    const areas=lines.map(l=>({...l,tags:{...l.tags,area:'yes'}}));
    assert.equal(heritageFeatures({elements:areas}).length,lines.length);
    const site={...relation(1,'multipolygon',{heritage}),members:[{...lines[0],role:'outer'}]};
    assert.deepEqual(heritageFeatures({elements:[site]}).map(f=>f.properties.id),['r1']);
  }
});

test('another mapped use on the same way can identify an area independently', () => {
  const uses=[{landuse:'residential'},{historic:'castle'},{historic:'fort'},{historic:'district'},
    {leisure:'garden'},{building:'yes'},{protect_class:'22'},{boundary:'protected_area'},
    {natural:'water'},{amenity:'place_of_worship'},{tourism:'museum'},{railway:'station'}];
  const areas=uses.map((v,i)=>way(i,{barrier:'city_wall',heritage:'2',...v}));
  areas.push(way(51,{heritage:'yes',railway:'turntable'}));
  assert.equal(heritageFeatures({elements:areas}).length,areas.length);
  for(const area of areas)area.tags.area='no';
  assert.deepEqual(heritageFeatures({elements:areas}),[]);
});

test('conflicting linework is visible in the report in either observation order', () => {
  const line=way(2,{heritage:'yes',highway:'track'}), site=way(2,{heritage:'yes',landuse:'farmyard'});
  for(const elements of [[line,site],[site,line]]) {
    const inventory=heritageInventory();
    const observed=heritageFeatures({elements},inventory);
    assert.equal(observed.length,1);
    assert.deepEqual(inventory.drawable(observed),[]);
    assert.equal(inventory.summary().linearWays,1);
    assert.equal(inventory.summary().areas,0);
    heritageFeatures({elements:[way(2,{heritage:'yes',area:'no'})]},inventory);
    assert.equal(inventory.summary().explicitNonAreas,1);
    assert.equal(inventory.summary().linearWays,undefined);
  }
});

test('preserve designation candidates through acquisition, including changes to local registrations', () => {
  assert.ok(EXTRACT_FILTERS.some(entry=>entry.expression==='wr/heritage'));
  const query=heritageQuery([-45,0,0,45]);
  assert.ok(query.includes('way[heritage](-45,0,0,45)'));
  assert.ok(query.includes('rel[heritage][type~"^(multipolygon|boundary)$"]'));
  for(const type of ['way','relation'])assert.ok(overpassFilters().some(f=>f.type===type&&f.tag.includes('heritage')));
  for(const value of ['yes','1','4','8','3;7','no','unclassified'])assert.ok(selectsTag('heritage',value));
});

test('designation level, relation type and area suitability remain independent', () => {
  for (const heritage of ['yes','2','3','4','5','6','7','8','9','10',' 2; 4 ','YES']) {
    const objects=[way(1,{heritage,building:'yes'}),relation(2,'boundary',{heritage}),
      relation(3,'multipolygon',{heritage,landuse:'residential'})];
    assert.ok(objects.every(isHeritageElement),heritage);
    const features=heritageFeatures({elements:objects});
    assert.deepEqual(features.map(f=>f.properties.kind),Array(3).fill('designated_heritage'),heritage);
    assert.ok(features.every(f=>!Object.hasOwn(f.properties,'world_heritage')));
    for(const type of [undefined,'site','collection','route']){
      const candidate=relation(9,type,{heritage});
      assert.ok(!isHeritageElement(candidate));
      assert.deepEqual(heritageFeatures({elements:[candidate]}),[]);
    }
    assert.ok(!isHeritageElement({type:'node',tags:{heritage}}));
  }
  const inv=heritageInventory();
  const elements=[way(4,{heritage:'2',area:'no'}),{...way(5,{heritage:'yes'}),geometry:ring.slice(0,-1)}];
  assert.deepEqual(heritageFeatures({elements},inv),[]);
  assert.equal(inv.summary().waysWithoutArea,2);
});

test('conflicting, unknown and unrelated values cannot invent a designation', () => {
  const inv=heritageInventory();
  for(const heritage of ['no','yes;no','1;no','1;maybe','0','11','2.0',';2','1;','unknown','',undefined]) {
    const e=way(7,{heritage,'heritage:operator':'whc','ref:whc':'1'});
    assert.equal(isHeritageElement(e),false,String(heritage));
    assert.deepEqual(heritageFeatures({elements:[e]},inv),[]);
  }
  assert.equal(inv.summary().selected,0);
  assert.equal(heritageKind({heritage:'no',historic:'district'}),'historic_district');
  assert.equal(heritageKind({heritage:'2',protect_class:'22'}),'cultural_protected_area');
  const features=heritageFeatures({elements:[way(8,{heritage:'2;1'}),way(9,{historic:'battlefield',heritage:'1; 3'})]});
  assert.deepEqual(features.map(f=>f.properties),[
    {id:'w8',kind:'world_heritage',world_heritage:true},
    {id:'w9',kind:'battlefield',world_heritage:true}
  ]);
});
