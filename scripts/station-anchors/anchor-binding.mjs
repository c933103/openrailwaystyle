import {createHash, timingSafeEqual} from 'node:crypto';
import {createReadStream} from 'node:fs';

const SHA256=/^[a-f0-9]{64}$/;
const REGION=/^[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/;
const STATION=/^(?:node|way|relation)-[1-9][0-9]*$/;
const STOP=/^node-[1-9][0-9]*$/;
const WAY=/^way-[1-9][0-9]*$/;
// Schema 1 discarded competing stop IDs for withheld rows. Never treat those
// cached sidecars as complete ownership evidence in the new assembly.
const REGIONAL_SCHEMA=2;
const validClaims=cs=>Array.isArray(cs)&&cs.every(id=>STOP.test(id))&&new Set(cs).size===cs.length;
const goodCoordinates=v=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)&&Math.abs(v[0])<=180&&Math.abs(v[1])<=90;
const pairsEqual=(a,b)=>goodCoordinates(a)&&goodCoordinates(b)&&a[0]===b[0]&&a[1]===b[1];
const version=v=>Number.isSafeInteger(v)&&v>0;
const finiteTimestamp=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(v)&&Number.isFinite(Date.parse(v))
  &&new Date(v).toISOString().replace('.000','')===v;
const fields=['region','sourceTimestamp','pbfSha256','filteredSha256','filter'];
const bytesHash=x=>createHash('sha256').update(x).digest('hex');
const jsonBytes=x=>Buffer.from(JSON.stringify(x)+'\n');
function authority(m) {
 if(!REGION.test(m?.region??'')||!finiteTimestamp(m?.sourceTimestamp)||
    ![m?.pbfSha256,m?.filteredSha256,m?.filter].every(v=>SHA256.test(v??'')))throw Error('Invalid regional extract binding');
 return Object.fromEntries(fields.map(field=>[field,m[field]]));
}
async function digestFile(path) {
 const sha=createHash('sha256');
 for await(const chunk of createReadStream(path))sha.update(chunk);
 return sha.digest('hex');
}
export async function verifyRegionalInputs(manifest,{raw,reduced}) {
 const bound=authority(manifest);
 const [source,filtered]=await Promise.all([digestFile(raw),digestFile(reduced)]);
 if(source!==bound.pbfSha256||filtered!==bound.filteredSha256)throw Error('Regional input hashes disagree with extract manifest');
 return bound;
}
export function sealRegional(manifest,result) {
 const stationInventory=new Map();
 if(!Array.isArray(result?.inventory)||!Array.isArray(result?.results))throw Error('Malformed regional anchor result');
 for(const s of result.inventory){
  if(!STATION.test(s?.stationId??'')||!goodCoordinates(s.sourceCoordinates)||
    !(s.sourceVersion===null||version(s.sourceVersion))||stationInventory.has(s.stationId))
   throw Error('Invalid regional station inventory');
  stationInventory.set(s.stationId,s);
 }
 const rows=new Map();
 for(const row of result.results) {
  const s=stationInventory.get(row.stationId);
  if(!s||rows.has(row.stationId)||!pairsEqual(row.sourceCoordinates,s.sourceCoordinates)||
     !['explicit','ambiguous','incomplete','unverified'].includes(row.state))
    throw Error('Invalid station anchor evidence');
  if(row.state==='explicit'&&(!STOP.test(row.stopId??'')||!goodCoordinates(row.coordinates)||
       !Array.isArray(row.railWayIds)||!row.railWayIds.length||!row.railWayIds.every(id=>WAY.test(id))))
    throw Error('Invalid explicit station anchor');
  if(row.state!=='explicit'&&!validClaims(row.stopClaims))
    throw Error('Invalid regional stop claims');
  rows.set(row.stationId,row);
 }
 const stations=[...stationInventory.values()].sort((a,b)=>a.stationId.localeCompare(b.stationId)).map(s=>{
  const e=rows.get(s.stationId);
  if(e?.state!=='explicit'||!version(s.sourceVersion))
    return {...s,state:e?.state==='explicit'?'unverified':(e?.state??'unverified'),
      stopClaims:e?.state==='explicit'?[e.stopId]:[...(e?.stopClaims??[])].sort()};
  return {...s,state:e.state,stopId:e.stopId,coordinates:e.coordinates,
    railWayIds:[...new Set(e.railWayIds)].sort()};
 });
 const bytes=jsonBytes({schema:REGIONAL_SCHEMA,authority:authority(manifest),stations});
 return {bytes,sha256:bytesHash(bytes),count:stations.length};
}
export function verifiedRegion(indexEntry,sidecar) {
 const want=authority(indexEntry);
 const hash=indexEntry.anchors?.sha256;
 if(!Buffer.isBuffer(sidecar)||!SHA256.test(hash??'')||!timingSafeEqual(Buffer.from(hash),Buffer.from(bytesHash(sidecar))))
   throw Error('Missing or unverified anchor sidecar');
 const p=JSON.parse(sidecar.toString('utf8'));
 if(p?.schema!==REGIONAL_SCHEMA||fields.some(f=>p.authority?.[f]!==want[f])||!Array.isArray(p.stations))
   throw Error('Anchor sidecar comes from another regional generation');
 const seen=new Set();
 for(const s of p.stations){
  if(!STATION.test(s.stationId??'')||seen.has(s.stationId)||!goodCoordinates(s.sourceCoordinates)||
    !(s.sourceVersion===null||version(s.sourceVersion))||!['explicit','ambiguous','incomplete','unverified'].includes(s.state))
     throw Error('Invalid or duplicate anchor row');
  if(s.state==='explicit'&&(!version(s.sourceVersion)||!STOP.test(s.stopId??'')||!goodCoordinates(s.coordinates)||
      !Array.isArray(s.railWayIds)||!s.railWayIds.length||!s.railWayIds.every(id=>WAY.test(id))))
      throw Error('Invalid explicit anchor row');
  if(s.state!=='explicit'&&!validClaims(s.stopClaims))throw Error('Invalid or missing regional stop claims');
  seen.add(s.stationId);
 }
 return p.stations;
}
// Each verified participating region that lists the canonical revision gets
// a vote, including 'unverified'. Unknown regions are surfaced; callers must
// not claim world coverage. No row can alter the separately built inspector.
export function mergeRegionalAnchors(entries,artifacts,canonical,{coverage}={}) {
 const verified=[],rejected=[],byStation=new Map(),pending=[];
 const names=new Set();
 for(const e of entries) {
   if(names.has(e?.region))throw Error('Duplicate region in assembled index');
   names.add(e?.region);
 }
 for(const e of entries) {
   if(!e?.anchors){pending.push(e?.region??null);continue;}
   try {
    const rows=verifiedRegion(e,artifacts.get(e.region));
    verified.push(e.region);
    for(const s of rows) {
      const a=byStation.get(s.stationId)??[];
      a.push({...s,region:e.region});byStation.set(s.stationId,a);
    }
   } catch(error) {rejected.push({region:e?.region??null,reason:error.message});}
 }
 // Region clipping and independently generated sidecars can hide a distinct
 // typed owner from regional extraction. Count canonical-matching evidenced
 // claims across all verified regions before deciding which anchors survive.
 // A competitor that is withheld for another reason still exposes ambiguity;
 // stale station revisions and unverified sidecars do not establish a claim.
 const firstOwnerByStop=new Map(),sharedStops=new Set();
 for(const [stationId,rows] of byStation){
  const c=canonical.get(stationId);
  if(!c||!version(c.sourceVersion))continue;
  for(const row of rows){
   if(row.sourceVersion!==c.sourceVersion||!pairsEqual(row.sourceCoordinates,c.sourceCoordinates))continue;
   for(const stopId of row.state==='explicit'?[row.stopId]:row.stopClaims){
    const first=firstOwnerByStop.get(stopId);
    if(first===undefined)firstOwnerByStop.set(stopId,stationId);
    else if(first!==stationId)sharedStops.add(stopId);
   }
  }
 }
 const anchors=new Map(),withheld=new Map(), unavailable=new Set([...pending,...rejected.map(x=>x.region)]);
 for(const [stationId,all] of byStation) {
  const c=canonical.get(stationId);
  if(!c||!version(c.sourceVersion)){withheld.set(stationId,'unknown-canonical');continue;}
  // Optional backend coverage derives from the existing assembled polygons.
  // Without a validated list, any missing/invalid region blocks the anchor.
  const overlaps=coverage ? coverage([c.sourceCoordinates,...all.flatMap(x=>x.state==='explicit'?[x.coordinates]:[])]) : c.possibleRegions;
  // A sidecar that enumerates the station is relevant even if the point is
  // beyond its ordinary clipping bounds (a complete way can cross an edge).
  const mixed=coverage&&Array.isArray(overlaps) ? [...new Set([...overlaps,...all.map(x=>x.region)])] : overlaps;
  const mayOverlap=Array.isArray(mixed)&&mixed.length
    &&mixed.every(r=>names.has(r))&&all.every(x=>mixed.includes(x.region))
      ? mixed : [...names];
  if(mayOverlap.some(r=>unavailable.has(r))){
    withheld.set(stationId,'regional-coverage-unverified');continue;
  }
  const eligible=all.filter(x=>x.sourceVersion===c.sourceVersion&&pairsEqual(x.sourceCoordinates,c.sourceCoordinates));
  // A region claiming the same or a later object revision with contradictory
  // coordinates can be a partial generation or conflict, never a source of proof.
  if(all.some(x=>version(x.sourceVersion)&&x.sourceVersion>=c.sourceVersion&&!eligible.includes(x))){
    withheld.set(stationId,'source-conflict');continue;
  }
  if(!eligible.length||eligible.some(x=>x.state!=='explicit')){
    withheld.set(stationId,'not-explicit-in-all-matching-regions');continue;
  }
  const a=eligible[0];
  if(eligible.some(x=>x.stopId!==a.stopId||!pairsEqual(x.coordinates,a.coordinates))){
    withheld.set(stationId,'anchor-conflict');continue;
  }
  const matching=a.railWayIds.filter(id=>eligible.every(x=>x.railWayIds.includes(id)));
  if(!matching.length){withheld.set(stationId,'track-conflict');continue;}
  if(sharedStops.has(a.stopId)){withheld.set(stationId,'shared-stop-conflict');continue;}
  anchors.set(stationId,{stationId,sourceCoordinates:c.sourceCoordinates,coordinates:a.coordinates,
    stopId:a.stopId,railWayIds:matching,regions:eligible.map(x=>x.region).sort()});
 }
 return {anchors,withheld,verified,pending,rejected};
}
