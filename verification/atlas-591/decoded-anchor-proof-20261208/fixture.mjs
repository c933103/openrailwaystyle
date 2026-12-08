import {readFileSync} from 'node:fs';
import geojsonvt from 'geojson-vt';
import encode from 'vt-pbf';
import {stationLayer,lineLayer} from './decoded-anchor-proof.mjs';
const receipt=JSON.parse(readFileSync(new URL('tavan-public-receipt.json',import.meta.url),'utf8'));
const fc=features=>({type:'FeatureCollection',features});
const f=(properties,type,coordinates)=>({type:'Feature',properties,geometry:{type,coordinates}});
const bytes=(layer,features,extent)=>encode.fromGeojsonVt({[layer]:{features}},{extent,version:2});
const assembly='1'.repeat(64),stationSha256='2'.repeat(64),w='way-591658179',parallel='way-910015052';
const {station,stop,ways}=receipt;
export const key=station.id;
const a={id:key,stationVersion:station.version,stop:stop.id,stopVersion:stop.version,
 coordinates:stop.coordinates,ways:[w],wayVersions:{[w]:ways[w].version},assembly,stationSha256};
const tileAt=(z,[lon,lat])=>({z,x:Math.floor(2**z*(lon+180)/360),
 y:Math.floor(2**z*(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2)});
function way(id,properties,protect) {
 const nodes=ways[id].localOrderedNodes, arr=nodes.map(([,xy])=>xy);
 const i=nodes.findIndex(([id])=>'node-'+id===stop.id);
 return protect&&i>0&&i<arr.length-1
  ?f(properties,'MultiLineString',[arr.slice(0,i+1),arr.slice(i)])
  :f(properties,'LineString',arr);
}
export function fixture({z=12,protect=true,railTags={},stationTags={},railExtent=4096,railMode='both',layer=lineLayer,shiftTiles=0}={}) {
 const offset=shiftTiles*360/2**z;
 const shift=([lon,lat])=>[lon+offset,lat];
 const tile=tileAt(z,shift(stop.coordinates));
 const expected={assembly,stationSha256,tile};
 const properties={id:key,atlas_assembly:assembly,atlas_snapshot:stationSha256,atlas_station_version:station.version,name:'Таван шар','name:mn-Mong':'ᠲᠠᠪᠤᠨ ᠰᠢᠷ᠎ᠠ',...stationTags};
 const tags={id:w,atlas_assembly:assembly,atlas_way_version:ways[w].version,
  atlas_stop_id:stop.id,atlas_stop_version:stop.version,...railTags};
 const opts=extent=>({maxZoom:16,extent,indexMaxZoom:7,indexMaxPoints:0,tolerance:3,buffer:64});
 const move=(a)=>typeof a[0]==='number'?shift(a):a.map(move);
 const get=(features,extent)=>geojsonvt(fc(features.map(f=>({...f,geometry:{...f.geometry,coordinates:move(f.geometry.coordinates)}}))),opts(extent)).getTile(tile.z,tile.x,tile.y)?.features??[];
 const stations=get([f(properties,'Point',station.coordinates)],4096);
 const rails=get([
  ...(railMode==='parallel-only'?[]:[way(w,tags,protect)]),
  way(parallel,{...tags,id:parallel},false)
 ],railExtent);
 return {expected,key,stationTile:bytes(stationLayer,stations,4096),
  painted:{assembly,tile:{...tile},bytes:bytes(layer,rails,railExtent)},anchor:{...a,coordinates:shift(a.coordinates)},station,stop};
}
