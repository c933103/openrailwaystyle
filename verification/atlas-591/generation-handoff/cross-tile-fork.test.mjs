import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {test} from 'node:test';

const src=readFileSync('styles/vendor/maplibre-gl-5.24.0-atlas.10.js','utf8');
assert.equal(createHash('sha256').update(src).digest('hex'),'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86');
const start=src.indexOf('const St=512/t.a6/2;');
const end=src.indexOf('var Lt=',start);
assert.ok(start>0&&end-start>3000&&end-start<6000);
const Native=new Function('t',src.slice(start,end)+';return At')({
 a6:8192, aR:class {constructor(){throw Error('fixture does not cover the spatial tree');}}
});
const copyObject=(x)=>Object.assign(Object.create(Object.getPrototypeOf(x)),x);
const mapValues=(obj,f)=>Object.fromEntries(Object.entries(obj).map(([k,v])=>[k,f(v)]));
function fork(previous,{copyTileEntries}){
 const fork=copyObject(previous);
 fork.layerIndexes={...previous.layerIndexes};
 fork.crossTileIDs=copyObject(previous.crossTileIDs);
 const copied=new Set;
 fork.addLayer=function(layer,...args){
   const old=this.layerIndexes[layer.id];
   if(old&&!copied.has(layer.id)){
     const slot=copyObject(old);
     slot.indexes=mapValues(old.indexes,row=>mapValues(row,copyTileEntries?copyObject:x=>x));
     slot.usedCrossTileIDs=mapValues(old.usedCrossTileIDs,row=>({...row}));
     this.layerIndexes[layer.id]=slot;
   }
   copied.add(layer.id);
   return Native.prototype.addLayer.call(this,layer,...args);
 };
 return fork;
}
const layer={id:'station-text'}, z=7;
function t(wrap=0, x=3){
 const canonical={x,y:4,z};
 return {canonical,overscaledZ:z,wrap,key:`${z}/${wrap}/${x}/4`,
   unwrapTo:w=>t(w,x),scaledTo:()=>t(wrap,x)};
}
function tile(key,id=t()){
 const symbol={key,anchorX:20,anchorY:20,crossTileID:0};
 const bucket={layerIds:[layer.id],symbolInstances:{length:1,get:()=>symbol}};
 return {symbol,bucket,tileID:id,getBucket:()=>bucket};
}
function current(){
 const index=new Native, old=tile(11);
 assert.ok(index.addLayer(layer,[old],0));
 const layerIndex=index.layerIndexes[layer.id];
 return {index,old,layerIndex,entry:layerIndex.indexes[z][old.tileID.key]};
}
test('shared native index publishes a replaced bucket before rendering or placement commits',()=>{
 const {index,old,layerIndex,entry}=current();
 const replacement=tile(12);
 index.addLayer(layer,[replacement],0);
 assert.notEqual(layerIndex.indexes[z][old.tileID.key],entry);
 assert.equal(layerIndex.usedCrossTileIDs[z][old.symbol.crossTileID],undefined);
 assert.ok(layerIndex.usedCrossTileIDs[z][replacement.symbol.crossTileID]);
});
test('a sparse container copy alone still mutates committed tile-entry coordinates at world wrap',()=>{
 const {index,old,entry}=current();
 const candidate=fork(index,{copyTileEntries:false});
 candidate.addLayer(layer,[tile(12,t(1))],360);
 assert.equal(entry.tileID.wrap,1);
 assert.notEqual(entry.tileID.key,old.tileID.key);
});
test('forked mutable entries isolate wrap and preserve drawable lookup under the old key',()=>{
 const {index,old,layerIndex,entry}=current();
 const candidate=fork(index,{copyTileEntries:true});
 const replacement=tile(11,t(1));
 candidate.addLayer(layer,[replacement],360);
 assert.equal(entry.tileID.wrap,0);
 assert.equal(layerIndex.indexes[z][old.tileID.key],entry);
 assert.equal(layerIndex.usedCrossTileIDs[z][old.symbol.crossTileID],true);
 assert.equal(candidate.layerIndexes[layer.id].indexes[z][replacement.tileID.key].tileID.wrap,1);
 assert.equal(candidate.layerIndexes[layer.id].indexes[z][old.tileID.key],undefined);
 assert.equal(candidate.layerIndexes[layer.id].lng,360);
 assert.equal(layerIndex.lng,0);
 assert.equal(replacement.symbol.crossTileID,old.symbol.crossTileID,'native same-anchor continuity');
});
test('copying indexes cannot protect a committed symbol object reindexed at an unmatched tile',()=>{
 const {index,old}=current();
 const candidate=fork(index,{copyTileEntries:true});
 const carry=old.symbol.crossTileID;
 candidate.addLayer(layer,[{...old,tileID:t(0,5)}],0);
 assert.notEqual(old.symbol.crossTileID,carry,'native path rewrites the very same live symbol');
 assert.equal(index.layerIndexes[layer.id].usedCrossTileIDs[z][carry],true);
});
