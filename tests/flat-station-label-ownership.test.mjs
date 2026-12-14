import assert from 'node:assert/strict';
import test from 'node:test';
import {compileFlatFrame} from '../styles/flat-frame.mjs';

const label=(id,source,color,zooms={})=>({
  id,type:'symbol',source,'source-layer':'station',...zooms,
  layout:{'text-field':['get','name'],'text-size':16,'text-allow-overlap':true},
  paint:{'text-color':color},
});

function caseFrame({zoom=6.5,medium='Center',extra=[],low=true}={}){
  const feed=(source,rows)=>[source,[{tile:{x:0,y:0,z:1,worldX:0},vector:{layer:()=>rows.map(([id,name,x,y])=>({
    id,type:1,extent:100,paths:[[{x,y}]],properties:{id,name},
  }))}}]];
  const map=new Map([
    feed('stationLow',low?[['node-7','Center',15,24]]:[]),
    feed('stationMed',medium?[['node-7',medium,42,24], ...extra]:extra),
    feed('stationDetail',[['node-7','Detail',57,24]]),
    feed('places',[['node-7','Center',82,24]]),
  ]);
  const layers=[
    label('station-stationLow-small-names','stationLow','#ff0000',{minzoom:4,maxzoom:7}),
    label('station-stationMed-small-names','stationMed','#0000ff',{minzoom:6,maxzoom:8}),
    label('station-stations-normal-names','stationDetail','#ff00ff',{minzoom:8,maxzoom:12}),
    label('city','places','#008000'),
  ];
  const camera={zoom,width:500,height:350,tileTransform:()=>[500,0,0,350,0,0]};
  const pixelDraws=[],picks=[];
  const context={globalAlpha:1,clearRect(){},save(){},restore(){},strokeText(){},
    fillText(text){pixelDraws.push([text,this.fillStyle]);},measureText(text){return {width:text.length*7};}};
  compileFlatFrame(layers)(context,camera,map,{onSymbol:(group,label)=>picks.push([group.id,label.feature.properties.id,label.label])});
  return {picks,pixelDraws:pixelDraws.map(([text,color])=>[text,color.replace(/\s/g,'')])};
}

test('same typed station present in both provider zoom bands has one painted label and one hit',()=>{
  const {picks,pixelDraws}=caseFrame({medium:'New Center',extra:[['way-7','New Center',65,24]]});
  assert.deepEqual(picks.filter(p=>p[0]!=='city'),[
    ['station-stationMed-small-names','node-7','New Center'],
    ['station-stationMed-small-names','way-7','New Center'],
  ]);
  assert.equal(pixelDraws.filter(([name])=>name==='New Center').length,2);
  assert.equal(pixelDraws.filter(([name])=>name==='Center').length,1,'the independent city is not deduplicated');
});

test('a missing or empty medium label does not claim the low provider identity',()=>{
  assert.deepEqual(caseFrame({medium:''}).picks.map(p=>p[0]),['station-stationLow-small-names','city']);
});

test('zoom thresholds still select the only available label before and after the overlap',()=>{
  const group=zoom=>caseFrame({zoom}).picks.map(p=>p[0]);
  assert.deepEqual(group(5.99),['station-stationLow-small-names','city']);
  assert.deepEqual(group(7),['station-stationMed-small-names','city']);
  assert.deepEqual(group(8),['station-stations-normal-names','city']);
});
