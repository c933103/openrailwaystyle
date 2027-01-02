import assert from 'node:assert/strict';
import test from 'node:test';
import vtPbf from 'vt-pbf';
import {flatCamera} from '../styles/flat-camera.mjs';
import {flatVectorTile} from '../styles/flat-vector.mjs';
import {compileFlatVectorQuery} from '../styles/flat-vector-query.mjs';
import {orderFlatHits} from '../styles/feature-inspector.mjs';

// Two different stations. Both names and station class are deliberately
// insufficient to identify the station that was clicked.
const station=f=>f.source==='stations';
const prior=(a,b)=>a.rank-b.rank;
const point=(id,rank,distance,markerDistance)=>({id,rank,distance,source:'stations',
  layer:{type:'circle'},markerDistance});
const title={id:'node/7',rank:2,distance:70,source:'stations',layer:{type:'symbol'}};
const first=(...hits)=>orderFlatHits(hits,prior,station)[0];
test('painted station title beats a neighbouring tolerance-only station, not a direct hit',()=>{
  for(const rank of [0,2,4]){
    const near=point('way/7',rank,4.4);
    assert.equal(first(near,title),title);
    assert.equal(first(title,near),title);
    const actual=point('relation/35',rank,1.2,1.2);
    assert.equal(first(near,title,actual),actual);
    assert.equal(first(near,actual,title),actual);
    assert.equal(first(near),near);
  }
});
test('an exact station pick does not override other source priorities or reorder the input',()=>{
  const high={id:1,source:'signals',layer:{type:'circle'},rank:-1,distance:3};
  const hits=[point('node/12',0,2,2),title,high],before=[...hits];
  assert.equal(first(...hits),high);
  assert.deepEqual(hits,before);
  assert.equal(first(title),title);
  assert.deepEqual(orderFlatHits([],prior,station),[]);
});
test('two actual station markers prefer the nearest centre before class and preserve both choices',()=>{
  const a=point('node/12',0,1.2,1.2),b=point('way/12',3,.1,.1);
  const result=orderFlatHits([a,b,title],prior,station);
  assert.equal(result[0],b);
  assert.deepEqual(new Set(result),new Set([a,b,title]));
});
test('station hit disks use the painted frame including hollow centres, not a stale style width',()=>{
  const layer={id:'station-stations-dots',source:'stations',type:'circle','source-layer':'stop',
    paint:{'circle-radius':5,'circle-opacity':0,'circle-stroke-width':1,'circle-stroke-color':'#abc'}};
  const query=compileFlatVectorQuery([layer]);
  const vector=flatVectorTile(vtPbf.fromGeojsonVt({stop:{features:[
    {id:8,type:1,tags:{id:'way-8'},geometry:[[2048,2048]]}
  ]}},{version:2,extent:4096}));
  const frame=new Map([['stations',[{tile:{z:1,x:0,y:0},vector}]]]);
  const camera=flatCamera({center:[-90,66.51326044311186],zoom:0,width:256,height:256});
  function read(dx,r){
    const sizes=new Map([[layer.id,{'circle-radius':r,'circle-stroke-width':.6,'circle-stroke-opacity':.88}]]);
    return query(camera,[128+dx,128],frame,undefined,camera.zoom,sizes)[0];
  }
  assert.ok(read(0,.95).markerDistance<1e-9);
  assert.equal(read(1.5,.95).markerDistance,1.5);
  assert.equal(read(1.625,.95).markerDistance,undefined);
  assert.equal(read(4.375,.95).markerDistance,undefined);
  assert.equal(read(4.375,4).markerDistance,4.375);
  assert.equal(read(9,.95),undefined);
  assert.equal(read(5.5,.95).markerDistance,undefined);
});
