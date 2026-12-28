import test from 'node:test';
import assert from 'node:assert/strict';
import {compileFlatFrame} from '../styles/flat-frame.mjs';
import {compileFlatGeometryStyle,flatGeometryOrder} from '../styles/flat-style.mjs';
import {flatCamera} from '../styles/flat-camera.mjs';

const features=[2,0,1,1].map((rank,id)=>({id,type:2,extent:4096,properties:{rank,id},paths:[[{x:800,y:2048},{x:3200,y:2048}]]}));
const camera=flatCamera({center:[0,0],zoom:0,width:512,height:512});
const raw=(id,sort=['get','rank'],color=['match',['get','id'],0,'#112233',1,'#223344',2,'#334455','#445566'])=>({id,type:'line',source:'r','source-layer':'s',layout:{'line-sort-key':sort},paint:{'line-color':color,'line-width':1}});
const context=order=>({globalAlpha:1,save(){},restore(){},clearRect(){},beginPath(){},moveTo(){},lineTo(){},closePath(){},clip(){},setLineDash(){},stroke(){order.push(this.strokeStyle);}});
const frame=(items)=>new Map([['r',items]]);
function caseFrame(layers) {
 let n=0;
 const compileGeometry=l=>{const g=compileFlatGeometryStyle(l);const ev=g.sort.evaluate.bind(g.sort);g.sort.evaluate=(...a)=>{n++;return ev(...a)};return g;};
 return {paint:compileFlatFrame(layers,{compileGeometry}),count:()=>n};
}
const tile=(z,x,y,worldX=x)=>({z,x,y,worldX});
const item=(t,features)=>({tile:t,vector:{layer:()=>features}});
test('matching order reused in one frame across two layers; ties and paint order preserved',()=>{
 const p=caseFrame([raw('a'),raw('b')]),out=[];p.paint(context(out),camera,frame([item(tile(0,0,0),features)]));
 assert.equal(p.count(),features.length);
 const expected=flatGeometryOrder(compileFlatGeometryStyle(raw('a')),features,{zoom:0},{z:0,x:0,y:0}).map(f=>f.id);
 assert.deepEqual(expected,[1,2,3,0]);
 assert.equal(out.length,8);assert.deepEqual(out.slice(0,4),out.slice(4));
 p.paint(context([]),camera,frame([item(tile(0,0,0),features)]));assert.equal(p.count(),2*features.length,'no cross-frame retention');
});
test('different sort expression does not share even for same source data',()=>{
 const p=caseFrame([raw('a'),raw('b',['-',0,['get','rank']])]),out=[];
 p.paint(context(out),camera,frame([item(tile(0,0,0),features)]));assert.equal(p.count(),2*features.length);assert.notDeepEqual(out.slice(0,4),out.slice(4));
});
test('different decoded arrays and canonical coordinates do not share',()=>{
 const p=caseFrame([raw('a'),raw('b')]);
 const next=new Array(...features);
 p.paint(context([]),camera,frame([item(tile(0,0,0),features),item(tile(0,0,0),next)]));
 assert.equal(p.count(),2*features.length);
 const p2=caseFrame([raw('a'),raw('b')]);
 p2.paint(context([]),flatCamera({center:[0,0],zoom:1,width:1024,height:1024}),frame([item(tile(1,0,0),features),item(tile(1,1,0),features)]));
 assert.equal(p2.count(),2*features.length);
});
test('wrapped copies of same canonical tile share order, but never mutate source',()=>{
 const p=caseFrame([raw('a'),raw('b')]),before=features.map(f=>f.id);
 p.paint(context([]),flatCamera({center:[0,0],zoom:0,width:1024,height:512}),frame([item(tile(0,0,0),features),item(tile(0,0,0,1),features)]));
 assert.equal(p.count(),features.length);assert.deepEqual(features.map(f=>f.id),before);
});
