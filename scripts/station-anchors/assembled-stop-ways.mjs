import {getActiveStopGraph} from './inspect-graph.mjs';

// Supplemental proof in the final assembly, not proof of which station is
// served. The relation from the original native input still decides that.
export async function requireFinalTrackMembership(result, assembledPbf,
  {readGraph=getActiveStopGraph}={}) {
  if(!result.anchors.size)return result;
  const stops=new Set(),ways=new Set();
  for(const x of result.anchors.values()){
    stops.add(x.stopId);
    for(const id of x.railWayIds)ways.add(id);
  }
  const graph=await readGraph(assembledPbf,stops,ways);
  const exact=(picked,value)=>Number.isSafeInteger(picked)&&picked>0&&picked===value;
 const anchors=new Map(),withheld=new Map(result.withheld);
  for(const [id,candidate] of result.anchors){
    const node=graph.stops.get(candidate.stopId);
    const railWayIds=node&&exact(candidate.stopVersion,node.version)&&candidate.coordinates[0]===node.lon&&candidate.coordinates[1]===node.lat
      ? candidate.railWayIds.filter(w=>exact(candidate.wayVersions?.[w],graph.wayVersions?.get(w))&&graph.ways.get(w)?.has(candidate.stopId)): [];
    if(railWayIds.length)anchors.set(id,{...candidate,railWayIds,
      wayVersions:Object.fromEntries(railWayIds.map(w=>[w,candidate.wayVersions[w]]))});
    else withheld.set(id,'relationship-track-not-in-final-assembly');
  }
  return {...result,anchors,withheld};
}
