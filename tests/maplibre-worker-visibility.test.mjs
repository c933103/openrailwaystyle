import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {webcrypto} from 'node:crypto';
import {featureFilter,groupByLayout} from '@maplibre/maplibre-gl-style-spec';
import {backportMapLibre524} from '../styles/map-controls.mjs';
import {restoreAtlas9} from './fixtures/maplibre-historical.mjs';

const npmBytes=await readFile(new URL('../node_modules/maplibre-gl/dist/maplibre-gl.js',import.meta.url));
const current=await backportMapLibre524(npmBytes,webcrypto.subtle);
function indexFromDistribution(bytes) {
  // Exercise the actual compiled worker index, with a witnessed factory
  // instead of the surrounding renderer. Grouping/filtering are real.
  const text=Buffer.from(bytes).toString('utf8');
  const anchor='update(t,i,s){for(const i of t){this._layerConfigs';
  assert.equal(text.split(anchor).length,2);
  const update=text.indexOf(anchor);
  const start=text.lastIndexOf('class t{',update);
  const end=text.indexOf('class i{constructor(t){const i={},s=[];',update);
  assert.ok(start>=0&&end>update);
  const constructed=[];
  const Index=runInNewContext('('+text.slice(start,end)+')',{e:{
    bT:(config,state)=>{
      constructed.push([config.id,config.filter,state]);
      return {id:config.id,filter:config.filter,source:config.source,sourceLayer:config['source-layer'],
        isHidden:()=>config.layout?.visibility==='none'};
    },
    ah:featureFilter,cJ:groupByLayout,ag:'_geojsonTileLayer',
  }});
  return {Index,constructed};
}
const config=(id,value,visibility='visible')=>({
  id,type:'line',source:'rail','source-layer':'track',layout:{visibility},
  filter:['==',['get','class'],value],
});

test('packaged worker defers hidden filter construction, then compiles the edited definition on reveal',()=>{
  const hidden=config('optional',1,'none'), peer=config('peer',2);
  const prior=indexFromDistribution(restoreAtlas9(current));
  new prior.Index([hidden,peer],{});
  assert.deepEqual(prior.constructed.map(x=>x[0]),['optional','peer'],'the previous distribution eagerly compiles hidden layers');
  const {Index,constructed}=indexFromDistribution(current);
  const state={phase:'latest'};
  const instance=new Index([hidden,peer],{});
  assert.deepEqual(constructed.map(x=>x[0]),['peer']);
  assert.equal(instance.familiesBySource.rail.track.flat().length,1);
  instance.update([config('optional',3,'none')],[],state);
  assert.deepEqual(constructed.map(x=>x[0]),['peer']);
  instance.update([config('optional',3)],[],state);
  assert.deepEqual(constructed.at(-1),['optional',['==',['get','class'],3],state]);
  const revealed=instance.familiesBySource.rail.track.flat().find(x=>x.id==='optional');
  assert.equal(revealed._featureFilter.filter({zoom:12},{type:2,properties:{class:3}}),true);
  assert.equal(revealed._featureFilter.filter({zoom:12},{type:2,properties:{class:1}}),false);
  instance.update([],['optional'],state);
  assert.equal(instance.familiesBySource.rail.track.flat().some(layer=>layer.id==='optional'),false);
  instance.replace([config('optional',4,'none'),peer],state);
  assert.equal(instance.familiesBySource.rail.track.flat().length,1);
  assert.equal(constructed.filter(x=>x[0]==='optional').length,1);
});
