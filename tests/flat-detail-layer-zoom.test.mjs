import assert from 'node:assert/strict';
import test from 'node:test';
import {flatCamera} from '../styles/flat-camera.mjs';
import {compileFlatFrame} from '../styles/flat-frame.mjs';
import {compileFlatVectorQuery} from '../styles/flat-vector-query.mjs';
import {flatVectorTile} from '../styles/flat-vector.mjs';
import {compileFlatTextLabel,flatLabelCandidates} from "../styles/flat-labels.mjs";
import {stationLayers} from "../scripts/style/layers/stations.mjs";
import {flatVectorFixture} from './fixtures/flat-vector.mjs';

test('detail changes frame visibility and picking together without changing the ground camera',()=>{
  const camera=flatCamera({center:[-90,66.51326044311186],zoom:0,width:256,height:256});
  const tile={z:1,x:0,y:0}, vector=flatVectorTile(flatVectorFixture());
  const source=new Map([['v',[{tile,vector}]]]);
  const low={id:'overview',type:'circle',source:'v','source-layer':'station',maxzoom:1,
    paint:{'circle-radius':4,'circle-color':'green'}};
  const high={id:'detail',type:'circle',source:'v','source-layer':'station',minzoom:1,maxzoom:2,
    paint:{'circle-radius':4,'circle-color':'blue'}};
  const hidden={...high,id:'hidden',layout:{visibility:'none'}};
  const query=compileFlatVectorQuery([low,high,hidden]), draw=compileFlatFrame([low,high,hidden]);
  const ctx={globalAlpha:1,save(){},restore(){},clearRect(){},beginPath(){},moveTo(){},lineTo(){},
    closePath(){},clip(){},arc(){},fill(){},stroke(){},setLineDash(){}};
  const point=[128,156];
  for(const [styleZoom, expected] of [[0,['overview']],[.99,['overview']],[1,['detail']],[1.7,['detail']],[2,[]],[0,['overview']]]){
    assert.deepEqual([...draw(ctx,camera,source,{styleZoom}).layerDraws].filter(([,n])=>n>0).map(([id])=>id), expected);
    assert.deepEqual(query(camera,point,source,undefined,styleZoom).map(f=>f.layer.id),expected);
    assert.equal(camera.zoom,0);
  }
});

test('the z7 handoff admits the same curated station through the provider without magnifying its paint',()=>{
  const camera={...flatCamera({center:[-90,66.51326044311186],zoom:0,width:256,height:256}),zoom:6.3};
  const tile={z:1,x:0,y:0};
  const [sample]=flatVectorTile(flatVectorFixture()).layer('station');
  const feature={...sample,properties:{...sample.properties,feature:'station',station_size:'normal',tier:6}};
  const {dots,names}=stationLayers(['literal',false],['literal',false]);
  const major={...dots.find(layer=>layer.id==='station-major-dots'),'source-layer':'curated-stations'};
  const provider=dots.find(layer=>layer.id==='station-stationMed-dots');
  const name=names.find(layer=>layer.id==='station-stationMed-normal-names');
  const source=new Map([['stationMajor',[{tile,vector:{layer:()=>[feature]}}]],
    ['stationMed',[{tile,vector:{layer:()=>[feature]}}]]]);
  const radii=[];
  const ctx={globalAlpha:1,save(){},restore(){},clearRect(){},beginPath(){},moveTo(){},lineTo(){},
    closePath(){},clip(){},arc(x,y,r){radii.push(r);},fill(){},stroke(){},setLineDash(){}};
  const query=compileFlatVectorQuery([major,provider]),draw=compileFlatFrame([major,provider]);
  const visible=styleZoom=>[...draw(ctx,camera,source,{styleZoom}).layerDraws].filter(([,n])=>n>0).map(([id])=>id);
  assert.deepEqual(visible(6.3),[major.id]);
  assert.deepEqual(visible(7.3),[provider.id]);
  assert.equal(radii.length,4);
  assert.deepEqual(radii.slice(0,2),radii.slice(2),'the detail switch must not grow the marker');
  assert.deepEqual(query(camera,[128,156],source,undefined,7.3).map(f=>f.layer.id),[provider.id]);
  const label=compileFlatTextLabel(name);
  const candidates=styleZoom=>flatLabelCandidates(label,[feature],tile,camera,{zoom:camera.zoom},()=>({}),{zoom:styleZoom});
  assert.deepEqual(candidates(6.3),[]);
  const [placed]=candidates(7.3);
  assert.equal(placed?.label,'Fixture Station');
  assert.equal(placed.size,label.resolve({zoom:6.3},feature,tile,{}, {zoom:7.3}).size);
  assert.notEqual(placed.size,label.resolve({zoom:7.3},feature,tile).size,'the detail switch must not grow the label');
});
