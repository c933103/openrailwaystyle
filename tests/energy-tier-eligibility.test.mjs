import test from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {networkTiles,networkShards} from '../scripts/energy-network-tiles.mjs';
import {ENERGY_TIERS} from '../scripts/energy-network-schema.mjs';
import {EnergySpool} from '../scripts/energy-spool.mjs';
import {decodeBundle} from '../styles/tile-bundles.mjs';

test('each energy zoom carries the geometry and fields visible at that zoom, including initially empty parents',t=>{
  const dir=mkdtempSync(join(tmpdir(),'energy-zoom-'));
  const spool=new EnergySpool(join(dir,'all.bin'),{sort:false});
  t.after(()=>{spool.close();rmSync(dir,{recursive:true,force:true});});
  const features=[];
  for (let zoom=5;zoom<=14;zoom++) {
    const coordinates=zoom===7 ? [-77.1,-23.8] : [6.9,51.4];
    const item={type:'Feature',id:'node-'+zoom,geometry:{type:'Point',coordinates},properties:{
      energy_minzoom:zoom,energy_kind:'test',osm_id:String(zoom),name:'Visible at '+zoom}};
    features.push(item);
    spool.add(String(zoom),JSON.stringify(item));
  }
  for (const tier of Object.values(ENERGY_TIERS)) {
    const {minzoom:minZoom,maxzoom:maxZoom}=tier;
    const partitioned=new Map();
    for (const {bundles} of networkShards(spool,join(dir,'tiles.bin'),tier)) {
      for (const body of bundles.values()) for(const [key,tile] of decodeBundle(gunzipSync(body))) {
        assert.ok(!partitioned.has(key));
        partitioned.set(key,Buffer.from(tile));
      }
    }
    const whole=networkTiles({type:'FeatureCollection',features},{minZoom,maxZoom});
    // Independent oracle. Start from the visible source subset at each
    // zoom, keeping the same native maximum so simplification is identical.
    const expected=new Map();
    for(let z=minZoom;z<=maxZoom;z++) {
      const visible=features.filter(f=>f.properties.energy_minzoom<=z);
      const index=geojsonvt({type:'FeatureCollection',features:visible},
        {indexMaxPoints:0,tolerance:2,extent:4096,buffer:64,maxZoom,indexMaxZoom:maxZoom});
      const seen=new Set();
      for(const tile of index.tileCoords.filter(t=>t.z===z)) {
        const {x,y}=tile,key=z+'/'+x+'/'+y;
        const raw=index.getTile(z,x,y);
        if(!raw?.features.length)continue;
        const bytes=Buffer.from(vtpbf.fromGeojsonVt({atlas_energy_network:raw},{version:2}));
        expected.set(key,bytes);
        assert.ok(partitioned.get(key)?.equals(bytes),key);
        const layer=new VectorTile(new Pbf(bytes)).layers.atlas_energy_network;
        for(let i=0;i<layer.length;i++)seen.add(layer.feature(i).properties.osm_id);
      }
      assert.deepEqual(seen,new Set(visible.map(f=>f.properties.osm_id)));
    }
    assert.deepEqual(partitioned,expected);
    assert.deepEqual(whole,expected);
  }
});

test('grid density changes at voltage boundaries without losing lines or overriding traction',async()=>{
  const {energyNetworkGeoJSON}=await import('../scripts/energy-network-data.mjs');
  const rows=[
    [{voltage:'380000'},5],[{voltage:'379999'},6],[{voltage:'220000'},6],
    [{voltage:'219999'},7],[{voltage:'110000;150000'},7],[{voltage:'149999'},8],
    [{voltage:'132000'},8],[{voltage:'110000'},8],[{voltage:'109999'},9],
    [{},9],[{voltage:'110 kV'},9],[{frequency:'16.7',voltage:'110000'},5],
    [{usage:'traction',voltage:'110000'},5],
    [{power:undefined,'construction:power':'line','construction:voltage':'110000'},8],
  ];
  return checkStarts(rows,{power:'line'},energyNetworkGeoJSON);
});

test('pipeline roles control density without dropping local and unclassified pipes',async()=>{
  const {energyNetworkGeoJSON}=await import('../scripts/energy-network-data.mjs');
  const rows=[
    [{usage:'transmission'},7],[{usage:'  TRANSMISSION ; distribution'},7],
    [{usage:'transmission_line'},9],[{usage:'transit'},9],[{},9],
    [{usage:'distribution'},10],[{usage:'gathering',substance:'oil'},10],
    [{usage:'facility'},10],[{usage:'gathering; distribution'},10],
    [{substance:'hydrogen',usage:'transmission'},8],[{substance:'water',usage:'transmission'},10],
    [{substance:'steam'},10],[{substance:undefined,content:'gas',usage:'transmission'},7],
    [{man_made:undefined,'disused:man_made':'pipeline',usage:'transmission','disused:usage':'facility'},10],
    [{man_made:undefined,'construction:man_made':'pipeline',usage:'transmission'},7],
  ];
  return checkStarts(rows,{man_made:'pipeline',substance:'gas'},energyNetworkGeoJSON);
});

function checkStarts(rows,base,energyNetworkGeoJSON){
  const source=energyNetworkGeoJSON(rows.map(([tags],index)=>({
    id:index+1,type:'way',tags:{...base,...tags},
    geometry:[{lon:6.5,lat:51.3},{lon:6.7,lat:51.4}],
  })));
  assert.equal(source.features.length,rows.length);
  for(const {properties:p} of source.features)assert.equal(p.energy_minzoom,rows[+p.osm_id-1][1],p.osm_id);
  for(const {minzoom:minZoom,maxzoom:maxZoom} of [ENERGY_TIERS.overview,ENERGY_TIERS.context]){
    const tiles=networkTiles(source,{minZoom,maxZoom});
    for(let z=minZoom;z<=maxZoom;z++){
      const visible=new Set();
      for(const [key,bytes] of tiles)if(key.startsWith(z+'/')){
        const layer=new VectorTile(new Pbf(bytes)).layers.atlas_energy_network;
        for(let i=0;i<layer.length;i++)visible.add(Number(layer.feature(i).properties.osm_id));
      }
      assert.deepEqual(visible,new Set(rows.flatMap(([,start],i)=>start<=z?[i+1]:[])),String(z));
    }
  }
}
