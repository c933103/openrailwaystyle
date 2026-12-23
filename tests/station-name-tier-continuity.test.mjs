import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {featureFilter} from '@maplibre/maplibre-gl-style-spec';
const style=JSON.parse(await readFile(new URL('../styles/world.style.json',import.meta.url)));
const tiers=['mover','light-rail','metro','halt','small','normal','large'];
const labels=style.layers.filter(l=>l.source==='stations'&&/^station-(?:stations|detail)-(?:mover|light-rail|metro|halt|small|normal|large)-names$/.test(l.id));
const props=(feature,station,station_size,state='present')=>({feature,station,station_size,state});
const cases=[
 [props('station','train','large'),'large',8], [props('station','train','normal'),'normal',8],
 [props('station','train','small'),'small',8],[props('station','subway','large'),'metro',8],
 [props('station','light_rail','large'),'light-rail',10],[props('station','monorail','large'),'mover',10],
 [props('station','funicular','normal'),'mover',10],[props('tram_stop','tram','small'),'mover',10],
 [props('halt','train','small'),'halt',11],[props('station','train','large','abandoned'),null,8]
];
test('detail and regional station names retain exactly the same layer and bucket identity',()=>{
 assert.equal(labels.length,tiers.length);
 for(const t of tiers){const l=labels.find(l=>l.id==='station-detail-'+t+'-names');assert.ok(l);assert.equal(l.minzoom,8);assert.equal(l.maxzoom,undefined);assert.equal(l.layout['text-optional'],false);}
});
test('common station layer preserves membership and rank through all thresholds',()=>{
 const zooms=[7.99,8,8.1,9.99,10,10.99,11,11.99,12,12.01,15,22];
 for(const [properties,tier,min] of cases)for(const z of zooms){
   const visible=labels.filter(l=>z>=l.minzoom&&z<(l.maxzoom??24)&&featureFilter(l.filter).filter({zoom:z},{type:1,properties})).map(l=>l.id);
   assert.deepEqual(visible,tier&&z>=min?['station-detail-'+tier+'-names']:[],JSON.stringify({properties,z}));
 }
 const former=style.layers.find(l=>l.id==='station-former-names');assert.equal(former.minzoom,12);
 assert.ok(labels.every(l=>style.layers.indexOf(l)>style.layers.indexOf(former)));
});
