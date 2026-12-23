import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {stationPoint,stationOverviewData} from './builder/scripts/station-overview.mjs';
import {buildServedTrack} from './builder/scripts/station-anchors/served-track.mjs';
import {validateStationProjection} from './builder/scripts/station-anchors/station-projection.mjs';
import {prepareProjectionGeneration,stageProjection} from './projection/scripts/station-projection-stage.mjs';
const digest=b=>createHash('sha256').update(b).digest('hex');
const data=await readFile(process.argv[2]),raw=data.toString().trim().split('\n').map(JSON.parse),rows=raw.map(stationPoint).filter(Boolean);
assert.equal(digest(data),'c158564902f566b6dbd0b2fe60ca87387db84be6adb9a30933357c4d353786d6');
const nodes=raw.filter(e=>e.type==='node'),ways=raw.filter(e=>e.type==='way'&&Array.isArray(e.nodes));
const result=await buildServedTrack(rows,raw.filter(e=>e.type==='relation'),async function*(refs){yield* nodes.filter(e=>refs.has(e.id))},async function*(refs){yield* ways.filter(e=>e.nodes.some(n=>refs.has(n)))});
const verified=result.results.filter(r=>r.state==='explicit'),anchors=verified.map(r=>({id:r.stationId,coordinates:r.coordinates,stop:r.stopId,ways:r.railWayIds}));
assert.equal(anchors.length,7);assert.equal(rows.length,122);
const snap=gzipSync(JSON.stringify(rows)),assembly='historical-mongolia-fixture-only';
const bytes=gzipSync(JSON.stringify({schema:1,assembly,stationSha256:digest(snap),stations:anchors})),p=validateStationProjection(rows,snap,bytes,assembly);
const dual=stationOverviewData(rows,{visualAnchors:p.anchors,anchorDescriptor:p.descriptor,projectionCopies:true});
const root='mongolia-raw-projection',site='mongolia-site';await mkdir(root,{recursive:true});await mkdir(join(site,'data'),{recursive:true});
for(const [key,value] of dual.archives){await mkdir(join(root,key.slice(0,key.lastIndexOf('/'))),{recursive:true});await writeFile(join(root,key),value)}
// Complete-region counters qualify this fixture protocol, not a real complete
// worldwide acquisition. Exact historical regional snapshot/anchor are bound.
const manifest={...dual.manifest,extract:{index:assembly},completedRegions:32,pendingRegions:0,stationAnchorProjection:p.descriptor};
await writeFile(join(root,'manifest.json'),JSON.stringify(manifest));await writeFile(join(root,'index.json'),JSON.stringify(dual.index));
const receipt=await prepareProjectionGeneration(root),binding={stationSha256:p.descriptor.stationSha256,assembly};
await stageProjection({siteRoot:site,source:root,current:receipt,canonicalBinding:binding});
const f=JSON.parse(await readFile('fixture-data.json')),node=nodes.find(x=>x.id===300430547),a=verified.find(x=>x.stationId==='node-300430547');
assert(a&&node);
const nby=new Map(nodes.map(n=>[n.id,n]));
f.stations.sukh={id:a.stationId,source:[node.lon,node.lat],anchor:a.coordinates,ways:a.railWayIds,provider:{...node.tags,id:a.stationId+'-train-station',feature:'station',state:'present',station:'train',station_size:'normal'},version:node.version};
for(const id of a.railWayIds){const rail=ways.find(w=>'way-'+w.id===id);assert(rail);const path=rail.nodes.map(id=>nby.get(id)).filter(Boolean).map(n=>[n.lon,n.lat]);if(path.length<2)continue;f.rails.push({type:'Feature',id:rail.id,properties:{id,feature:'rail',state:'present'},geometry:{type:'LineString',coordinates:path}})}
await writeFile('fixture-cross-data.json',JSON.stringify(f));
await writeFile('fixture-cross-receipt.json',JSON.stringify({receipt,binding,scope:'historical regional test only',sourceSHA:digest(data)}));
console.log(JSON.stringify({rows:rows.length,verified:verified.length,sukh:f.stations.sukh,receipt},null,2));
