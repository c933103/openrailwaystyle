import {createHash, timingSafeEqual} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';
import {regionalRelationLimit} from './select-stop-area.mjs';

const SHA256=/^[a-f0-9]{64}$/;
const REGION=/^[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/;
const STATION=/^(?:node|way|relation)-[1-9][0-9]*$/;
const STOP=/^node-[1-9][0-9]*$/;
const WAY=/^way-[1-9][0-9]*$/;
// Earlier schemas omit ownership or relation-revision evidence and cannot
// establish the latest stop-area membership across overlapping regions.
const REGIONAL_SCHEMA=5;
const RELATION=/^relation-[1-9][0-9]*$/;
const maxRelationBytes=64*1024*1024;
const validClaims=cs=>Array.isArray(cs)&&cs.every(id=>STOP.test(id))&&new Set(cs).size===cs.length;
const validAreaIds=ids=>Array.isArray(ids)&&ids.length>0&&ids.every(id=>typeof id==='string'&&RELATION.test(id)&&Number.isSafeInteger(Number(id.slice(9))))&&new Set(ids).size===ids.length;
const goodCoordinates=v=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)&&Math.abs(v[0])<=180&&Math.abs(v[1])<=90;
const pairsEqual=(a,b)=>goodCoordinates(a)&&goodCoordinates(b)&&a[0]===b[0]&&a[1]===b[1];
const version=v=>Number.isSafeInteger(v)&&v>0;
const validMembers=members=>Array.isArray(members)&&members.every((id,i)=>
 typeof id==='string'&&STATION.test(id)&&version(Number(id.split('-')[1]))&&(i===0||members[i-1]<id));
const validStops=stops=>Array.isArray(stops)&&stops.every((id,i)=>
 typeof id==='string'&&STOP.test(id)&&version(Number(id.slice(5)))&&(i===0||stops[i-1]<id));
function checkedRevisions(rows) {
 if(!Array.isArray(rows)||rows.length>regionalRelationLimit)throw Error('Invalid regional relation revisions');
 let previous=0;
 for(const row of rows){
  if(!Array.isArray(row)||row.length!==5||!version(row[0])||row[0]<=previous||
     !(row[1]===null||version(row[1]))||!(row[2]===null||typeof row[2]==='string'&&SHA256.test(row[2]))||!validMembers(row[3])||!validStops(row[4])||(row[2]===null&&(row[3].length||row[4].length)))
    throw Error('Invalid or duplicate regional relation revision');
  previous=row[0];
 }
 return rows;
}
function encodeRevisions(rows) {
 if(!Array.isArray(rows)||rows.length>regionalRelationLimit)throw Error('Missing or excessive regional relation evidence');
 const sorted=checkedRevisions([...rows].sort((a,b)=>a[0]-b[0]));
 const bytes=Buffer.from(JSON.stringify(sorted));
 if(bytes.length>maxRelationBytes)throw Error('Regional relation receipt exceeds decoded limit');
 return gzipSync(bytes,{level:6}).toString('base64');
}
function decodeRevisions(encoded) {
 if(typeof encoded!=='string'||encoded.length>32*1024*1024)throw Error('Missing or excessive regional relation receipt');
 const bytes=Buffer.from(encoded,'base64');
 if(bytes.toString('base64')!==encoded)throw Error('Invalid regional relation receipt encoding');
 return checkedRevisions(JSON.parse(gunzipSync(bytes,{maxOutputLength:maxRelationBytes}).toString('utf8')));
}
const areaNumber=id=>Number(id.slice(9));
function findRevisions(rows,ids) {
 const found=new Map();
 for(const row of rows)if(ids.has(row[0]))found.set(row[0],row);
 return found;
}
function explicitProofs(stations,rows) {
 const ids=new Set(stations.flatMap(s=>s.state==='explicit'?s.areaIds.map(areaNumber):[]));
 const found=findRevisions(rows,ids);
 for(const station of stations)if(station.state==='explicit'){
  let foundStop=false;
  for(const area of station.areaIds){
   const r=found.get(areaNumber(area));
   if(!r||!version(r[1])||r[2]===null||!r[3].includes(station.stationId))throw Error('Explicit anchor lacks active relation membership evidence');
   if(r[4].includes(station.stopId))foundStop=true;
  }
  if(!foundStop)throw Error('Explicit anchor lacks active relation stop evidence');
 }
 return found;
}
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
       !validAreaIds(row.areaIds)||!Array.isArray(row.railWayIds)||!row.railWayIds.length||!row.railWayIds.every(id=>WAY.test(id))))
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
  return {...s,state:e.state,stopId:e.stopId,coordinates:e.coordinates,areaIds:[...e.areaIds].sort(),
    railWayIds:[...new Set(e.railWayIds)].sort()};
 });
 const relationRevisions=encodeRevisions(result.relationRevisions);
 explicitProofs(stations,decodeRevisions(relationRevisions));
 const bytes=jsonBytes({schema:REGIONAL_SCHEMA,authority:authority(manifest),stations,relationRevisions});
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
      !validAreaIds(s.areaIds)||!Array.isArray(s.railWayIds)||!s.railWayIds.length||!s.railWayIds.every(id=>WAY.test(id))))
      throw Error('Invalid explicit anchor row');
  if(s.state!=='explicit'&&!validClaims(s.stopClaims))throw Error('Invalid or missing regional stop claims');
  seen.add(s.stationId);
 }
 const relationProofs=explicitProofs(p.stations,decodeRevisions(p.relationRevisions));
 return {stations:p.stations,relationProofs,relationRevisions:p.relationRevisions};
}
// Each verified participating region that lists the canonical revision gets
// a vote, including 'unverified'. Unknown regions are surfaced; callers must
// not claim world coverage. No row can alter the separately built inspector.
export function mergeRegionalAnchors(entries,artifacts,canonical,{coverage}={}) {
 const verified=[],rejected=[],byStation=new Map(),pending=[],relationReceipts=[];
 const names=new Set();
 for(const e of entries) {
   if(names.has(e?.region))throw Error('Duplicate region in assembled index');
   names.add(e?.region);
 }
 for(const e of entries) {
   if(!e?.anchors){pending.push(e?.region??null);continue;}
   try {
    const region=verifiedRegion(e,artifacts.get(e.region));
    verified.push(e.region);relationReceipts.push(region);
    for(const s of region.stations) {
      const a=byStation.get(s.stationId)??[];
      a.push({...s,region:e.region,relationProofs:s.state==='explicit'?s.areaIds.map(id=>region.relationProofs.get(areaNumber(id))):[]});byStation.set(s.stationId,a);
    }
   } catch(error) {rejected.push({region:e?.region??null,reason:error.message});}
 }
 // Reconcile the raw relation revision independent of clipped station rows.
 // Discover additional typed stop-area membership independent of clipped
 // station rows. Bounded scans retain only relations relevant to an explicit
 // canonical station or candidate stop; newer inactive or removed membership
 // must still reconcile even when it has no candidate member.
 const wanted=new Set(relationReceipts.flatMap(r=>[...r.relationProofs.keys()]));
 const candidateIds=new Set([...byStation].filter(([id,rows])=>canonical.has(id)&&rows.some(r=>r.state==='explicit')).map(([id])=>id));
 const related=new Map(),candidateStops=new Set();
 for(const [id,rows] of byStation){
  const c=canonical.get(id);
  if(!c||!version(c.sourceVersion))continue;
  for(const row of rows)if(row.state==='explicit'&&row.sourceVersion===c.sourceVersion&&pairsEqual(row.sourceCoordinates,c.sourceCoordinates))candidateStops.add(row.stopId);
 }
 for(const region of relationReceipts)for(const [id,,,members,stops] of decodeRevisions(region.relationRevisions)){
  if(stops.some(stop=>candidateStops.has(stop))&&members.some(station=>canonical.has(station)))wanted.add(id);
  for(const station of members)if(candidateIds.has(station)){
   wanted.add(id);
   const ids=related.get(station)??new Set();ids.add(id);related.set(station,ids);
  }
 }
 const latest=new Map(),unknown=new Set();
 for(const region of relationReceipts)for(const [id,revision,proof,members,stops] of decodeRevisions(region.relationRevisions)){
  if(!wanted.has(id))continue;
  if(revision===null){unknown.add(id);continue;}
  const previous=latest.get(id);
  // Include known canonical siblings even when no regional row claims them.
  // Unknown empty-role members remain unclassified.
  const relevantMembers=members.filter(station=>canonical.has(station));
  const relevantStops=stops.filter(stop=>candidateStops.has(stop));
  if(!previous||revision>previous.revision)latest.set(id,{revision,proof,members:relevantMembers,stops:relevantStops,conflict:false});
  else if(revision===previous.revision&&(proof!==previous.proof||JSON.stringify(relevantMembers)!==JSON.stringify(previous.members)||JSON.stringify(relevantStops)!==JSON.stringify(previous.stops)))previous.conflict=true;
 }
 const validRelationProofs=row=>row.relationProofs.every(([id,revision,proof])=>{
  const current=latest.get(id);
  return !unknown.has(id)&&current&&!current.conflict&&current.revision>=revision&&current.proof===proof&&current.members.includes(row.stationId);
 });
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
 // A different relation may claim the same stop even when its canonical
 // station is clipped from that region. Latest nonconflicting revisions can
 // discharge uncertainty through a matching regional station inventory; a
 // contradictory or unknown revision cannot. Raw stop roles never establish
 // geometry or an eligible anchor. Keep per-area sets, not a station×stop matrix.
 const potentialByArea=new Map();
 for(const region of relationReceipts){
  const inventory=new Map(region.stations.map(station=>[station.stationId,station]));
  for(const [id,revision,proof,members,stops] of decodeRevisions(region.relationRevisions)){
   if(!wanted.has(id)||proof===null)continue;
   const current=latest.get(id),uncertain=unknown.has(id)||!current||current.conflict;
   if(!uncertain&&(revision!==current.revision||proof!==current.proof))continue;
   const relevant=stops.filter(stop=>candidateStops.has(stop));
   if(!relevant.length)continue;
   const entry=potentialByArea.get(id)??{clipped:new Set(),covered:new Set(),stops:new Set(),uncertain};
   for(const member of members){
    const c=canonical.get(member);if(!c)continue;
    const row=inventory.get(member);
    if(!row)entry.clipped.add(member);
    else if(!uncertain&&row.state!=='incomplete'&&row.sourceVersion===c.sourceVersion&&version(c.sourceVersion)&&pairsEqual(row.sourceCoordinates,c.sourceCoordinates))entry.covered.add(member);
   }
   for(const stop of relevant)entry.stops.add(stop);
   potentialByArea.set(id,entry);
  }
 }
 const unreconciledStops=new Set();
 for(const area of potentialByArea.values()){
  // At most two distinct unadjudicated owners are sufficient to detect
  // conflict with any proved owner without a quadratic pairwise scan.
  const owners=[];
  for(const member of area.clipped){
   if(!area.uncertain&&area.covered.has(member))continue;
   owners.push(member);if(owners.length===2)break;
  }
  for(const stop of area.stops){
   const first=firstOwnerByStop.get(stop);
   if(first!==undefined&&owners.some(member=>member!==first))unreconciledStops.add(stop);
  }
 }
 // A clipped empty-role canonical sibling can be absent from every
 // regional proof of this area. Only distinct, current explicit stop
 // ownership can discharge that missing-member ambiguity. Build one bounded
 // owner set per relevant area instead of comparing every sibling pair.
 const provedOwnersByArea=new Map();
 for(const [stationId,rows] of byStation){
  const c=canonical.get(stationId);
  if(!c||!version(c.sourceVersion))continue;
  const eligible=rows.filter(r=>r.sourceVersion===c.sourceVersion&&pairsEqual(r.sourceCoordinates,c.sourceCoordinates));
  if(!eligible.length||eligible.some(r=>r.state!=='explicit'||!validRelationProofs(r))||
     rows.some(r=>version(r.sourceVersion)&&r.sourceVersion>=c.sourceVersion&&!eligible.includes(r)))continue;
  const stop=eligible[0];
  if(eligible.some(r=>r.stopId!==stop.stopId||!pairsEqual(r.coordinates,stop.coordinates)))continue;
  for(const area of new Set(eligible.flatMap(r=>r.areaIds.map(areaNumber)))){
   const owners=provedOwnersByArea.get(area)??new Set();owners.add(stationId);provedOwnersByArea.set(area,owners);
  }
 }
 const unprovedSiblingAreas=new Set();
 for(const [id,current] of latest){
  if(current.members.length<2)continue;
  const owners=provedOwnersByArea.get(id);
  if(current.members.some(member=>!owners?.has(member)))unprovedSiblingAreas.add(id);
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
  if(eligible.some(x=>!validRelationProofs(x))){withheld.set(stationId,'relation-revision-conflict');continue;}
  const provedAreas=new Set(eligible.flatMap(x=>x.areaIds.map(areaNumber)));
  // A newly observed additional relation may establish a second stop,
  // or an incomplete competing claim. Without a regional station proof
  // covering it, keep the canonical station point rather than guessing.
  if([...(related.get(stationId)??[])].some(id=>{
   if(provedAreas.has(id))return false;
   const current=latest.get(id);
   return unknown.has(id)||!current||current.conflict||(current.proof!==null&&current.members.includes(stationId));
  })){withheld.set(stationId,'unreconciled-stop-area');continue;}
  const a=eligible[0];
  if(eligible.some(x=>x.stopId!==a.stopId||!pairsEqual(x.coordinates,a.coordinates))){
    withheld.set(stationId,'anchor-conflict');continue;
  }
  const matching=a.railWayIds.filter(id=>eligible.every(x=>x.railWayIds.includes(id)));
  if(!matching.length){withheld.set(stationId,'track-conflict');continue;}
  if(sharedStops.has(a.stopId)){withheld.set(stationId,'shared-stop-conflict');continue;}
  if([...provedAreas].some(id=>unprovedSiblingAreas.has(id))){withheld.set(stationId,'unreconciled-sibling-station');continue;}
  if(unreconciledStops.has(a.stopId)){withheld.set(stationId,'unreconciled-stop-owner');continue;}
  anchors.set(stationId,{stationId,sourceCoordinates:c.sourceCoordinates,coordinates:a.coordinates,
    stopId:a.stopId,railWayIds:matching,regions:eligible.map(x=>x.region).sort()});
 }
 return {anchors,withheld,verified,pending,rejected};
}
