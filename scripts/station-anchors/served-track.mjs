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
const coordinate = e => Number.isFinite(e.lat) && Math.abs(e.lat)<=90 && Number.isFinite(e.lon) && Math.abs(e.lon)<=180;
export async function buildServedTrack(stations, rawAreas, readStopNodes, readWays) {
 const inventory = new Map();
 for(const s of stations) {
  if(!/^((node)|(way)|(relation))-[1-9][0-9]*$/.test(s.id)||!coordinate(s)||inventory.has(s.id))
   throw Error('Invalid or duplicate station inventory identity');
  inventory.set(s.id,s);
 }
 const areas = (await selectRailStopAreas(rawAreas,new Set(inventory.keys()))).filter(active);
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
 for(const area of areas) {
  const claims = new Map();
  const memberIds=[...new Set(area.members.filter(m=>['','station'].includes(m.role)).map(m=>m.type+'-'+m.ref).filter(id=>inventory.has(id)))];
  const unknownMember=memberIds.some(id=>!railModes.includes(inventory.get(id).station));
  for(const m of area.members) {
   const stationId=m.type+'-'+m.ref;
   if(!['','station'].includes(m.role)||!inventory.has(stationId))continue;
   const f=findings.get(stationId)??{areas:new Set(),stops:new Map(),incomplete:false};
   findings.set(stationId,f);f.areas.add(area.id);
   const stationMode=inventory.get(stationId).station;
   if(unknownMember||!railModes.includes(stationMode)){f.incomplete=true;continue;}
   for(const s of area.members) {
    if(!stopRole(s.role))continue;
    if(s.type!=='node'){f.incomplete=true;continue;}
    const stop=nodes.get(s.ref);
    if(!stop || conflicting.has(s.ref)){f.incomplete=true;continue;}
    const stopModes=taggedRailModes(stop.tags);
    if(stopModes.length&&!stopModes.some(mode=>compatibleMode(mode,stationMode)))continue;
    if(!stopModes.length && ['bus','trolleybus','ferry','aerialway'].some(k=>stop.tags?.[k]==='yes'))continue;
    if(!active(stop))continue;
    const paths=[...(waysByStop.get(s.ref)??[])].filter(([,kind]) => modesForWay.get(kind).includes(stationMode) && (!stopModes.length||stopModes.some(mode=>modesForWay.get(kind).includes(mode))));
    if(stop.tags?.public_transport==='stop_position' && coordinate(stop) && paths.length) {
     f.stops.set(s.ref,{stopId:'node-'+s.ref,coordinates:[stop.lon,stop.lat],
       railWayIds:paths.map(([id])=>id).sort((a,b)=>a-b).map(id=>'way-'+id)});
     const owners=claims.get(s.ref)??new Set();owners.add(stationId);claims.set(s.ref,owners);
    } else if(stopModes.length||stop.tags?.railway==='stop'||stop.tags?.public_transport==='stop_position'||paths.length) f.incomplete=true;
   }
  }
  // A stop_area membership is a shared grouping, not proof that multiple
  // mapped stations of the same compatible mode can all own one stop.
  // Preserve separately evidenced modes, but leave competing claims unresolved.
  for(const owners of claims.values())if(owners.size>1)for(const id of owners)findings.get(id).sharedStop=true;
 }
 const results = [...findings].sort(([a],[b])=>a.localeCompare(b)).map(([stationId,f])=>{
  const station=inventory.get(stationId);
  const base={stationId,sourceCoordinates:[station.lon,station.lat],areaIds:[...f.areas].sort((a,b)=>a-b).map(id=>'relation-'+id)};
  const state=f.incomplete?'incomplete':(f.sharedStop||f.stops.size>1)?'ambiguous':f.stops.size===1?'explicit':'unverified';
  if(state!=='explicit')return {...base,state};
  return {...base,state,...f.stops.values().next().value};
 });
 return {inventoryCount:inventory.size,inventory:[...inventory.values()].map(s=>({
   stationId:s.id, sourceCoordinates:[s.lon,s.lat], sourceVersion:s.osm_version,
 })).sort((a,b)=>a.stationId.localeCompare(b.stationId)),retainedStopAreas:areas.length,retainedStopRefs:refs.size,
   retainedStopNodes:nodes.size,results};
}
