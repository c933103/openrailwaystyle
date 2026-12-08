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
const taggedRailModes = tags => railModes.filter(k => tags?.[k]==='yes');
const knownVersion = v => Number.isSafeInteger(v) && v > 0;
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
   const current=ways.get(e.id);
   // Duplicate records cannot establish an exact serving version.
   if(current) current.conflicting=true;
   else ways.set(e.id,{kind:e.tags.railway,version:e.version,conflicting:false});
   waysByStop.set(id,ways);
  }
 }
 const findings = new Map();
 for(const area of areas) for(const m of area.members) {
  const stationId=m.type+'-'+m.ref;
  if(!['','station'].includes(m.role)||!inventory.has(stationId))continue;
  const f=findings.get(stationId)??{areas:new Set(),stops:new Map(),incomplete:false};
  findings.set(stationId,f);f.areas.add(area.id);
  for(const s of area.members) {
   if(!stopRole(s.role))continue;
   if(s.type!=='node'){f.incomplete=true;continue;}
   const stop=nodes.get(s.ref);
   if(!stop || conflicting.has(s.ref)){f.incomplete=true;continue;}
   const railModes=taggedRailModes(stop.tags);
   if(!railModes.length && ['bus','trolleybus','ferry','aerialway'].some(k=>stop.tags?.[k]==='yes'))continue;
   if(!active(stop))continue;
   const paths=[...(waysByStop.get(s.ref)??[])].filter(([,way]) => !railModes.length || railModes.some(mode=>modesForWay.get(way.kind).includes(mode)))
    .sort(([a],[b])=>a-b);
   if(paths.some(([,way])=>way.conflicting||!knownVersion(way.version))) {f.incomplete=true;continue;}
   if(stop.tags?.public_transport==='stop_position' && coordinate(stop) && knownVersion(stop.version) && paths.length) {
    f.stops.set(s.ref,{stopId:'node-'+s.ref,coordinates:[stop.lon,stop.lat],
      stopVersion:stop.version,railWayIds:paths.map(([id])=>'way-'+id),
      wayVersions:Object.fromEntries(paths.map(([id,way])=>['way-'+id,way.version]))});
   } else if(railModes.length||stop.tags?.railway==='stop'||paths.length) f.incomplete=true;
  }
 }
 const results = [...findings].sort(([a],[b])=>a.localeCompare(b)).map(([stationId,f])=>{
  const station=inventory.get(stationId);
  const base={stationId,sourceCoordinates:[station.lon,station.lat],areaIds:[...f.areas].sort((a,b)=>a-b).map(id=>'relation-'+id)};
  const state=f.incomplete?'incomplete':f.stops.size>1?'ambiguous':f.stops.size===1?'explicit':'unverified';
  if(state!=='explicit')return {...base,state};
  return {...base,state,...f.stops.values().next().value};
 });
 return {inventoryCount:inventory.size,inventory:[...inventory.values()].map(s=>({
   stationId:s.id, sourceCoordinates:[s.lon,s.lat], sourceVersion:s.osm_version,
 })).sort((a,b)=>a.stationId.localeCompare(b.stationId)),retainedStopAreas:areas.length,retainedStopRefs:refs.size,
   retainedStopNodes:nodes.size,results};
}
