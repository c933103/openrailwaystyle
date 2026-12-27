import assert from 'node:assert/strict';
import test from 'node:test';
import {compileFlatFrame} from '../styles/flat-frame.mjs';
import {localizeTile} from '../styles/tile-labels.mjs';
import {flatVectorTile} from '../styles/flat-vector.mjs';
import encode from 'vt-pbf';

const label=(id,source,color,zooms={})=>({
  id,type:'symbol',source,'source-layer':'station',...zooms,
  layout:{'text-field':['get','name'],'text-size':16,'text-allow-overlap':true},
  paint:{'text-color':color},
});

function caseFrame({zoom=6.5,medium='Center',extra=[],low=true,lowId='node-7',mediumId='node-7'}={}){
  const feed=(source,rows)=>[source,[{tile:{x:0,y:0,z:1,worldX:0},vector:{layer:()=>rows.map(([id,name,x,y])=>({
    id,type:1,extent:100,paths:[[{x,y}]],properties:{id,name},
  }))}}]];
  const map=new Map([
    feed('stationLow',low?[[lowId,'Center',15,24]]:[]),
    feed('stationMed',medium?[[mediumId,medium,42,24], ...extra]:extra),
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


test('real provider cluster suffixes collapse across zoom bands, not across different OSM types',()=>{
  const lowId='node-7-train-train-station', mediumId='node-7-train-station';
  const {picks}=caseFrame({lowId,mediumId,medium:'Updated Center',
    extra:[['way-7-train-station','Updated Center',65,24],['node-70-train-station','Updated Center',78,40]]});
  assert.deepEqual(picks.filter(p=>p[0]!=='city').map(p=>p[1]),[
    mediumId,'way-7-train-station','node-70-train-station']);
  assert.ok(caseFrame({lowId,mediumId,medium:''}).picks.some(p=>p[1]===lowId),'empty medium cannot claim low fallback');
});

test('malformed provider suffixes do not invent a typed station identity',()=>{
  const {picks}=caseFrame({lowId:'node-7broken-train-station',mediumId:'node-7-train-station'});
  assert.ok(picks.some(p=>p[1]==='node-7broken-train-station'));
  assert.ok(picks.some(p=>p[1]==='node-7-train-station'));
});


test('real MVT localization and decoding preserve cluster IDs while Canvas claims the typed object',()=>{
 const source=rows=>{
  const inp=encode.fromGeojsonVt({station:{features:rows.map(([id,name,x,y],i)=>({
   type:1,id:i+1,tags:{id,name},geometry:[[x,y]]
  }))}},{version:2,extent:256});
  const bytes=inp.buffer.slice(inp.byteOffset,inp.byteOffset+inp.byteLength);
  return flatVectorTile(localizeTile(bytes,'local',{z:0,x:0,y:0}));
 };
 const lowId='node-7-train-train-station',medId='node-7-train-station';
 const layers=[label('station-stationLow-small-names','stationLow','#ff0000'),
  label('station-stationMed-normal-names','stationMed','#0000ff')];
 for(const l of layers)l.layout['text-field']=['get','atlas_name'];
 const feeds=new Map([['stationLow',source([[lowId,'Original',32,30]])],
  ['stationMed',source([[medId,'Updated',118,30],['way-7-train-station','Updated',200,30]])]]);
 const sources=new Map([...feeds].map(([id,vector])=>[id,[{tile:{x:0,y:0,z:0,worldX:0},vector}]]));
 assert.deepEqual([...feeds.values()].flatMap(v=>v.layer('station').map(f=>f.properties.id)),[lowId,medId,'way-7-train-station']);
 const hits=[],paintCalls=[],ctx={globalAlpha:1,clearRect(){},save(){},restore(){},strokeText(){},
  fillText(text){paintCalls.push(text)},measureText(text){return {width:text.length*7}}};
 const camera={zoom:6.5,width:500,height:350,tileTransform:()=>[500,0,0,350,0,0]};
 compileFlatFrame(layers)(ctx,camera,sources,{onSymbol:(g,l)=>hits.push(l.feature.properties.id)});
 assert.deepEqual(hits,[medId,'way-7-train-station']);
 assert.deepEqual(paintCalls,['Updated','Updated']);
});
