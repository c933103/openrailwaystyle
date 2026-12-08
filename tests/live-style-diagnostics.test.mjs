import assert from 'node:assert/strict';
import test from 'node:test';
import * as statusUI from '../styles/status-ui.mjs';

function runtime(layers) {
  const byId=new Map(layers.map(layer=>[layer.id,layer]));
  const visible=new Map(layers.map(layer=>[layer.id,'hidden' in layer && layer.hidden?'none':'visible']));
  const reads=[],writes=[];
  return {byId,visible,reads,writes,map:{
    getStyle(){throw new Error('hot path serialized the full style')},
    getLayersOrder:()=>[...byId.keys()],
    getLayer:id=>{reads.push(id);return byId.get(id)},
    getLayoutProperty:id=>visible.get(id),
    setLayoutProperty:(id,property,value)=>{assert.equal(property,'visibility');visible.set(id,value);writes.push([id,value])},
    getZoom:()=>10,
    isSourceLoaded:()=>true
  }};
}
test('status uses live track metadata and reflects a later visibility change',()=>{
  const {map,visible,byId,reads}=runtime([{id:'infrastructure-tracks',type:'line',minzoom:8,maxzoom:19}]);
  map.queryRenderedFeatures=()=>[{source:'openmaptiles',layer:{id:'rail-basemap-reference'},properties:{subclass:'rail'}}];
  const cls=new Set(), status={classList:{add:x=>cls.add(x),remove:x=>cls.delete(x),contains:x=>cls.has(x)},dataset:{}};
  const c={map,status,ready:true,settings:{mode:'infrastructure'},errors:new Map(),sourceFailureStates:new Map(),applyRailReferenceState(){},applyStationFallbackState(){}};
  statusUI.updateMapStatus(c);
  assert.match(status.textContent,/Only basemap railway reference/);
  visible.set('infrastructure-tracks','none');
  statusUI.updateMapStatus(c);
  assert.match(status.textContent,/Explore the rail network/);
  visible.set('infrastructure-tracks','visible');
  byId.get('infrastructure-tracks').minzoom=11;
  statusUI.updateMapStatus(c);
  assert.match(status.textContent,/Explore the rail network/);
  byId.delete('infrastructure-tracks');
  statusUI.updateMapStatus(c);
  assert.match(status.textContent,/Explore the rail network/);
  assert.deepEqual(reads,Array(4).fill('infrastructure-tracks'));
});
test('rail fallback uses only matching live layers and keeps theme and background rules',()=>{
  const track={id:'infrastructure-tracks',type:'line',source:'railway'};
  const level={id:'rail-reference-demo',type:'line',source:'railReference',hidden:true};
  const bm={id:'rail-basemap-reference',type:'line',source:'openmaptiles',hidden:true};
  const {map,byId,reads,writes,visible}=runtime([track,level,bm]);
  statusUI.reconcileRailReference(map,{mode:'infrastructure',background:'map'},true);
  assert.deepEqual(writes,[[level.id,'visible'],[bm.id,'visible']]);
  assert.deepEqual(reads,[level.id,bm.id]);
  statusUI.reconcileRailReference(map,{mode:'infrastructure',background:'map'},true);
  assert.equal(writes.length,2,'unchanged visibility is not rewritten');
  statusUI.reconcileRailReference(map,{mode:'infrastructure',background:'hybrid'},true);
  assert.equal(visible.get(level.id),'visible');
  assert.equal(visible.get(bm.id),'none','hybrid suppresses basemap-dependent reference');
  byId.delete(level.id);
  const next={id:'rail-reference-new-style',type:'line',source:'railReference'};
  byId.set(next.id,next);visible.set(next.id,'none');
  statusUI.reconcileRailReference(map,{mode:'infrastructure',background:'map'},true);
  assert.equal(visible.get(next.id),'visible','new live style has not inherited a stale layer list');
  statusUI.reconcileRailReference(map,{mode:'infrastructure',background:'map'},false);
  assert.equal(visible.get(next.id),'none','provider recovery still hides the fallback');
  assert.equal(visible.get(bm.id),'none');
  assert.equal(visible.get(track.id),'visible');
});
test('live matching resolves only the selected station layers and skips a missing ID',()=>{
  const {map,reads}=runtime([{id:'station-merged',type:'circle'},{id:'railway',type:'line'}]);
  map.getLayersOrder=()=>['railway','station-missing','station-merged'];
  assert.deepEqual([...statusUI.liveLayersMatching(map,id=>id.startsWith('station-'))].map(x=>x.id),['station-merged']);
  assert.deepEqual(reads,['station-missing','station-merged']);
});
