import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {stageUntilPlacement} from './frame-publication.mjs';

const input=readFileSync('styles/vendor/maplibre-gl-5.24.0-atlas.10.js','utf8');
assert.equal(createHash('sha256').update(input).digest('hex'),
  'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86');
function build(candidate){
  const blob=candidate?stageUntilPlacement(input):input;
  const start=blob.indexOf('_updatePlacement(e,t,i,o,a=!1){');
  const end=blob.indexOf('_releaseSymbolFadeTiles()',start);
  const source=blob.slice(start,end);
  assert.ok(start>0&&end>start);
  class Et {
    constructor(_view,_terrain,_order,force){this.force=force; this.placement={setStale(){}};}
    isDone(){return !!this.done;}
    continuePlacement(_order,_layers,tiles){this.data=Object.values(tiles)[0].map(t=>t.drawable);this.done=this.force;}
    commit(){return {data:this.data,updateLayerOpacities(){},hasTransitions(){return false;}};}
  }
  return new Function('Et','c',`return ({${source}})._updatePlacement`)(Et,()=>0);
}
function observe(candidate){
  const a={tileID:{overscaledZ:1,isLessThan:()=>true},drawable:'old',
    unloadVectorData(){this.drawable=null},loadVectorData(d){this.drawable=d;}};
  const off={tileID:{overscaledZ:1},drawable:'outside'};
  const stages=new WeakMap([[a,{ready:true,data:'new'}],[off,{ready:true,data:'ignored'}]]);
  const mgr={getRenderableIds:()=>['a'],getTileByID:()=>a,_state:{initializeTileState(){}}};
  const old={data:['old'],stillRecent:()=>true,setStale(){},updateLayerOpacities(){},hasTransitions:()=>false};
  const style={tileManagers:{stationMajor:mgr},__atlasStage:stages,_order:['s'],
    _layers:{s:{type:'symbol',source:'stationMajor'}},map:{},
    crossTileSymbolIndex:{addLayer:()=>true,pruneUnusedLayers(){}},
    placement:old,pauseablePlacement:{isDone:()=>false,continuePlacement(){},placement:{setStale(){}}}};
  build(candidate).call(style,{center:{lng:0},zoom:1},false,300,true);
  return {painted:a.drawable,query:style.placement.data,
    activeSlot:stages.has(a),outOfView:off.drawable,outSlot:stages.has(off),publicationActive:style.__atlasAtomicPublishing};
}
test('native style boundary swaps tile and query placement in the same turn',()=>{
  const want={painted:'new',query:['new'],activeSlot:false,outOfView:'outside',outSlot:true,publicationActive:false};
  assert.notDeepEqual(observe(false),want,'old boundary cannot consume staged tile');
  assert.deepEqual(observe(true),want);
});
test('rewriter rejects an upstream shape it did not inspect',()=>{
  assert.throws(()=>stageUntilPlacement(input.replace('_updatePlacement(e,t,i,o,a=!1){','_updatePlacement(e,t,i,o,a=true){')));
});
