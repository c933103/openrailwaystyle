import test from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {decodeBundle} from '../styles/tile-bundles.mjs';
import {stationOverviewData,stationPoint,STATION_TILE_LAYER} from '../scripts/station-overview.mjs';
import {localMetres} from '../styles/local-distance.mjs';
import {pickStops} from '../styles/departures.mjs';
import {osmObject} from '../styles/map-model.mjs';
import {stationLocation,stationLocationFields} from '../styles/station-location.mjs';

const station=(type,id,lon,lat)=>stationPoint({type,id,lon,lat,center:{lon,lat},tags:{railway:'station',name:'Depot'}});
const stations=[
  station('node',3100000021,6.09138,50.76777),
  station('way',3100000021,-67.0300145,-33.0040975),
  station('relation',3100000021,179.9999667,-84.9523456),
  station('node',11,-179.9999812,84.9789123),
  station('node',12,-0.0000006,0.0000004),
  station('node',13,0.0054931,-0.0054931),
];
function* points(rows){
  const {archives}=stationOverviewData(rows);
  for(const archive of archives.values())for(const [key,tile]of decodeBundle(gunzipSync(archive))){
    const [z,x,y]=key.split('/').map(Number);
    const layer=new VectorTile(new Pbf(tile)).layers[STATION_TILE_LAYER];
    for(let i=0;i<layer.length;i++){
      const feature=layer.feature(i),p=feature.properties,point=feature.toGeoJSON(x,y,z).geometry.coordinates;
      yield {z,p,point,id:feature.id,location:stationLocation(point,p)};
    }
  }
}

test('station coordinates recover the source for every zoom, world copy, hemisphere and OSM type',()=>{
  const seen=new Set(),restored=new Map();
  let buffered=false;
  for(const {z,p,point,id,location}of points(stations)){
    const source=stations.find(s=>s.id===p.id);
    assert.equal(id,source.osm_id);
    assert.deepEqual(osmObject({source:'stationWorld',properties:p}),{type:source.osm_type,id:String(id)});
    assert.ok(localMetres(location,[source.lon,source.lat])<0.08);
    if(restored.has(p.id))assert.deepEqual(location,restored.get(p.id));
    restored.set(p.id,location);
    seen.add(z+'/'+p.id);
    for(const turn of [-720,360])assert.deepEqual(stationLocation([point[0]+turn,point[1]],p),location);
    if(Math.abs(point[0]-source.lon)>180)buffered=true;
  }
  assert.equal(seen.size,stations.length*5);
  assert.ok(buffered);
});

test('a nearby timetable search follows the source, even when the marker is over 400 m away',()=>{
  const source=stations[0];
  const {location,point}=Array.from(points([source])).find(t=>t.z===3);
  assert.ok(localMetres(location,point)>400);
  const stop=(id,[lon,lat])=>({id,lon,lat,type:'STOP',name:source.name,modes:['RAIL']});
  const stops=[stop('marker',point),stop('mapped',[source.lon,source.lat])];
  const ids=([lon,lat])=>pickStops(stops,{lon,lat,station:'train',names:[source.name]}).map(s=>s.id);
  assert.deepEqual(ids(point),['marker']);
  assert.deepEqual(ids(location),['mapped']);
});

test('old, invalid or incompatible station coordinates do not move the selected point',()=>{
  const p=[0,0];
  for(const fields of [{}, ...['0',-1,1.2,12000**2,Infinity,null].map(location_e6=>({location_e6})),
    stationLocationFields(.0058,0),stationLocationFields(0,-.0058)]){
    assert.equal(stationLocation(p,fields),p);
  }
  assert.deepEqual(stationLocation([.0001,-.0002],stationLocationFields(0,0)),[0,0]);
  assert.throws(()=>stationOverviewData([{...stations[0],osm_id:33}]),/Invalid station record/);
});
