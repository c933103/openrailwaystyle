// Evidence prototype, not a production renderer or acquisition change.
// Inputs must be from one identified snapshot. Do not infer connectivity
// from distance/name, and do not replace the mapped station coordinates.
const key=(type,id)=>type+'-'+id;
const modes={train:new Set(['rail','narrow_gauge']),subway:new Set(['subway']),light_rail:new Set(['light_rail']),tram:new Set(['tram']),monorail:new Set(['monorail']),funicular:new Set(['funicular']),miniature:new Set(['miniature'])};
const retired=t=>['disused','abandoned','construction','proposed','demolished','razed','removed'].some(k=>['yes','true','1'].includes(t[k]));
const coord=e=>e&&Number.isFinite(e.lon)&&Number.isFinite(e.lat)&&Math.abs(e.lon)<=180&&Math.abs(e.lat)<=90;
const revision=e=>Number.isSafeInteger(e?.version)&&e.version>0;
const stationRole=r=>r===''||r==='station';
const stopRole=r=>['stop','stop_entry_only','stop_exit_only'].includes(r);
const samePoint=(a,b)=>coord(a)&&coord(b)&&a.lon===b.lon&&a.lat===b.lat;
const otherMode=(t,mode)=>Object.keys(modes).some(k=>k!==mode&&t[k]==='yes')&&t[mode]!=='yes';
const railStop=(t,mode)=>!retired(t)&&(t.public_transport==='stop_position'||t.railway==='stop')&&
  !otherMode(t,mode)&&(!(t.bus==='yes'||t.trolleybus==='yes')||t[mode]==='yes'||t.railway==='stop');

export function stationAnchorIndex(elements){
 const byKey=new Map(),areasByStation=new Map(),waysByNode=new Map();
 for(const e of elements){
  const id=key(e.type,e.id);
  if(byKey.has(id)&&JSON.stringify(byKey.get(id))!==JSON.stringify(e))throw Error('conflicting object '+id);
  byKey.set(id,e);
 }
 for(const e of byKey.values()){
  const t=e.tags??{};
  if(e.type==='relation'&&t.type==='public_transport'&&t.public_transport==='stop_area'&&!retired(t)){
   for(const m of e.members??[]){if(!stationRole(m.role))continue;
    const k=key(m.type,m.ref);if(!areasByStation.has(k))areasByStation.set(k,[]);areasByStation.get(k).push(e);}
  }
  if(e.type==='way'&&Object.values(modes).some(set=>set.has(t.railway))&&!retired(t)){
   for(const n of new Set(e.nodes??[])){if(!waysByNode.has(n))waysByNode.set(n,[]);waysByNode.get(n).push(e);}
  }
 }
 return {byKey,areasByStation,waysByNode};
}

export function resolveStationAnchor(station,index,{snapshotId}={}){
 const object=index.byKey.get(station.id),source={id:station.id,lon:station.lon,lat:station.lat,version:station.osm_version};
 const result=(state,reason,extra={})=>({state,reason,source,anchor:null,...extra});
 if(typeof snapshotId!=='string'||!snapshotId||!revision(object)||!coord(station)||
  source.version!==object.version||!modes[station.station])return result('unresolved','unbound-source');
 if(object.type==='node'&&!samePoint(station,object))return result('unresolved','source-coordinate-mismatch');
 const validateTrack=(stop)=>{
  const candidates=(index.waysByNode.get(stop.id)??[]).filter(w=>modes[station.station].has(w.tags?.railway));
  const verified=candidates.filter(w=>revision(w)&&Array.isArray(w.geometry)&&w.geometry.length===w.nodes?.length&&
     w.nodes.some((id,i)=>id===stop.id&&samePoint(w.geometry[i],stop)&&
        (i>0&&coord(w.geometry[i-1])&&!samePoint(w.geometry[i-1],stop)||i+1<w.geometry.length&&coord(w.geometry[i+1])&&!samePoint(w.geometry[i+1],stop))));
  return {verified,incomplete:verified.length!==candidates.length};
 };
 const areas=index.areasByStation.get(station.id)??[];
 const choices=new Map();let incomplete=false;
 for(const area of areas){
  if(!revision(area)){incomplete=true;continue;}
  // A relation describing multiple mapped station objects is not an explicit
  // unique station-to-stop association. Require one known station member.
  const stationMembers=(area.members??[]).filter(m=>{
    if(!stationRole(m.role))return false;
    const t=index.byKey.get(key(m.type,m.ref))?.tags??{};
    return ['station','halt','tram_stop'].includes(t.railway)||t.public_transport==='station';
  });
  if(stationMembers.length!==1||key(stationMembers[0].type,stationMembers[0].ref)!==station.id){incomplete=true;continue;}
  for(const m of area.members??[]){
   if(!stopRole(m.role))continue;
   if(m.type!=='node'){incomplete=true;continue;}
   const stop=index.byKey.get(key('node',m.ref));if(!stop){incomplete=true;continue;}
   const t=stop.tags??{};
   // Explicit non-rail modes are not a competing position for this rail mode.
   if(otherMode(t,station.station)||(t.bus==='yes'||t.trolleybus==='yes')&&t.railway!=='stop'&&t[station.station]!=='yes')continue;
   if(!railStop(t,station.station)||!coord(stop)||!revision(stop)){incomplete=true;continue;}
   const tr=validateTrack(stop);
   if(!tr.verified.length||tr.incomplete){incomplete=true;continue;}
   const id=key('node',stop.id);
   if(!choices.has(id))choices.set(id,{stop,tracks:tr.verified,areas:[]});
   choices.get(id).areas.push(area);
  }
 }
 if(areas.length){
  if(choices.size>1)return result('ambiguous','multiple-explicit-stop-positions',{candidateIds:[...choices.keys()].sort()});
  if(incomplete||choices.size!==1)return result('unresolved','missing-or-incomplete-stop-area-evidence');
 }else if(object.type==='node'&&coord(object)){
  const tr=validateTrack(object);
  if(!tr.incomplete&&tr.verified.length)choices.set(station.id,{stop:object,tracks:tr.verified,areas:[]});
 }
 if(choices.size!==1)return result('unresolved','no-explicit-serving-track');
 const {stop,tracks,areas:provenance}=[...choices.values()][0];
 // If multiple compatible ways actually meet at the same mapped stop node
 // the coordinate remains unambiguous, while their individual IDs are kept.
 return result('verified',provenance.length?'explicit-stop-area-node-on-rail':'station-node-on-rail',{
  anchor:{id:key('node',stop.id),version:stop.version,lon:stop.lon,lat:stop.lat,
   areas:provenance.map(e=>({id:key('relation',e.id),version:e.version})).sort((a,b)=>a.id.localeCompare(b.id)),
   tracks:tracks.map(e=>({id:key('way',e.id),version:e.version,service:e.tags.service??null})).sort((a,b)=>a.id.localeCompare(b.id)),snapshotId}});
}
