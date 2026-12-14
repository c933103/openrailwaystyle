import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {compileFlatTextLabel as old} from '../styles/flat-labels-original.mjs';
import {compileFlatTextLabel as pilot} from '../styles/flat-labels.mjs';
const base={id:'diagnostic',type:'symbol',source:'fixture','source-layer':'stations'};
const feature=(name)=>({type:1,id:12,extent:4096,properties:{name,kind:'station',prio:5,id:'node-12'},paths:[[{x:1600,y:1700}]]});
const layers=[
 {...base,layout:{'text-field':'{name}','text-font':['Noto Sans Bold'],'text-size':16,'text-offset':[0,1]},paint:{'text-color':'#7122cb','text-halo-color':'#ffffff'}},
 {...base,filter:['==',['get','kind'],'station'],layout:{'text-field':['get','name'],'text-size':['step',['zoom'],10,11,15],'symbol-sort-key':['get','prio'],'text-allow-overlap':true},paint:{'text-opacity':['case',['boolean',['feature-state','selected'],false],1,0.2]}},
 {...base,layout:{'text-field':['coalesce',['get','local'],['get','name']],'text-transform':'uppercase','text-variable-anchor':['left','right'],'text-padding':3}},
 {...base,layout:{'text-field':['get','other']}},
];
const stationStyle=JSON.parse(readFileSync('styles/world.style.json','utf8'));
for(const l of stationStyle.layers)if(/^station-.*-names$/.test(l.id))layers.push(l);
for(const layer of layers)test('matches exact resolver '+layer.id,()=>{
 const control=old(layer), updated=pilot(layer);
 assert.equal(Boolean(control),Boolean(updated));
 if(!control)return;
 for(const name of ['Alpha','ᠤᠯᠠᠭᠠᠨ 散', '香港','', null])
 for(const zoom of [7,10.3,11,16])
 for(const state of [{},{selected:true},{selected:false}])
 for(const fx of [7,11,16]){
  const f=feature(name), globals={zoom}, canonical={z:11,x:1095,y:640};
  assert.deepStrictEqual(updated.resolve(globals,f,canonical,state,{zoom:fx}),
    control.resolve(globals,f,canonical,state,{zoom:fx}));
 }
});
