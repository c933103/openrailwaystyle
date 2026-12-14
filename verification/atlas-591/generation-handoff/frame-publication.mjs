import assert from 'node:assert/strict';

// Full-app fixture variant only. Bound by live Tile instances, not a timer.
// Exercise the native load/placement/painter boundary without updating the
// shipped vendor. Synchronous full placement is a correctness oracle and a
// cost measurement, not the proposed production scheduling policy.
export function stageUntilPlacement(code) {
  function one(before,after) {
    assert.equal(code.split(before).length,2,before);
    code=code.replace(before,after);
  }

  // The supplier still signals completion. Rendered and source queries use
  // the old tile until the style publishes ready data on the render stack.
  const begin='e.abortController=new AbortController;const o=yield this.actor.sendAsync({type:t,data:i},e.abortController);delete e.abortController,e.unloadVectorData(),e.aborted||e.loadVectorData(o,this.map.painter,"RT"===t);';
  one(begin,`e.abortController=new AbortController;
  const ticket=e.abortController;
  const style=this.map.style;
  const scoped=this.id==='stationMajor'&&"RT"===t&&e.hasData();
  if(scoped){
    style.__atlasStage??=new WeakMap;
    style.__atlasStage.set(e,{ticket});
  }
  const o=yield this.actor.sendAsync({type:t,data:i},ticket);
  if(scoped){
    const slot=style.__atlasStage.get(e);
    if(slot?.ticket!==ticket)return;
    if(e.abortController===ticket)delete e.abortController;
    if(!e.aborted&&this.map.style===style){slot.ready=true;slot.data=o;}
    return;
  }
  delete e.abortController,e.unloadVectorData(),e.aborted||e.loadVectorData(o,this.map.painter,"RT"===t);`);

  // Restore normal invalidation on disposal. WeakMap entries don't hold tiles
  // alive. Old content still follows the existing source/viewport cache rules.
  const unload='unloadTile(e){return t._(this,void 0,void 0,(function*(){e.unloadVectorData(),yield this.actor.sendAsync({type:"RMT",data:{uid:e.uid,type:this.type,source:this.id}});}))}';
  one(unload,unload.replace('e.unloadVectorData(),','this.map.style?.__atlasStage?.delete(e),e.unloadVectorData(),'));

  const entry='_updatePlacement(e,t,i,o,a=!1){let r=!1,s=!1;';
  one(entry,entry+`
  const stagedStart=performance.now(), received=[];
  const stagedManager=this.tileManagers.stationMajor;
  if(this.__atlasStage&&stagedManager)for(const key of stagedManager.getRenderableIds(true)){
    const tile=stagedManager.getTileByID(key), slot=this.__atlasStage.get(tile);
    if(!slot?.ready)continue;
    this.__atlasStage.delete(tile);
    if(!tile.aborted){
      tile.unloadVectorData();
      tile.loadVectorData(slot.data,this.map.painter,true);
      stagedManager._state.initializeTileState(tile,this.map.painter);
      received.push(key);
    }
  }
  // From here through placement, opacity and return to the painter, there is
  // no await. A carried-over sliced pass would break the publication boundary.
  this.__atlasAtomicPublishing=received.length>0;
  if(received.length)a=true;
  `);
  const end='return !this.pauseablePlacement.isDone()||this.placement.hasTransitions(c())}_releaseSymbolFadeTiles()';
  one(end,`
  this.__atlasAtomicPublishing=false;
  if(received.length){
    const rows=(globalThis.__atlasPublicationFrames??=[]);
    if(rows.length<500)rows.push({at:performance.now(),elapsed:performance.now()-stagedStart,
      tiles:received,committed:s,pending:!this.pauseablePlacement.isDone()});
    if(!s||!this.pauseablePlacement.isDone())throw new Error('Staged tile published without native placement');
  }
  `+end);
  return code;
}
