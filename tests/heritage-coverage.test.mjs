import test from 'node:test';
import assert from 'node:assert/strict';
import {heritageFeatures, heritageGeometry, heritageInventory} from '../scripts/heritage-data.mjs';

const way = (id, role, points) => ({type:'way',id,role,tags:{historic:'district'},
  geometry:points.map(([lon,lat])=>({lon,lat}))});
const outer = way(1,'outer',[[0,0],[2,0],[2,2],[0,2],[0,0]]);
const gap = way(2,'inner',[[0.1,0.1],[0.4,0.3],[1,1]]);
const stray = way(3,'inner',[[4,0],[6,0],[6,2],[4,2],[4,0]]);
const rel = (id,...members)=>({type:'relation',id,tags:{type:'multipolygon',heritage:'1'},members});

test('a closed non-area is not a site but can still bound a separately tagged site', () => {
  const wall = {...outer,tags:{...outer.tags,barrier:'wall',area:'no'}};
  const boundary = rel(12,wall);
  const refused = {...rel(13,outer),tags:{type:'boundary',heritage:'1',area:'no'}};
  const allowed = {...outer,id:21,tags:{...outer.tags,area:'yes'}};
  assert.equal(heritageGeometry(wall),null);
  assert.equal(heritageGeometry(refused),null);
  assert.equal(heritageGeometry(boundary).type,'Polygon');
  const inventory=heritageInventory();
  const features=heritageFeatures({elements:[wall,gap,boundary,refused,allowed]},inventory);
  assert.deepEqual(features.map(f=>f.properties.id),['r12','w21']);
  assert.deepEqual(inventory.summary(),{selected:5,areas:2,waysWithoutArea:2,relationsWithoutArea:1,
    explicitNonAreas:2,flaggedAreas:0,relations:[{id:'r13',area:false,explicitNonArea:true}]});
});

test('an explicit non-area wins across overlapping copies regardless of download order', () => {
  const no = {...outer,tags:{...outer.tags,area:'no'}};
  const other = {...outer,id:2};
  for (const observations of [[no,outer],[outer,no],[no,no,outer]]) {
    const inventory=heritageInventory(),found=[];
    for (const e of [...observations,other]) found.push(...heritageFeatures({elements:[e]},inventory));
    assert.deepEqual(inventory.drawable(found).map(f=>f.properties.id),['w2']);
    assert.equal(inventory.summary().explicitNonAreas,1);
    assert.equal(inventory.summary().areas,1);
  }
});

test('count excluded objects and retained incomplete outlines independently of tile properties', () => {
  const inventory = heritageInventory();
  const json = {elements:[outer,gap,rel(1,gap),rel(2,outer,gap,stray,{type:'relation',role:'outer',ref:5}),
    rel(3,outer,{...gap,role:'label'},{type:'relation',role:'subarea',ref:6}),
    rel(4,outer,{...gap,role:''}),rel(5,{type:'way',role:'outer',ref:99})]};
  const areas = heritageFeatures(json,inventory);
  assert.deepEqual(areas,heritageFeatures(json));
  assert.deepEqual(areas.map(a=>a.properties.id),['w1','r2','r3','r4']);
  assert.deepEqual(inventory.summary(),{selected:7,areas:4,waysWithoutArea:1,relationsWithoutArea:2,flaggedAreas:2,
    relations:[
      {id:'r1',area:false,unjoinedInnerSegments:2},
      {id:'r2',area:true,unjoinedInnerSegments:2,unassignedInnerRings:1,nestedBoundaries:1},
      {id:'r4',area:true,unjoinedOuterSegments:2},
      {id:'r5',area:false,missingWays:1},
    ]});
});

test('the report follows the last drawable copy across overlapping regional observations', () => {
  const inventory = heritageInventory();
  const partial = rel(1,outer,gap), whole = rel(1,outer), absent = rel(1,gap);
  for (const entry of [absent, partial, absent, partial]) heritageFeatures({elements:[entry]},inventory);
  assert.equal(inventory.summary().flaggedAreas,1);
  assert.equal(inventory.summary().relationsWithoutArea,0);
  for(const entry of [whole,absent]) heritageFeatures({elements:[entry]},inventory);
  assert.deepEqual(inventory.summary(),{selected:1,areas:1,waysWithoutArea:0,relationsWithoutArea:0,flaggedAreas:0,relations:[]});
});

test('reversed and split rings account for all segments, including a shared-edge cut', () => {
  const inventory = heritageInventory();
  const a = way(11,'inner',[[0,0],[1,0],[1,1]]);
  const b = way(12,'inner',[[0,0],[0,1],[1,1]]);
  heritageFeatures({elements:[rel(1,b,outer,a)]},inventory);
  assert.equal(inventory.summary().areas,1);
  assert.deepEqual(inventory.summary().relations,[]);
});
