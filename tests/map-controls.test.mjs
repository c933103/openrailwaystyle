import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {installHiddenTileMaskGuard,installRasterRefreshGuard,rememberAttribution} from '../styles/map-controls.mjs';
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
for(const initial of [undefined,null,'true',false,true])test(`attribution default/restoration: ${initial}`,async()=>{
  const dom=new JSDOM('<details class="maplibregl-ctrl-attrib maplibregl-compact maplibregl-compact-show" open><summary class="maplibregl-ctrl-attrib-button"></summary><div>Credits</div></details>');
  const element=dom.window.document.querySelector('details'),button=element.querySelector('summary'),changes=[];
  const dispose=rememberAttribution(element,{open:initial,changed:value=>changes.push(value)});
  const check=value=>{assert.equal(element.open,value);assert.equal(element.classList.contains('maplibregl-compact-show'),value);assert.equal(button.getAttribute('aria-expanded'),String(value));};
  check(initial===true);assert.deepEqual(changes,[],'initialization must not overwrite the settings cookie');
  button.click();check(initial!==true);assert.deepEqual(changes,[initial!==true]);
  element.classList.remove('maplibregl-compact-show');element.removeAttribute('open');await tick();check(initial!==true);
  assert.deepEqual(changes,[initial!==true],'drag/data/resize events cannot erase a user choice');
  if(initial===true)button.click();
  check(true);button.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));check(false);
  assert.equal(dom.window.document.activeElement,button);
  dispose();element.classList.add('maplibregl-compact-show');await tick();assert.equal(element.classList.contains('maplibregl-compact-show'),true,'observer removed');
  dom.window.close();
});

test('a raster retry keeps textureless failures non-renderable without changing loaded siblings or vector refresh',()=>{
  const calls=[],mutations=[];
  const tileById={
    empty:{state:'errored'},cached:{state:'errored',texture:{}},ready:{state:'loaded',texture:{}},
  };
  const proto={_reloadTile(id,state){calls.push([this.getSource().type,id,state]);}};
  const raster=Object.assign(Object.create(proto),{getSource:()=>({type:'raster'}),getTileByID:id=>tileById[id]});
  const vector=Object.assign(Object.create(proto),{getSource:()=>({type:'vector'}),getTileByID:id=>tileById[id]});
  const raw=function(id,tiles){
    const manager=this.style.tileManagers[id];
    mutations.push(Object.hasOwn(manager,'_reloadTile'));
    for(const tile of tiles)manager._reloadTile(tile,'expired');
    return this;
  };
  const map={refreshTiles:raw,style:{tileManagers:{raster,vector}},
    painter:{transform:{zoom:3},_renderTileClippingMasks(){}}},another={refreshTiles:raw};
  installHiddenTileMaskGuard(map);
  const installed=map.refreshTiles;
  installRasterRefreshGuard(map);
  assert.equal(map.refreshTiles,installed);
  assert.equal(another.refreshTiles,raw);
  assert.equal(map.refreshTiles('raster',['empty','cached','ready']),map);
  assert.equal(map.refreshTiles('vector',['empty']),map);
  assert.deepEqual(calls,[['raster','empty','loading'],['raster','cached','expired'],
    ['raster','ready','expired'],['vector','empty','expired']]);
  assert.deepEqual(mutations,[true,false]);
  assert.equal(Object.hasOwn(raster,'_reloadTile'),false);
  assert.equal(proto._reloadTile,raster._reloadTile);
  const previous=function(){throw new Error('test reload error');};
  raster._reloadTile=previous;
  assert.throws(()=>map.refreshTiles('raster',['empty']),/test reload error/);
  assert.equal(raster._reloadTile,previous);
});
