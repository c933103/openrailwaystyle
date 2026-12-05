import assert from 'node:assert/strict';
import test from 'node:test';
import {flatCamera} from '../styles/flat-camera.mjs';
import {compileFlatFrame} from '../styles/flat-frame.mjs';
import {compileFlatVectorQuery} from '../styles/flat-vector-query.mjs';
import {flatVectorTile} from '../styles/flat-vector.mjs';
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
