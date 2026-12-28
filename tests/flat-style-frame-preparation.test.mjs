import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {compileFlatGeometryStyle,flatGeometryOrder} from '../styles/flat-style.mjs';
const tile={z:4,x:8,y:7};
const features=[{id:41,type:2,extent:4096,properties:{kind:'rail', speed:100, style:3,gauge:1435,gaugeint0:1435},paths:[[{x:8,y:10},{x:1100,y:2048}]]},
 {id:42,type:2,extent:4096,properties:{kind:'rail',speed:200,style:5,gauge:1067,gaugeint0:1067},paths:[[{x:20,y:10},{x:2100,y:3000}]]},
 {id:43,type:2,extent:4096,properties:{kind:'tram',speed:50,style:1},paths:[[{x:8,y:10},{x:30,y:100}]]}];
const layer={id:'mixed',type:'line',source:'test','source-layer':'routes',
 filter:['all',['==',['get','kind'],'rail'],['>=',['zoom'],4]],
 paint:{'line-color':['case',['boolean',['feature-state','selected'],false],'#f00','#05f'],
 'line-width':['interpolate',['linear'],['zoom'],0,['number',['get','style'],1],10,['*',['number',['get','style'],1],2]],
 'line-opacity':['interpolate',['linear'],['zoom'],0,.2,10,1],'line-dasharray':[2,1],
 'line-gap-width':['case',['>', ['get','speed'],150],1,0]},layout:{'line-sort-key':['get','speed'],'line-cap':'square','line-join':'round'}};
test('prepare preserves filter zoom, camera zoom, per-feature state, widths, dash, sorting and independent returned paint',()=>{
 const style=compileFlatGeometryStyle(layer), global={zoom:2.5},filterGlobal={zoom:6};
 const prepared=style.prepare(global,tile,filterGlobal);
 for(const f of flatGeometryOrder(style,features,global,tile)){
  for(const state of [{selected:true},{selected:false},{}]){
   assert.deepEqual(prepared(f,state),style.resolve(global,f,state,tile,filterGlobal));
  }
 }
 const first=prepared(features[0],{selected:true});first.width=123;first.dashPixels[0]=999;
 assert.deepEqual(prepared(features[0],{selected:true}),style.resolve(global,features[0],{selected:true},tile,filterGlobal));
 assert.equal(style.prepare(global,tile,{zoom:3})(features[0],{}),null);
 assert.notEqual(style.prepare({zoom:9},tile,filterGlobal)(features[0],{}).width,prepared(features[0],{}).width);
});
test('current layer paints match the ordinary exact resolver across source type, zoom, viewport tile and state combinations',()=>{
 const data=JSON.parse(readFileSync(new URL('../styles/world.style.json',import.meta.url)));
 let compared=0,accepted=0;
 const railProperties=[{}, {feature:'rail',railway:'rail',state:'present',gauge:'1435',gaugeint0:1435,maxspeed:120,usage:'main',tracks:2,highspeed_tag:'yes',classification:'main',name:'Rail'}, {feature:'subway',railway:'subway',state:'present',gauge:'1067',gaugeint0:1067,classification:'branch',name:'Metro'}, {feature:'station',railway:'station',name:'Central',state:'present',id:'station-1'}, {feature:'tram',railway:'tram',state:'present',classification:'branch',maxspeed:60,name:'Tram'}]
 for(const layer of data.layers.filter(x=>['line','fill','circle'].includes(x.type)&&x['source-layer']!=null)){
  const style=compileFlatGeometryStyle(layer);
  for(const zoom of [0,2.2,8.5,13,17.25])for(const canonical of [{z:2,x:1,y:1},{z:2,x:2,y:1}]){
   const global={zoom},fg={zoom:zoom+0.4},prepare=style.prepare(global,canonical,fg);
   for(let i=0;i<railProperties.length;i++){
    const f={id:i,type:layer.type==='circle'?1:layer.type==='line'?2:3,extent:4096,properties:railProperties[i],paths:[[{x:10,y:10},{x:100,y:100},{x:200,y:10},{x:10,y:10}]]};
    const state={selected:i%2===0,hover:i%2===1};
    const expected=style.resolve(global,f,state,canonical,fg);
    assert.deepEqual(prepare(f,state),expected,layer.id+' zoom '+zoom);
    compared++; if(expected)accepted++;
   }
  }
 }
 assert.ok(compared>=10000&&accepted>0,{compared,accepted});console.log('layer paint comparisons',compared,'accepted',accepted);
});
test('recompiling a revised style does not retain cached paint from an earlier frame or a previous tile',()=>{
 const s=compileFlatGeometryStyle(layer);
 const a=s.prepare({zoom:5},tile,{zoom:6});const b=s.prepare({zoom:7},{z:4,x:9,y:7},{zoom:7});
 assert.notEqual(a(features[0],{}).width,b(features[0],{}).width);
 const s2=compileFlatGeometryStyle({...layer,paint:{...layer.paint,'line-color':'#fff'}});
 assert.equal(s2.prepare({zoom:5},tile,{zoom:5})(features[0],{}).color,'rgba(255,255,255,1)');
 assert.notEqual(a(features[0],{}).color,s2.prepare({zoom:5},tile,{zoom:5})(features[0],{}).color);
});
