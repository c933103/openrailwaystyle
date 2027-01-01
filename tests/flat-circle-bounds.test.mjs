import test from 'node:test';
import assert from 'node:assert/strict';
import {drawFlatVectorTile} from '../styles/flat-vector.mjs';

function render(points,paint={},transform=[256,0,0,256,0,0],size=[100,80]){
  const calls=[];
  const ctx={globalAlpha:1, save(){},restore(){},beginPath(){},closePath(){},
    moveTo(){},lineTo(){},clip(){calls.push('clip')},arc(x,y){calls.push([x,y])},
    stroke(){calls.push('stroke')},fill(){calls.push('fill')}};
  const camera={width:size[0],height:size[1],tileTransform:()=>transform};
  const paths=points.map(([x,y])=>[{x,y}]);
  const count=drawFlatVectorTile(ctx,camera,{},draw=>draw({extent:256,type:1,paths},
    {type:'circle',radius:3,color:'#fff',...paint}));
  return {calls,count};
}

test('fully invisible circle features issue no path, clip or draw',()=>{
  for(const p of [[-6,27],[120,20],[20,-8],[22,95]]) {
    assert.deepEqual(render([p]),{calls:[],count:0});
  }
  assert.deepEqual(render([[150,2],[-10,3]],{opacity:0,strokeWidth:2}),{calls:[],count:0});
});

test('retain the outer edge of a ring, not just its centre or fill',()=>{
  for(const p of [[-5.5,12],[105.5,12],[46,-5.5],[19,85.5]]) {
    assert.deepEqual(render([p],{opacity:0,strokeWidth:3}),{calls:['clip',p,'stroke'],count:1});
  }
  assert.equal(render([[103.25,40]]).count,1); // antialias guard
  assert.equal(render([[-30,40],[20,40]]).count,1); // one visible subpath
});

test('compare transformed centres with the current logical viewport',()=>{
  const turn=[0,256,-256,0,200,0];
  assert.deepEqual(render([[32,40]],{},turn),{calls:[],count:0});
  assert.deepEqual(render([[32,40]],{},turn,[180,85]),{calls:['clip',[160,32],'fill'],count:1});
  assert.equal(render([[32,140]],{},turn).count,1);
  assert.equal(render([[32,40]],{},turn,[undefined,undefined]).count,1);
});
