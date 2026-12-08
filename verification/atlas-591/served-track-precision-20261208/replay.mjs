/* Bounded station source-precision replay. OpenStreetMap contributors, ODbL-1.0.
 * From the checked-out repository root (npm ci --ignore-scripts), run:
 * node verification/atlas-591/served-track-precision-20261208/replay.mjs verification/atlas-591/served-track-precision-20261208/tavan-public-receipt.json
 * No provider or browser/network calls; geometry from the recorded public receipt.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import Pbf from 'pbf';
import {VectorTile} from '@mapbox/vector-tile';
import {decodeBundle} from '../../../styles/tile-bundles.mjs';
import {stationOverviewData,mercatorLocation} from '../../../scripts/station-overview.mjs';
import {worldStationLayer} from '../../../styles/station-world.mjs';

const f=JSON.parse(readFileSync(process.argv[2]));
const station=f.station,stop=f.stop, served=f.ways['way-591658179'],main=f.ways['way-910015052'];
assert.ok(f.stopArea.members.some(m=>m.type==='node'&&'node-'+m.ref===station.id&&m.role===''));
assert.ok(f.stopArea.members.some(m=>m.type==='node'&&'node-'+m.ref===stop.id&&m.role==='stop'));
assert.ok(served.localOrderedNodes.some(([i])=>'node-'+i===stop.id));
assert.ok(!main.localOrderedNodes.some(([i])=>'node-'+i===stop.id));
assert.equal(served.service,'siding');
const style=JSON.parse(readFileSync('styles/world.style.json'));
const provider=style.sources.stations;
const detailed=style.layers.find(l=>l.id==='station-stations-dots');
assert.equal(detailed.source,'stations');
assert.equal(detailed.minzoom,12);
assert.equal(worldStationLayer().maxzoom,12);
assert.equal(provider.maxzoom,16);
const [lon,lat]=station.coordinates;
const mk=(coord,idx='node-10073768618')=>({id:idx,osm_id:10073768618,osm_type:'node',feature:'halt',station:'train',name:'Таван шар',lon:coord[0],lat:coord[1]});
const metric=(p,origin=station.coordinates)=>[111195.08*Math.cos(lat*Math.PI/180)*(p[0]-origin[0]),111195.08*(p[1]-origin[1])];
const dist=(a,b)=>Math.hypot(...metric(a,b));
const pointSegment=(p,a,b)=>{
 const v=metric(p,a),w=metric(b,a),t=Math.max(0,Math.min(1,(v[0]*w[0]+v[1]*w[1])/(w[0]**2+w[1]**2)));
 return Math.hypot(v[0]-t*w[0],v[1]-t*w[1]);
};
const toLine=(p,way)=>Math.min(...way.localOrderedNodes.slice(1).map(([,b],i)=>pointSegment(p,way.localOrderedNodes[i][1],b)));
const tile=(coords,z)=>mercatorLocation(...coords,z).map(Math.floor);
const decode=(b,layer,z,x,y)=>{
 const v=new VectorTile(new Pbf(b)).layers[layer].feature(0);
 return {coord:v.toGeoJSON(x,y,z).geometry.coordinates, pixel:v.loadGeometry()[0][0],id:v.properties.id,extent:v.extent};
};
const overview=(coords,z)=>{
 const built=stationOverviewData([mk(coords)]);
 const [x,y]=tile(coords,z), shift=z-3;
 const parent=built.archives.get(`3/${x>>shift}/${y>>shift}.bundle.gz`);
 return decode(decodeBundle(gunzipSync(parent)).get(`${z}/${x}/${y}`),'atlas_station_points',z,x,y);
};
// Preserve the common vertex by making it a geometric endpoint of each
// piece, while keeping one typed rail feature. This is a geometry trial;
// segmented line styling must still be tested separately.
function railGeometry(v,protect){
 const ns=f.ways[v].localOrderedNodes;
 const coordinates=ns.map(([,xy])=>xy);
 if(!protect)return {type:'LineString',coordinates};
 const lock=ns.findIndex(([id])=>'node-'+id===stop.id);
 if(lock<1||lock===ns.length-1)return {type:'LineString',coordinates};
 return {type:'MultiLineString',coordinates:[coordinates.slice(0,lock+1),coordinates.slice(lock)]};
}
assert.deepEqual(railGeometry('way-910015052',true),railGeometry('way-910015052',false),'never rewrite adjacent track');
const protectedSiding=railGeometry('way-591658179',true);
assert.equal(protectedSiding.type,'MultiLineString');
assert.deepEqual([...protectedSiding.coordinates[0],...protectedSiding.coordinates[1].slice(1)],railGeometry('way-591658179',false).coordinates);
const detailedRoundTrip=(coords,z)=>{
 const [x,y]=tile(coords,z);
 const ft={type:'Feature',properties:{id:station.id,osm_type:'node',osm_id:'10073768618',
  'name:mn-Cyrl':'Таван шар','name:mn-Mong':'ᠲᠠᠪᠤᠨ ᠰᠢᠷᠠ'},
  geometry:{type:'Point',coordinates:coords}};
 const options={maxZoom:16,indexMaxZoom:7,indexMaxPoints:0,extent:4096,buffer:64};
 const idx=geojsonvt({type:'FeatureCollection',features:[ft]},{...options,tolerance:0});
 const bytes=vtpbf.fromGeojsonVt({points:idx.getTile(z,x,y)},{version:2,extent:4096});
 const a=decode(bytes,'points',z,x,y), camera=17.3;
 const sameGeoRail=dos=>{
  const {v,tol,protect=false}=dos;
  const line={type:'Feature',properties:{id:v},geometry:railGeometry(v,protect)};
  const rail=geojsonvt({type:'FeatureCollection',features:[line]},{...options,tolerance:tol});
    const tileData=rail.getTile(z,x,y);
  // Rejoin only adjacent pieces in original feature order with the exact
  // same endpoint after clipping/rounding. Disconnected clipped parts stay
  // separate; no coordinate or cross-feature joins are introduced.
  if(protect)for(const f of tileData.features){
   if(f.type!==2)continue;
   const joined=[];
   for(const line of f.geometry){
    const end=joined.at(-1)?.at(-1), start=line[0];
    if(end&&start&&end[0]===start[0]&&end[1]===start[1])joined.at(-1).push(...line.slice(1));
    else joined.push(line.slice());
   }
   f.geometry=joined;
  }
  const wire=vtpbf.fromGeojsonVt({rails:tileData},{version:2,extent:4096});
  const ft=new VectorTile(new Pbf(wire)).layers.rails.feature(0);
  assert.equal(ft.properties.id,v);
  const g=ft.toGeoJSON(x,y,z).geometry, lines=g.type==='MultiLineString'?g.coordinates:[g.coordinates];
  return {meters:Math.min(...lines.flatMap(c=>c.slice(1).map((b,i)=>pointSegment(a.coord,c[i],b)))),
   vertices:lines.flat().length,parts:lines.length};
 };
 return {...a,pairs: [0,3].map(tol=>({tol,served:sameGeoRail({v:'way-591658179',tol}),parallel:sameGeoRail({v:'way-910015052',tol}),protected:sameGeoRail({v:'way-591658179',tol,protect:true})})),camera};
};
const rounded=n=>Math.round(n*1000)/1000;
const cross=(z,kind,builder)=>{
 const a=builder(station.coordinates,z),b=builder(stop.coordinates,z);
 assert.equal(a.id,station.id);assert.equal(b.id,station.id);
 return {z,kind,reportedStation:[a.pixel.x,a.pixel.y],verifiedStop:[b.pixel.x,b.pixel.y],extent:b.extent,
  representedShiftM:rounded(dist(a.coord,b.coord)),haltErrorM:rounded(dist(station.coordinates,a.coord)),
  stopErrorM:rounded(dist(stop.coordinates,b.coord)),anchorToServingRailM:rounded(toLine(b.coord,served)),
  anchorToParallelMainM:rounded(toLine(b.coord,main))};
};
const rows=[cross(7,'exact Atlas worldwide tile builder',overview),...([12,14,16].map(z=>cross(z,'local detail MVT candidate, not provider payload',detailedRoundTrip)))];
assert.equal(rows[0].representedShiftM,0,'the exact overview route collapses distinct anchors in this fixture');
assert.ok(rows[3].representedShiftM>1.9&&rows[3].representedShiftM<2.2);
assert.ok(rows[3].anchorToServingRailM<0.15&&rows[3].anchorToParallelMainM>4);
const native={haltToServedM:rounded(toLine(station.coordinates,served)),stopToServedM:rounded(toLine(stop.coordinates,served)),
 haltToMainM:rounded(toLine(station.coordinates,main)),stopToMainM:rounded(toLine(stop.coordinates,main)),
 sourceToStopM:rounded(dist(station.coordinates,stop.coordinates))};
assert.ok(native.haltToServedM>2);assert.equal(native.stopToServedM,0);

const detailPair=[12,14,16].map(z=>{
 const old=detailedRoundTrip(station.coordinates,z),verified=detailedRoundTrip(stop.coordinates,z);
 const split=old.pairs.map((p,i)=>{
  const q=verified.pairs[i], css=m=>rounded(m*512*2**17.3/(40030228.88*Math.cos(lat*Math.PI/180)));
  return {tolerance:p.tol,reportedToServingM:rounded(p.served.meters),verifiedToServingM:rounded(q.served.meters),
  verifiedToParallelM:rounded(q.parallel.meters),verifiedVertices:q.served.vertices,lockedToServingM:rounded(q.protected.meters),lockedParts:q.protected.parts,
  reportedToServingCssPxAtZ173:css(p.served.meters),verifiedToServingCssPxAtZ173:css(q.served.meters)};
 });
 return {z,split};
});
assert.ok(detailPair[0].split[1].verifiedToServingM>2.8,'simplifier drops intermediate shared vertex on the unprotected rail');
assert.equal(detailPair[0].split[1].lockedToServingM,0,'retain the verified shared vertex through simplification');
assert.ok(detailPair.every(row=>row.split.every(x=>x.lockedToServingM===0&&x.lockedParts===1)));
assert.ok(detailPair[2].split.every(x=>x.reportedToServingM>1.9&&x.verifiedToServingM<0.15&&x.verifiedToParallelM>4));

console.log(JSON.stringify({data:f.sourceXmlSha256,native,rows,detailPair,
 provenance:'Exact Tavan Shar local geometry, recorded explicit OSM stop-area membership; 4096-extent independent detail MVT trial, not served ORM.',
 style:{overviewMax:worldStationLayer().maxzoom,overviewNativeMax:7,providerNativeMax:provider.maxzoom,detailMin:detailed.minzoom}},null,2));
