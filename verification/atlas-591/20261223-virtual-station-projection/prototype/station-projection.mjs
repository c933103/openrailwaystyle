// Project only a snapshot-bound final served-track output. Canonical source
// rows and search output are immutable; visual anchors are separately typed.
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
const hash=b=>createHash('sha256').update(b).digest('hex');
const typed=/^(node|way|relation)-[1-9][0-9]*$/;
const node=/^node-[1-9][0-9]*$/;
const way=/^way-[1-9][0-9]*$/;
const geo=v=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)&&Math.abs(v[0])<=180&&Math.abs(v[1])<=85.0511287798066;
export function validateStationProjection(records,stationSnapshot,anchorBytes,assembly) {
 if(!Buffer.isBuffer(stationSnapshot)||!Buffer.isBuffer(anchorBytes)||!assembly)
  throw Error('Missing station projection authority');
 const data=JSON.parse(gunzipSync(anchorBytes,{maxOutputLength:96*1024*1024}));
 const stationSha256=hash(stationSnapshot);
 if(data.schema!==1||data.assembly!==assembly||data.stationSha256!==stationSha256||!Array.isArray(data.stations)||data.stations.length>records.length)
  throw Error('Anchor output does not bind the canonical station snapshot');
 const inventory=new Map(records.map(r=>[r.id,r]));
 if(inventory.size!==records.length)throw Error('Duplicate canonical station');
 const anchors=new Map(),stops=new Set();
 for(const a of data.stations) {
  const s=inventory.get(a.id);
  if(!typed.test(a.id??'')||!s||anchors.has(a.id)||!Number.isSafeInteger(s.osm_version)||s.osm_version<1||
     !geo([s.lon,s.lat])||!geo(a.coordinates)||!node.test(a.stop??'')||stops.has(a.stop)||
     !Array.isArray(a.ways)||!a.ways.length||!a.ways.every(x=>way.test(x)))
   throw Error('Unverified, conflicting or invalid station projection');
  // Source location, version and ID remain those of the canonical mapped station.
  anchors.set(a.id,{coordinates:a.coordinates.slice(),stop:a.stop,sourceCoordinates:[s.lon,s.lat],sourceVersion:s.osm_version});
  stops.add(a.stop);
 }
 return {anchors,descriptor:{schema:1,assembly,stationSha256,sha256:hash(anchorBytes),count:anchors.size}};
}
