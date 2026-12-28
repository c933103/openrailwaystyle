import {selectRailStopAreas} from './select-stop-area.mjs';

const lifecycle = ['disused','abandoned','construction','proposed','razed','removed','demolished'];
const affirmative = ['yes','true','1'];
export const active = e => !lifecycle.some(k => affirmative.includes(e.tags?.[k]));
const stopRole = role => ['stop','stop_entry_only','stop_exit_only'].includes(role);
const railModes = ['train','subway','light_rail','tram','monorail','funicular'];
const modesForWay = new Map([
 ['rail',['train']], ['narrow_gauge',['train']], ['subway',['subway']],
 ['light_rail',['light_rail','tram']], ['tram',['tram','light_rail']],
 ['monorail',['monorail']], ['funicular',['funicular']],
]);
export const activeTrack = e => e.type==='way' && modesForWay.has(e.tags?.railway) && active(e);
const compatibleMode = (a,b) => a===b || ['tram','light_rail'].includes(a) && ['tram','light_rail'].includes(b);
const taggedRailModes = tags => railModes.filter(k => tags?.[k]==='yes');
const explicitlyDenied = (tags,mode) => ['no','false','0'].includes(tags?.[mode]);
export function stopAllowsRailMode(stop,stationMode,stopModes=taggedRailModes(stop.tags)) {
 if(!railModes.includes(stationMode)||explicitlyDenied(stop.tags,stationMode))return false;
 if(stopModes.length)return stopModes.some(mode=>compatibleMode(mode,stationMode));
 if(railModes.some(mode=>compatibleMode(mode,stationMode)&&explicitlyDenied(stop.tags,mode)))return false;
 return !['bus','trolleybus','ferry','aerialway'].some(k=>stop.tags?.[k]==='yes');
}
export function trackAllowsRailMode(kind,stop,stationMode,stopModes=taggedRailModes(stop.tags)) {
 const modes=modesForWay.get(kind);
 return Boolean(modes?.includes(stationMode)&&(!stopModes.length||stopModes.some(mode=>modes.includes(mode))));
}
const coordinate = e => Number.isFinite(e.lat) && Math.abs(e.lat)<=90 && Number.isFinite(e.lon) && Math.abs(e.lon)<=180;
export async function buildServedTrack(stations, rawAreas, readStopNodes, readWays) {
 const inventory = new Map();
 for(const s of stations) {
  if(!/^((node)|(way)|(relation))-[1-9][0-9]*$/.test(s.id)||!coordinate(s)||inventory.has(s.id))
   throw Error('Invalid or duplicate station inventory identity');
  inventory.set(s.id,s);
 }
 const {selected:areas,relationRevisions}=await selectRailStopAreas(rawAreas,new Set(inventory.keys()),active);
 const refs = new Set(areas.flatMap(a=>a.members.filter(m=>m.type==='node'&&stopRole(m.role)).map(m=>m.ref)));
 const nodes = new Map(), conflicting = new Set();
 for await (const e of readStopNodes(refs)) {
  if(e.type!=='node'||!refs.has(e.id))continue;
  const prev=nodes.get(e.id);
  if(prev && (prev.version!==e.version||prev.lat!==e.lat||prev.lon!==e.lon||JSON.stringify(prev.tags)!==JSON.stringify(e.tags))) conflicting.add(e.id);
  nodes.set(e.id,e);
 }
 const waysByStop = new Map();
 for await(const e of readWays(refs)) {
  if(!activeTrack(e))continue;
  for(const id of new Set(e.nodes??[])) {
   if(!refs.has(id))continue;
   const ways=waysByStop.get(id)??new Map();
   ways.set(e.id,e.tags.railway); waysByStop.set(id,ways);
  }
 }
 const findings = new Map();
 // Stop-area boundaries do not establish independent ownership. Keep the
 // first typed owner of each evidenced stop over the entire selected input.
 // Repeated mentions of that station are idempotent; every distinct competing
 // owner (including a later relation) makes both claims ambiguous. A single
 // string per stop bounds the additional map, rather than one Set per stop.
 const firstOwnerByStop = new Map();
 for(const area of areas) {
  const unknownMember=area.members.some(m=>{
   if(!['','station'].includes(m.role))return false;
   const station=inventory.get(m.type+'-'+m.ref);
   // An explicit station member may be clipped out of a regional inventory.
   // Keep the claim incomplete until every named station is accounted for.
   return station ? !railModes.includes(station.station) : m.role==='station';
  });
  for(const m of area.members) {
   const stationId=m.type+'-'+m.ref;
   if(!['','station'].includes(m.role)||!inventory.has(stationId))continue;
   const f=findings.get(stationId)??{areas:new Set(),stops:new Map(),incomplete:false};
   findings.set(stationId,f);f.areas.add(area.id);
   const stationMode=inventory.get(stationId).station;
   if(unknownMember)f.incomplete=true;
   if(!railModes.includes(stationMode)){f.incomplete=true;continue;}
   for(const s of area.members) {
    if(!stopRole(s.role))continue;
    if(s.type!=='node'){f.incomplete=true;continue;}
    const stop=nodes.get(s.ref);
    if(!stop || conflicting.has(s.ref)){f.incomplete=true;continue;}
    const stopModes=taggedRailModes(stop.tags);
    if(!stopAllowsRailMode(stop,stationMode,stopModes))continue;
    if(!active(stop))continue;
    const paths=[...(waysByStop.get(s.ref)??[])].filter(([,kind]) => trackAllowsRailMode(kind,stop,stationMode,stopModes));
    if(stop.tags?.public_transport==='stop_position' && coordinate(stop) && paths.length) {
     f.stops.set(s.ref,{stopId:'node-'+s.ref,coordinates:[stop.lon,stop.lat],
       railWayIds:paths.map(([id])=>id).sort((a,b)=>a-b).map(id=>'way-'+id)});
     const first=firstOwnerByStop.get(s.ref);
     if(first===undefined)firstOwnerByStop.set(s.ref,stationId);
     else if(first!==stationId) {
      findings.get(first).sharedStop=true;
      f.sharedStop=true;
     }
    } else if(stopModes.length||stop.tags?.railway==='stop'||stop.tags?.public_transport==='stop_position'||paths.length) f.incomplete=true;
   }
  }
 }
 const results = [...findings].sort(([a],[b])=>a.localeCompare(b)).map(([stationId,f])=>{
  const station=inventory.get(stationId);
  const base={stationId,sourceCoordinates:[station.lon,station.lat],areaIds:[...f.areas].sort((a,b)=>a-b).map(id=>'relation-'+id)};
  const state=f.incomplete?'incomplete':(f.sharedStop||f.stops.size>1)?'ambiguous':f.stops.size===1?'explicit':'unverified';
  if(state!=='explicit')return {...base,state,stopClaims:[...f.stops.values()].map(s=>s.stopId).sort()};
  return {...base,state,...f.stops.values().next().value};
 });
 return {inventoryCount:inventory.size,inventory:[...inventory.values()].map(s=>({
   stationId:s.id, sourceCoordinates:[s.lon,s.lat], sourceVersion:s.osm_version,
 })).sort((a,b)=>a.stationId.localeCompare(b.stationId)),retainedStopAreas:areas.length,retainedStopRefs:refs.size,
   retainedStopNodes:nodes.size,relationRevisions,results};
}
