import assert from 'node:assert/strict';
import {test} from 'node:test';
import {flatCamera} from '../styles/flat-camera.mjs';
import {flatVectorTile} from '../styles/flat-vector.mjs';
import {compileFlatVectorQuery} from '../styles/flat-vector-query.mjs';
import {orderFlatHits,serviceChoices} from '../styles/feature-inspector.mjs';
import vtPbf from 'vt-pbf';
import {flatVectorFixture} from './fixtures/flat-vector.mjs';
const tile={z:1,x:0,y:0};
const camera=flatCamera({center:[-90,66.51326044311186],zoom:0,width:256,height:256});
const vector=flatVectorTile(flatVectorFixture());
const frame=new Map([['v',[{tile,vector},{tile,vector}]]]);
const line={id:'tracks',type:'line',source:'v','source-layer':'rail',paint:{'line-color':'red','line-width':5}};
const station={id:'stations',type:'circle',source:'v','source-layer':'station',paint:{'circle-color':'green','circle-radius':5}};

// A small installation inside a larger one, as at Uttendorf. Geometry is
// synthetic and positions are chosen off the pixel boundary.
const areaLayer={id:'footprint',type:'fill',source:'v','source-layer':'yard',paint:{'fill-color':'red'}};
const marker={...station,id:'devices'};
const nestedVector=flatVectorTile(vtPbf.fromGeojsonVt({
  yard:{features:[{id:24,type:3,tags:{},geometry:[[[0,0],[4096,0],[4096,4096],[0,4096],[0,0]]]}]},
  station:{features:[2049,2161].map((x,i)=>({id:i+1,type:1,tags:{},geometry:[[x,2048]]}))},
},{version:2,extent:4096}));
const nested=new Map([['v',[{tile,vector:nestedVector}]]]);
const pick=(x,y,layers=[areaLayer,marker],priority=()=>0,allow)=>
  orderFlatHits(compileFlatVectorQuery(layers,{includeFill:()=>true})(camera,[x,y],nested,allow),priority).map(f=>f.id);

test('Canvas keeps same-group service segments until it can rank painted paths by distance',()=>{
  const segment=(ids,y,frequency)=>({type:2,
    tags:{id:'relation-1',group_relation_ids:'[1,2]',segment_relation_ids:ids,frequency_am:frequency},
    geometry:[[[1024,y],[3072,y]]],
  });
  const vector=flatVectorTile(vtPbf.fromGeojsonVt({rail:{features:[
    segment('[1]',2112,7),segment('[2]',2048,7),segment('[2]',2128,7),
    segment('[1]',2144,3),segment('[1,2]',2500,5),
  ]}},{version:2,extent:4096}));
  const source=new Map([['v',[{tile,vector},{tile,vector}]]]);
  const query=compileFlatVectorQuery([{...line,id:'service-routes'}]);
  const hits=orderFlatHits(query(camera,[128,128],source),()=>0);
  const choices=serviceChoices(hits);
  assert.deepEqual(choices.map(x=>[x.properties.segment_relation_ids,x.properties.frequency_am]),
    [['[2]',7],['[1]',7],['[1]',3]],'nearest copy first, separate evidence retained, out-of-range line absent');
  assert.equal(choices[0].distance,Math.min(...hits.map(hit=>hit.distance)));
  assert.ok(choices[0].distance < choices[1].distance && choices[1].distance < choices[2].distance);
});

test('Canvas gives an actual marker hit precedence over its enclosing facility',()=>{
  assert.deepEqual(pick(128,128),[1,24,2]);
  assert.equal(pick(131,128)[0],1);
  assert.equal(pick(132,128)[0],2);
  assert.equal(pick(128,134)[0],24,'search tolerance alone does not cover the area');
  assert.equal(pick(128,128,[marker,areaLayer])[0],24,'marker below fill');
  assert.equal(pick(128,128,undefined,(a,b)=>b.id-a.id)[0],24,'priority still applies');
  assert.deepEqual(pick(128,128,undefined,undefined,id=>id!=='devices'),[24]);
});
test('only the visible part of a ring covers the facility below',()=>{
  for(const hidden of [{'circle-opacity':0},{'circle-color':'transparent'}]){
    const paint={...marker.paint,...hidden,'circle-stroke-width':2,'circle-stroke-color':'blue'};
    const layers=[areaLayer,{...marker,paint}];
    // Below the centre, clear of the second marker.
    assert.equal(pick(128,130,layers)[0],24);
    assert.equal(pick(128,134,layers)[0],1);
    assert.equal(pick(128,136,layers)[0],24);
    assert.equal(pick(128,134,[areaLayer,{...marker,paint:{...paint,'circle-stroke-color':'transparent'}}])[0],24);
  }
});

test('an adjacent buffered copy cannot count as paint or hide an actual marker hit',()=>{
  const buffered=flatVectorTile(vtPbf.fromGeojsonVt({
    station:{features:[{id:7,type:1,tags:{copy:'east'},geometry:[[-16,2048]]}]},
  },{version:2,extent:4096}));
  const actual=flatVectorTile(vtPbf.fromGeojsonVt({
    station:{features:[{id:7,type:1,tags:{copy:'west'},geometry:[[4080,2048]]}]},
  },{version:2,extent:4096}));
  const tiles=[{tile:{...tile,x:1},vector:buffered},{tile,vector:nestedVector}];
  const query=compileFlatVectorQuery([areaLayer,marker],{includeFill:()=>true});
  const hits=()=>orderFlatHits(query(camera,[255,128],new Map([['v',tiles]])),()=>0);
  assert.equal(hits()[0].id,24);
  assert.equal(hits()[1].markerDistance,undefined);
  tiles.push({tile,vector:actual});
  assert.deepEqual(hits().map(f=>f.id),[7,24]);
  assert.equal(hits()[0].properties.copy,'west');
});

test('Canvas ranks clipped parts of the same way by painted distance and retains each state',()=>{
  const segment=(y,state)=>({type:2,id:47,tags:{id:'way-47',state},geometry:[[[1024,y],[3072,y]]]});
  for(const pieces of [[2160,2048],[2048,2160]]){
    const vector=flatVectorTile(vtPbf.fromGeojsonVt({rail:{features:[
      ...pieces.map(y=>segment(y,'present')),segment(2144,'disused'),
    ]}},{version:2,extent:4096}));
    const source=new Map([['v',[{tile,vector},{tile,vector}]]]);
    const hits=compileFlatVectorQuery([line])(camera,[128,128],source);
    assert.equal(hits.length,2);
    const present=hits.find(h=>h.properties.state==='present');
    assert.equal(present.direct,true);
    assert.ok(present.distance<0.1);
    assert.equal(hits.find(h=>h.properties.state==='disused').direct,false);
  }
});

test('Canvas vector query returns original line and station identities without duplicate copies',()=>{
  const query=compileFlatVectorQuery([line,station]);
  const [rail]=query(camera,[128,56],frame);
  assert.deepEqual([rail?.id,rail?.layer.id,rail?.properties.name,rail?.geometry.type],[83,'tracks','Fixture Line','LineString']);
  const hits=query(camera,[128,156],frame);
  assert.equal(hits.length,1);
  assert.deepEqual([hits[0].id,hits[0].sourceLayer,hits[0].geometry.type],[7,'station','Point']);
  assert.ok(hits[0].geometry.coordinates[0]<0);
  assert.deepEqual(query(camera,[0,255],frame),[]);
});
test('Canvas ignores filtered, invisible, noninteractive and out-of-zoom geometry',()=>{
  for(const layer of [
    {...line,filter:['==',['get','railway'],'tram']},
    {...line,layout:{visibility:'none'}},
    {...line,minzoom:1},
    {...line,id:'not-interactive'},
  ]) assert.deepEqual(compileFlatVectorQuery([layer],{include:id=>id!=='not-interactive'})(camera,[128,56],frame),[]);
});
test('Canvas picks the shifted stroke, not the unshifted centre line',()=>{
  const layer={...line,paint:{...line.paint,'line-offset':25}};
  const query=compileFlatVectorQuery([layer]);
  assert.deepEqual(query(camera,[128,56],frame),[]);
  assert.equal(query(camera,[128,81],frame)[0]?.id,83);
});


test('a platform fill picks its mapped area, not a hole',()=>{
  const area={id:'platform-areas',type:'fill',source:'v','source-layer':'area',paint:{'fill-color':'red'}};
  const query=compileFlatVectorQuery([area],{includeFill:l=>l.id==='platform-areas'});
  assert.equal(query(camera,[128,128],frame).length,0);
  assert.equal(query(camera,[65,100],frame)[0]?.geometry.type,'Polygon');
  assert.equal(query(camera,[65,100],frame)[0]?.geometry.coordinates.length,2);
});
