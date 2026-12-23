import {readFileSync} from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {stationPoint,stationOverviewData,mercatorLocation} from '../fixtures/genB/proto/scripts/station-overview.mjs';
import {buildServedTrack} from '../fixtures/genB/proto/scripts/station-anchors/served-track.mjs';
import {validateStationProjection} from '../fixtures/genB/proto/scripts/station-anchors/station-projection.mjs';
import {decodeBundle} from '../pr662/styles/tile-bundles.mjs';
import {createVirtualStationReader} from '../candidate/styles/station-virtual-tiles.mjs';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
const digest=b=>createHash('sha256').update(b).digest('hex');
const input=readFileSync(process.argv[2]),raw=input.toString().trim().split('\n').map(JSON.parse),rows=raw.map(stationPoint).filter(Boolean);
const areas=raw.filter(e=>e.type==='relation'),nodes=raw.filter(e=>e.type==='node'),ways=raw.filter(e=>e.type==='way'&&Array.isArray(e.nodes));
const result=await buildServedTrack(rows,areas,async function*(refs){yield* nodes.filter(e=>refs.has(e.id))},async function*(refs){yield* ways.filter(e=>e.nodes.some(n=>refs.has(n)))});
const anchors=result.results.filter(r=>r.state==='explicit').map(r=>({id:r.stationId,coordinates:r.coordinates,stop:r.stopId,ways:r.railWayIds}));
const snap=gzipSync(JSON.stringify(rows)),assembly='historical-mongolia';
const bytes=gzipSync(JSON.stringify({schema:1,assembly,stationSha256:digest(snap),stations:anchors})),p=validateStationProjection(rows,snap,bytes,assembly);
const legacy=stationOverviewData(rows),dual=stationOverviewData(rows,{visualAnchors:p.anchors,anchorDescriptor:p.descriptor,projectionCopies:true});
const rawTiles=new Map([...dual.archives.values()].flatMap(b=>[...decodeBundle(gunzipSync(b))]));
const sum=o=>({bundles:o.archives.size,tiles:o.tiles.size,compressedBytes:[...o.archives.values()].reduce((n,b)=>n+b.length,0),stationRecords:o.manifest.stations});
const targetBy=new Map(anchors.map(x=>[x.id,x.coordinates]));
const results={inputSha256:digest(input),legacy:sum(legacy),dual:sum(dual),anchors:anchors.length,modes:[]};
for(const descriptor of [p.descriptor,null]){
 let parentReads=0;const read=createVirtualStationReader({manifest:dual.manifest,descriptor,maxZoom:18,reader:{async tile(z,x,y){parentReads++;return rawTiles.get([z,x,y].join('/'))}}});
 const seen=new Set();let maxPx=0;
 for(const s of rows.filter(s=>targetBy.has(s.id))){
  const target=descriptor&&targetBy.has(s.id)?targetBy.get(s.id):[s.lon,s.lat],z=17;
  const [tx,ty]=mercatorLocation(...target,z),x=Math.floor(tx),y=Math.floor(ty);
  const data=await read(z,x,y),l=new VectorTile(new Pbf(new Uint8Array(data))).layers.atlas_station_points;
  const found=Array.from({length:l?.length??0},(_,i)=>l.feature(i)).filter(f=>f.properties.id===s.id);
  // Ordinary stations may have parent quantization on a child boundary.
  // Search the adjacent children only if the expected native world position moved.
  if(!found.length){
    for(let dx=-1;dx<=1&&!found.length;dx++)for(let dy=-1;dy<=1&&!found.length;dy++){
      if(!dx&&!dy)continue;const xx=x+dx,yy=y+dy,chunk=await read(z,xx,yy);
      const ll=new VectorTile(new Pbf(new Uint8Array(chunk))).layers.atlas_station_points;
      found.push(...Array.from({length:ll?.length??0},(_,i)=>ll.feature(i)).filter(f=>f.properties.id===s.id))
    }
  }
  assert.equal(found.length,1,s.id);seen.add(s.id);
  if(targetBy.has(s.id)){
   assert.equal(found[0].properties.atlas_source_lon,s.lon);
   assert.equal(found[0].properties.atlas_source_lat,s.lat);
   assert.equal(found[0].properties.atlas_visual_anchor_applied,!!descriptor);
   // Anchored canonical and visual values both fit their actual child.
   const g=found[0].loadGeometry()[0][0];maxPx=Math.max(maxPx,Math.hypot(x+g.x/found[0].extent-tx,y+g.y/found[0].extent-ty)*512*2**.3);
  }
 }
 assert.equal(seen.size,anchors.length);
 results.modes.push({mode:descriptor?'fresh-visual':'stale-canonical',seen:seen.size,maxAnchoredPixelErrorAt17_3:maxPx,parentReads});
}
console.log(JSON.stringify(results,null,2));
