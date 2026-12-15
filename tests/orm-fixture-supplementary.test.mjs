import assert from 'node:assert/strict';
import test from 'node:test';
import Pbf from 'pbf';
import {VectorTile} from '@mapbox/vector-tile';
import {ormVectorFixture} from '../scripts/checks/orm-vector-fixture.mjs';

test('ORM fixture vector strings preserve exact Unicode scalar values',()=>{
 const names=['Plain Station','臺北','Rare'+String.fromCodePoint(0x2a700),String.fromCodePoint(0x282e2,0x30000),'Mongo ᠮᠣᠩᠭᠣᠯ','😀'];
 const features=names.map((name,i)=>({id:i+1,type:1,geometry:[[10+i,20+i]],tags:{name}}));
 const response=ormVectorFixture('/standard_railway_text_stations,empty/10/1/2.pbf',{standard_railway_text_stations:{getTile:()=>({features})}},undefined,{emptyLayers:true});
 const tile=new VectorTile(new Pbf(response.body));
 const found=tile.layers.standard_railway_text_stations;
 assert.equal(found.length,names.length);
 for (let i=0;i<names.length;i++) {
  const feature=found.feature(i);
  assert.equal(feature.properties.name,names[i]);
  assert.deepEqual(feature.loadGeometry()[0].map(p=>[p.x,p.y]),[[10+i,20+i]]);
 }
});
