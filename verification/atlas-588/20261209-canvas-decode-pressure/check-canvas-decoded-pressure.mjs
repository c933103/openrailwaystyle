import assert from 'node:assert/strict';
import {VectorTileFeature} from '@mapbox/vector-tile';
import vtpbf from 'vt-pbf';
import {compileFlatFrame} from '../../../styles/flat-frame.mjs';
import {createFlatVectorLayerCache,flatVectorTile} from '../../../styles/flat-vector.mjs';

const nativeLoad = VectorTileFeature.prototype.loadGeometry;
let decodes=0,strokes=0;
VectorTileFeature.prototype.loadGeometry=function(...args){decodes++;return nativeLoad.apply(this,args);};
const draw=compileFlatFrame([1,2].map(i=>({id:'rail-'+i,type:'line',source:'tracks','source-layer':'railway_line_high',
  paint:{'line-color':'#2356b6','line-width':i,'line-opacity':1}})));
const context={globalAlpha:1,save(){},restore(){},clearRect(){},beginPath(){},moveTo(){},lineTo(){},closePath(){},clip(){},
  setLineDash(){},stroke(){strokes++;}};
const camera={width:1024,height:720,zoom:16,tileTransform:tile=>[512,0,0,512,(tile.x-32768)*512,0]};
function encode(n,base){
 return vtpbf.fromGeojsonVt({railway_line_high:{features:Array.from({length:n},(_,i)=>({
  id:base+i,type:2,tags:{osm_id:base+i,railway:'rail',state:'present',usage:'main',ref:'Probe '+(base+i)},
  geometry:[Array.from({length:10},(_,k)=>[100+12*k+i%400,150+2*(i%1400)+(k%2)*11])]
 }))}},{version:2});
}
function scenario({count,tileCount},budget){
 const cache=createFlatVectorLayerCache(budget);
 const payloads=Array.from({length:tileCount},(_,i)=>encode(count,(i+1)*10000));
 const tiles=payloads.map((p,i)=>({tile:{z:16,x:32768+i,y:32768},vector:flatVectorTile(p,cache)}));
 const frames=Array.from({length:5},(_,f)=>{
  decodes=strokes=0;
  const snap=draw(context,{...camera,tileTransform:t=>[512,0,0,512,(t.x-32768)*512-f,0]},new Map([['tracks',tiles]]));
  assert.deepEqual([...snap.layerDraws.values()],[count*tileCount,count*tileCount]);
  return {decodes,strokes};
 });
 return {count,tileCount,bytes:payloads.map(p=>p.byteLength),frames};
}
try{
 const results={smallPair:scenario({count:200,tileCount:2}),highSingle:scenario({count:1300,tileCount:1}),
  highPair:scenario({count:1300,tileCount:2}),highPairDiagnosticExtraBudget:scenario({count:1300,tileCount:2},131072)};
 assert.deepEqual(results.smallPair.frames.map(x=>x.decodes),[400,0,0,0,0]);
 assert.deepEqual(results.highSingle.frames.map(x=>x.decodes),[1300,0,0,0,0]);
 assert.deepEqual(results.highPair.frames.map(x=>x.decodes),[2600,2600,2600,2600,2600]);
 assert.deepEqual(results.highPairDiagnosticExtraBudget.frames.map(x=>x.decodes),[2600,0,0,0,0]);
 console.log(JSON.stringify(results,null,2));
}finally{VectorTileFeature.prototype.loadGeometry=nativeLoad;}
