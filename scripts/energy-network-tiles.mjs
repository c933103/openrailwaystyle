// Assign full features, including their boundary buffers, to a bounded
// subtree of the tile pyramid. Only geojson-vt clips or simplifies them.
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {ENERGY_SOURCES} from './energy-network-schema.mjs';
import {EnergySpool} from './energy-spool.mjs';
import {heritageBundles} from './heritage-data.mjs';
const equipment=ENERGY_SOURCES.equipment.minzoom;
const options={indexMaxPoints:0,tolerance:2,extent:4096,buffer:64};
// Build the full geometry index once, then emit only the records the
// energy style can draw at this tile's zoom. Filtering the original tile
// in place would also discard geometry needed for its descendants.
function addTile(tiles,z,x,y,tile) {
  if(!tile?.features.length)return;
  const features=tile.features.filter(({tags})=>{
    const minimum=tags?.energy_minzoom;
    if(!Number.isInteger(minimum)||minimum<5||(minimum>14&&minimum!==equipment))throw new Error('Invalid energy display zoom');
    return z===equipment?minimum===equipment:minimum<=z;
  });
  if(!features.length)return;
  const bytes=vtpbf.fromGeojsonVt({atlas_energy_network:{features}},{version:2});
  tiles.set(z+'/'+x+'/'+y,Buffer.from(bytes));
}

// Whole-input reference used for checking the partitioned output.
export function networkTiles(data,{minZoom=6,maxZoom=8}={}) {
  if(minZoom===equipment)data={...data,features:data.features.filter(f=>f.properties.energy_minzoom===equipment)};
  const index=geojsonvt(data,{...options,maxZoom,indexMaxZoom:maxZoom});
  const tiles=new Map();
  for(const {z,x,y} of index.tileCoords){
    if(z<minZoom)continue;
    const tile=index.getTile(z,x,y);
    addTile(tiles,z,x,y,tile);
  }
  return tiles;
}

function projectedY(lat) {
  const sin=Math.sin(lat*Math.PI/180);
  return Math.max(0,Math.min(1,0.5-0.25*Math.log((1+sin)/(1-sin))/Math.PI));
}
function extent(points,box) {
  if(typeof points[0]==='number') {
    box[0]=Math.min(box[0],points[0]);box[1]=Math.min(box[1],points[1]);
    box[2]=Math.max(box[2],points[0]);box[3]=Math.max(box[3],points[1]);
  } else for(const part of points)extent(part,box);
}

export function buckets(geometry,n,keys,limit=Infinity) {
  if(geometry.type==='GeometryCollection') {
    for(const child of geometry.geometries)if(!buckets(child,n,keys,limit))return false;
    return true;
  }
  const box=[Infinity,Infinity,-Infinity,-Infinity];
  extent(geometry.coordinates,box);
  const [w,s,e,north]=box,pad=options.buffer/options.extent+1e-10;
  const x0=Math.floor((w/360+0.5)*n-pad),x1=Math.floor((e/360+0.5)*n+pad);
  const y0=Math.max(0,Math.floor(projectedY(north)*n-pad)),y1=Math.min(n-1,Math.floor(projectedY(s)*n+pad));
  if((x1-x0+1)*(y1-y0+1)>limit)return false;
  // geojson-vt wraps at longitude ±180. Both border copies must have
  // the full source geometry, in the original relative feature order.
  for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)keys.add(((x+n)%n)+'/'+y);
  return keys.size<=limit;
}

function subtree(features,z,key,{minzoom,maxzoom}) {
  const index=geojsonvt({type:'FeatureCollection',features},{...options,maxZoom:maxzoom,indexMaxZoom:0});
  const tiles=new Map();
  function visit(level,x,y) {
    const tile=index.getTile(level,x,y);
    if(!tile)return;
    if(level>=minzoom)addTile(tiles,level,x,y,tile);
    // A feature omitted at this zoom may still be visible in its children.
    if(level>=maxzoom||tile.numPoints===0)return;
    for(let dx=0;dx<2;dx++)for(let dy=0;dy<2;dy++)visit(level+1,2*x+dx,2*y+dy);
  }
  visit(z,...key.split('/').map(Number));
  return tiles;
}

export function* networkShards(features,path,tier,settings) {
  // Small detail bundles share ancestors. A subtree never splits a bundle.
  const close=tier.minzoom===equipment;
  const zoom=Math.min(close?16:10,tier.bundleZoom),n=2**zoom;
  const records=new EnergySpool(path,settings);
  try {
    const keys=new Set();
    for(const [minZoom,value] of features.rows()) {
      if(close?Number(minZoom)!==equipment:Number(minZoom)>tier.maxzoom)continue;
      keys.clear();
      buckets(JSON.parse(value).geometry,n,keys);
      if(!keys.size)throw new Error('Invalid energy feature bounds');
      for(const key of keys)records.add(key,value);
    }
    let current,group=[];
    const produce=()=>{
      const tiles=subtree(group,zoom,current,tier);
      return {tiles:tiles.size,bundles:heritageBundles(tiles,tier.bundleZoom)};
    };
    for(const [key,value] of records.rows()) {
      if(key!==current&&group.length){yield produce();group=[];}
      group.push(JSON.parse(value));current=key;
    }
    if(group.length)yield produce();
  } finally {records.close();}
}
