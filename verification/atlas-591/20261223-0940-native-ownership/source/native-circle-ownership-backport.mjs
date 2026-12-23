import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const anchor='function N(e,t){const i=e.tileID,o=t.tileID;';
const upstream=process.env.ATLAS_MAPLIBRE_SOURCE??'node_modules/maplibre-gl';
const pins=JSON.parse(await readFile('native-upstream-pins.json','utf8'));
const sourceMap=JSON.parse(await readFile(upstream+'/dist/maplibre-gl.js.map','utf8'));
for(const [path,expected] of Object.entries(pins)){
 const bytes=await readFile(upstream+'/'+path);assert.equal(sha(bytes),expected,path);
 const index=sourceMap.sources.indexOf('../'+path);assert(index>=0,path);assert.equal(sourceMap.sourcesContent[index],bytes.toString(),path);
}
const base=await readFile('site/vendor/maplibre-gl-5.24.0-atlas.15-station-candidate.js');
assert.equal(sha(base),'6af4a3f648316ee5a1b1156158ced577c1d6f24fde3975e9435f034ac2df3f01'); // replaced by exact observed pin below
function once(s,a,b){assert.equal(s.split(a).length,2,'unique anchor '+a);return s.replace(a,b)}
let s=base.toString();
const helper=(await readFile('native-circle-ownership.mjs','utf8')).replaceAll('export function ','function ');
s=once(s,anchor,helper+'\n'+anchor);
const bucket='i.vertexLength+=o*o,i.primitiveLength+=(o-1)*(o-1)*2;}this.programConfigurations.populatePaintArrays';
s=once(s,bucket,'if(this.layerIds.some(a=>a==="station-stations-dots"||a==="station-stations-dots-joined")&&t.type===1&&t.geometry?.length===1&&t.geometry[0]?.length===1&&typeof t.properties?.id==="string"&&/^(node|way|relation)-[1-9][0-9]*(?:-[a-zA-Z0-9_]+)*$/.test(t.properties.id)){(this._atlasCircleRuns??=[]).push([t.properties.id,t.index,i.primitiveOffset+i.primitiveLength,(o-1)*(o-1)*2]);}'+bucket);
const draw='v=[],x=p.getCircleRadiusCorrection();for(const r of a){';
s=once(s,draw,'v=[],x=p.getCircleRadiusCorrection(),atlasOwners=atlasCircleOwnership(i,o,a);for(const r of a){');
const drawSeg='if(u){const e=l.segments.get();for(const i of e)v.push({segments:new t.aV([i]),sortKey:i.sortKey,state:y});}else v.push({segments:l.segments,sortKey:0,state:y});';
s=once(s,drawSeg,'const atlasHidden=atlasOwners?.get(r.key),atlasSegments=atlasHidden?atlasCircleSegments(l.segments.get(),atlasHidden.ranges):l.segments.get();if(u){for(const i of atlasSegments)v.push({segments:new t.aV([i]),sortKey:i.sortKey,state:y});}else v.push({segments:atlasHidden?new t.aV(atlasSegments):l.segments,sortKey:0,state:y});');
const query='h.sort(N);const u=[];for(const o of h)u.push({wrappedTileID:o.tileID.wrapped().key,queryResults:o.tile.queryRenderedFeatures(t,i,e.getState(),o.queryGeometry,o.cameraQueryGeometry,o.scale,a,r,c,O(r,o.tileID),s?(e,t)=>s(o.tileID,e,t):void 0)});';
const queryPat='h.sort(N);const u=[],atlasLayers=[t["station-stations-dots"],t["station-stations-dots-joined"]].filter(l=>l?.source===e.id&&atlasStationCircleLayer(l)&&(!a?.layers||a.layers.has(l.id))),atlasCoords=atlasLayers.length?e.getVisibleCoordinates(false):[],atlasOwnership=new Map(atlasLayers.map(l=>[l.id,atlasCircleOwnership(e,l,atlasCoords)]));for(const o of h){const rows=o.tile.queryRenderedFeatures(t,i,e.getState(),o.queryGeometry,o.cameraQueryGeometry,o.scale,a,r,c,O(r,o.tileID),s?(e,t)=>s(o.tileID,e,t):void 0);for(const [id,ownership] of atlasOwnership){const hidden=ownership?.get(o.tileID.key);if(hidden&&rows[id])rows[id]=rows[id].filter(f=>!hidden.features.has(f.featureIndex));}u.push({wrappedTileID:o.tileID.wrapped().key,queryResults:rows});}';
s=once(s,query,queryPat);
const out=Buffer.from(s);await writeFile('site/vendor/maplibre-gl-5.24.0-atlas.16-station-ownership.js',out);console.log(JSON.stringify({base:sha(base),output:sha(out),bytes:out.length}));
