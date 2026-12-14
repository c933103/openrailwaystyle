import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {test} from 'node:test';

const src=readFileSync(process.env.ATLAS_VENDOR ?? 'styles/vendor/maplibre-gl-5.24.0-atlas.10.js','utf8');
assert.equal(createHash('sha256').update(src).digest('hex'),'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86');
const start=src.indexOf('const St=512/t.a6/2;');
const end=src.indexOf('var Lt=',start);
assert.ok(start>0&&end-start>3000&&end-start<6000);
const Native=new Function('t',src.slice(start,end)+';return At')({
 a6:8192, aR:class {constructor(){throw Error('fixture does not cover the spatial tree');}}
});
const segment=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i);assert.ok(i>=0&&j>i);return src.slice(i,j);};
const oneClass=(start)=>{const i=src.indexOf(start),j=src.indexOf('}',i);return src.slice(i,j+2);};
const Symbols=new Function('ds',segment('class oo{','function ao(')+oneClass('class so{')+segment('class Io extends','Io.prototype.bytesPerElement=64')+'Io.prototype.bytesPerElement=64;'+segment('class Oo extends','class Ro extends')+';return $o')(()=>{});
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
 const symbols=new Symbols;
 const values=Array(28).fill(0);values[0]=20;values[1]=20;values[8]=key;symbols.emplaceBack(...values);
 const bucket={layerIds:[layer.id],symbolInstances:symbols};
 return {symbol:symbols.get(0),bucket,tileID:id,getBucket:()=>bucket};
}
function current(){
 const index=new Native, old=tile(11);
 assert.ok(index.addLayer(layer,[old],0));
 const layerIndex=index.layerIndexes[layer.id];
 return {index,old,layerIndex,entry:layerIndex.indexes[z][old.tileID.key]};
}
// Candidate-only model: exact native index and symbol writes, not painter,
// transfer ownership, glyph buffers, or a production integration.
function copyTile(x, id=x.tileID) {
 const a=x.bucket.symbolInstances;
 const array=Symbols.deserialize({arrayBuffer:a.arrayBuffer.slice(0,a.length*a.bytesPerElement),length:a.length});
 const bucket={...x.bucket,symbolInstances:array};
 return {tileID:id,bucket,symbol:array.get(0),getBucket:()=>bucket};
}
function build(base,next,context){
 const index=fork(base.index,{copyTileEntries:true});
 const tiles=process.env.ATLAS_UNSAFE_MODEL==='shared-symbols'?next:next.map(x=>copyTile(x));
 index.addLayer(layer,tiles,context.lng);
 return {base,index,tiles,context};
}
const initial=()=>{const p=current();return {index:p.index,tiles:[p.old]};};
const createPublisher=(state,context)=>({
 state,context,
 commit(c){
   if(process.env.ATLAS_UNSAFE_MODEL!=='last-arrival-wins'&&(c.base!==this.state||c.context!==this.context))return false;
   this.state={index:c.index,tiles:c.tiles};
   return true;
 }
});
const lookup=(s,id)=>s.index.layerIndexes[layer.id].indexes[z][id.key];
test('actual native typed-array backing isolates old symbols even across wrap',()=>{
 const base=initial(),old=base.tiles[0],id=old.symbol.crossTileID;
 const displaced={...old,tileID:t(1,9)};
 const candidate=build(base,[displaced],{lng:360});
 assert.notEqual(candidate.tiles[0].bucket.symbolInstances.arrayBuffer,old.bucket.symbolInstances.arrayBuffer);
 assert.ok(candidate.tiles[0].symbol.crossTileID);
 assert.notEqual(candidate.tiles[0].symbol.crossTileID,id);
 assert.equal(old.symbol.crossTileID,id);
 assert.equal(old.symbol.key,11);
 assert.ok(lookup(base,old.tileID));
 assert.equal(lookup(base,old.tileID).tileID.wrap,0);
});
test('late old-source candidate cannot roll back a newer installed generation',()=>{
 const base=initial(),old=base.tiles[0],v={lng:0};
 const q=createPublisher(base,v);
 const one=build(base,[tile(12)],v);
 const two=build(base,[tile(13)],v);
 // Both forks can allocate the same numerical ID to unrelated labels.
 assert.equal(one.tiles[0].symbol.crossTileID,two.tiles[0].symbol.crossTileID);
 assert.notEqual(one.tiles[0].symbol.key,two.tiles[0].symbol.key);
 assert.ok(q.commit(two));
 assert.equal(q.commit(one),false);
 assert.equal(q.state.tiles[0].symbol.key,13);
 assert.equal(old.symbol.key,11);
 assert.ok(lookup(q.state,old.tileID));
});
test('changed camera, language, style or worker epoch discards an already indexed candidate',()=>{
 for(const field of ['view','language','style','worker']){
   const base=initial(),v={lng:0,view:1,language:1,style:1,worker:1};
   const q=createPublisher(base,v),c=build(base,[tile(14)],v);
   q.context={...v,[field]:2};
   assert.equal(q.commit(c),false,field);
   assert.equal(q.state,base);
   assert.equal(base.tiles[0].symbol.crossTileID,1);
 }
});
test('two independent tile replacements from one base require rebase rather than snapshot overwrite',()=>{
 const base=initial(),v={lng:0};
 const second=tile(14,t(0,4));base.tiles.push(second);base.index.addLayer(layer,base.tiles,0);
 const q=createPublisher(base,v),newA=tile(12),newB=tile(15,t(0,4));
 const a=build(base,[newA,second],v),b=build(base,[base.tiles[0],newB],v);
 assert.ok(q.commit(a));
 assert.equal(q.commit(b),false);
 assert.deepEqual(q.state.tiles.map(x=>x.symbol.key),[12,14]);
 const rebased=build(q.state,[q.state.tiles[0],newB],v);
 assert.equal(q.commit(rebased),true);
 assert.deepEqual(q.state.tiles.map(x=>x.symbol.key),[12,15]);
 assert.notEqual(q.state.tiles[0].symbol.crossTileID,q.state.tiles[1].symbol.crossTileID);
});
test('unchanged symbol across visible wrap keeps its native identity',()=>{
 const base=initial(),c=build(base,[tile(11,t(1))],{lng:360});
 assert.equal(c.tiles[0].symbol.crossTileID,base.tiles[0].symbol.crossTileID);
 assert.notEqual(lookup(base,t()),lookup(c,t(1)));
 assert.equal(lookup(base,t()).tileID.wrap,0);
 assert.equal(lookup(c,t(1)).tileID.wrap,1);
});
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {resolve,promise};};
test('three overlapping completion callbacks produce one current publication even when older ones finish last',async()=>{
 const base=initial(),v={lng:0,worker:0};
 const q=createPublisher(base,v);
 function start(payload){
   const ticket={...v,worker:payload};q.context=ticket;
   const admitted=q.state,ready=deferred();
   return {ready,installed:ready.promise.then(()=>q.commit(build(admitted,[tile(payload)],ticket)))};
 }
 const first=start(21),second=start(22),latest=start(23);
 second.ready.resolve();
 assert.equal(await second.installed,false,'stale before any publication');
 assert.equal(q.state,base);
 latest.ready.resolve();
 assert.equal(await latest.installed,true);
 first.ready.resolve();
 assert.equal(await first.installed,false,'stale after current publication');
 assert.equal(q.state.tiles[0].symbol.key,23);
 assert.equal(base.tiles[0].symbol.key,11);
});
