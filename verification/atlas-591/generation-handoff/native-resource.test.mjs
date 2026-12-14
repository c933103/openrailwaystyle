import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {StagedSymbolSlot} from './handoff-contract.mjs';

const src=readFileSync(process.argv[2]??'styles/vendor/maplibre-gl-5.24.0-atlas.10.js','utf8');
assert.equal(createHash('sha256').update(src).digest('hex'),'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86');
const from=src.indexOf('loadVectorData(e,i,o){'), to=src.indexOf('upload(e){',from);
assert.ok(from>0&&to-from<2500&&to>from);
const native=src.slice(from,to);
// Use the pinned released native tile methods with explicit fake GPU handles;
// this is a disposal test, not proof that the staged representation paints.
const tileClass=new Function('t',`return class { ${native} hasData(){return this.state==='loaded';} }`)({af:class {},ae:class {}});
const layer={id:'station',queryRadius:()=>0};
const renderer={style:{getLayer:id=>id===layer.id?layer:null}};
function make(name){
 const tile=new tileClass();
 const handles={bucket:0,glyph:0};
 const bucket={layerIds:['station'],name,destroy:()=>handles.bucket++};
 tile.loadVectorData({buckets:[bucket],featureIndex:{name}},renderer,false);
 tile.glyphAtlasTexture={destroy:()=>handles.glyph++};
 return {tile,handles,bucket};
}
test('pinned native same-tile reload destroys both drawable resources while old query object survives',()=>{
 const {tile,handles}=make('old');
 const retainedQuery=tile.latestFeatureIndex;
 const b=make('new');
 assert.deepEqual(handles,{bucket:0,glyph:0});
 tile.loadVectorData({buckets:[b.bucket],featureIndex:{name:'new'}},renderer,false);
 assert.deepEqual(handles,{bucket:1,glyph:1});
 assert.equal(tile.getBucket(layer),b.bucket);
 assert.equal(retainedQuery.name,'old');
});
test('independent staged tile survives repeated worker results without retiring the active resources',()=>{
 const a=make('committed'),b=make('intermediate'),c=make('latest'),d=make('late');
 const slot=new StagedSymbolSlot(a.tile);
 assert.equal(slot.stage(3,b.tile),true);
 assert.equal(slot.settle(3,'needs-staged-handoff'),false);
 assert.equal(slot.stage(4,c.tile),true);
 assert.equal(slot.stage(2,d.tile),false);
 assert.equal(slot.settle(3,'publish-atomically'),false);
 assert.equal(slot.current,a.tile);
 assert.deepEqual(a.handles,{bucket:0,glyph:0});
 assert.deepEqual(b.handles,{bucket:1,glyph:1});
 assert.deepEqual(d.handles,{bucket:1,glyph:1});
 assert.equal(slot.settle(4,'publish-atomically'),true);
 assert.equal(slot.current,c.tile);
 assert.deepEqual(a.handles,{bucket:1,glyph:1});
 assert.deepEqual(c.handles,{bucket:0,glyph:0});
 slot.dispose();
 assert.deepEqual(c.handles,{bucket:1,glyph:1});
});
test('completed exclusion publishes the rest of the replacement tile',()=>{
 const a=make('old'), b=make('new');
 const slot=new StagedSymbolSlot(a.tile);
 assert.throws(()=>slot.stage(3,a.tile),TypeError);
 slot.stage(3,b.tile);
 assert.throws(()=>slot.stage(4,b.tile),TypeError);
 assert.equal(slot.settle(3,'publish-no-label'),true);
 assert.equal(slot.current.getBucket(layer).name,'new');
 assert.deepEqual(a.handles,{bucket:1,glyph:1});
 slot.dispose();
});
