import assert from 'node:assert/strict';
import {test} from 'node:test';
import {flatCamera} from '../styles/flat-camera.mjs';
import {compileFlatScene} from '../styles/flat-mount.mjs';
import {flatVectorTile} from '../styles/flat-vector.mjs';
import {flatVectorFixture} from './fixtures/flat-vector.mjs';

const camera=flatCamera({center:[-90,66.51326044311186],zoom:0,width:256,height:256});
const frame=new Map([['v',[{tile:{z:1,x:0,y:0},vector:flatVectorTile(flatVectorFixture())}]]]);
const platform={id:'platform-edges',type:'line',source:'v','source-layer':'rail'};
const hits=(scene,zoom=0)=>scene.query(camera,[128,56],frame,undefined,zoom).map(f=>f.layer.id);
function paint(scene,styleZoom=0) {
  const strokes=[];
  const context={globalAlpha:1,save(){},restore(){},clearRect(){},beginPath(){},moveTo(){},lineTo(){},
    closePath(){},clip(){},setLineDash(){},stroke(){strokes.push(this.strokeStyle);}};
  const report=scene.draw(context,camera,frame,{styleZoom});
  return {strokes,unsupported:report.unsupported};
}

test('Canvas painting, picking and platform measurements compile a geometry only once per style',()=>{
  let reads=0;
  const layer={...platform,paint:{get 'line-color'(){reads++;return 'red';},'line-width':5}};
  const scene=compileFlatScene([layer]);
  assert.deepEqual(paint(scene),{strokes:['rgba(255,0,0,1)'],unsupported:[]});
  assert.deepEqual(hits(scene),[layer.id]);
  const feature=frame.get('v')[0].vector.layer('rail')[0];
  assert.equal(scene.platformLayers.get(layer.id).resolve({zoom:0},feature).width,5);
  assert.equal(reads,1);
  // An update can reuse an object with the same id and different contents.
  layer.paint={'line-color':'blue','line-width':3};
  const updated=compileFlatScene([layer]);
  assert.deepEqual(paint(updated).strokes,['rgba(0,0,255,1)']);
  assert.equal(updated.platformLayers.get(layer.id).resolve({zoom:0},feature).width,3);
  layer.filter=['==',['get','railway'],'tram'];
  const filtered=compileFlatScene([layer]);
  assert.deepEqual(paint(filtered).strokes,[]);
  assert.deepEqual(hits(filtered),[]);
  assert.equal(filtered.platformLayers.get(layer.id).resolve({zoom:0},feature),null);
});

test('hidden Canvas layers cost no expression reads and return with a new visibility setting',()=>{
  let reads=0;
  const layer={...platform,layout:{visibility:'none'},minzoom:1,maxzoom:2,
    paint:{get 'line-width'(){reads++;return 5;}}};
  const hidden=compileFlatScene([layer,{type:'background',id:'off',layout:{visibility:'none'},
    get paint(){throw Error('hidden background evaluated');}}]);
  assert.equal(hidden.platformLayers.has(layer.id),true,'platform support remains discoverable');
  assert.deepEqual(hits(hidden,1),[]);
  assert.deepEqual(paint(hidden,1).strokes,[]);
  assert.equal(reads,0);
  layer.layout.visibility='visible';
  const active=compileFlatScene([layer]);
  for(const zoom of [0,1,1.5,2,1]){
    const visible=zoom>=1&&zoom<2;
    assert.deepEqual(hits(active,zoom),visible?[layer.id]:[]);
    assert.equal(paint(active,zoom).strokes.length,visible?1:0);
  }
  assert.equal(reads,1);
});

test('Canvas keeps layer order, reports unsupported layers and honors interaction exclusions',()=>{
  const lower={...platform,id:'lower',paint:{'line-color':'red'}};
  const upper={...platform,id:'upper',paint:{'line-color':'blue'}};
  const layers=[lower,{id:'pattern',type:'background',paint:{'background-pattern':'track'}},upper];
  const scene=compileFlatScene(layers,{include:id=>id!=='upper'});
  assert.deepEqual(paint(scene),{strokes:['rgba(255,0,0,1)','rgba(0,0,255,1)'],unsupported:['pattern']});
  assert.deepEqual(hits(scene),['lower']);
  assert.deepEqual(hits(compileFlatScene(layers)),['upper'],'one hit per feature, from its top layer');
  const both=new Map([...frame,['second',frame.get('v')]]);
  const separate=compileFlatScene([lower,{...upper,source:'second'}]);
  assert.deepEqual(separate.query(camera,[128,56],both).map(f=>f.layer.id),['upper','lower']);
});

test('Canvas picks the visible interior only for interactive vector areas',()=>{
  const energy={id:'energy-detail-areas',type:'fill',source:'v','source-layer':'area',paint:{'fill-color':'red'}};
  const background={...energy,id:'decoration'};
  const pick=(scene,point=[65,100])=>scene.query(camera,point,frame).map(hit=>hit.layer.id);
  const include=id=>id===energy.id;
  const scene=compileFlatScene([energy,background],{include});
  assert.deepEqual(pick(scene),[energy.id]);
  assert.deepEqual(pick(scene,[128,128]),[],'the hole is empty');
  assert.deepEqual(pick(compileFlatScene([energy])),[],'no implicit interactions on arbitrary vector fills');
  assert.deepEqual(pick(compileFlatScene([background],{include})),[]);
  assert.deepEqual(pick(compileFlatScene([{...energy,layout:{visibility:'none'}}],{include})),[]);
  assert.deepEqual(pick(compileFlatScene([{...energy,filter:['==',['get','type'],'absent']}],{include})),[]);
  assert.deepEqual(pick(compileFlatScene([{...energy,paint:{'fill-pattern':'unpainted'}}],{include})),[]);
});
