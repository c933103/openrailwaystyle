import {getActiveStopGraph} from './inspect-graph.mjs';
import {active,stopAllowsRailMode,trackAllowsRailMode} from './served-track.mjs';

// Supplemental proof in the final assembly, not proof of which station is
// served. The relation from the original native input still decides that.
export async function requireFinalTrackMembership(result, assembledPbf,
  {stationModes,readGraph=getActiveStopGraph}={}) {
  if(!result.anchors.size)return result;
  const stops=new Set(),ways=new Set();
  for(const x of result.anchors.values()){
    stops.add(x.stopId);
    for(const id of x.railWayIds)ways.add(id);
  }
  // Read every raw stop member of the positively proved areas, not just
  // the selected stop. Shared area arrays avoid multiplying the receipt
  // size by the number of stations. Missing nodes never prove exclusion.
  for(const members of result.areaStopIds?.values()??[])
    for(const stopId of members)stops.add(stopId);
  const graph=await readGraph(assembledPbf,stops,ways);
  const anchors=new Map(),withheld=new Map(result.withheld);
  for(const [id,candidate] of result.anchors){
    const node=graph.stops.get(candidate.stopId);
    const mode=stationModes?.get(id);
    // An overlapping extract can replace the stop without moving it or its track.
    const eligible=node?.type==='node'&&node.tags?.public_transport==='stop_position'&&active(node)&&stopAllowsRailMode(node,mode);
    const railWayIds=eligible&&candidate.coordinates[0]===node.lon&&candidate.coordinates[1]===node.lat
      ? candidate.railWayIds.filter(id=>{
          const way=graph.ways.get(id);
          return way?.nodes.has(candidate.stopId)&&trackAllowsRailMode(way.kind,node,mode);
        }): [];
    if(!railWayIds.length){withheld.set(id,'relationship-track-not-in-final-assembly');continue;}
    const areas=candidate.proofAreaIds;
    const excludedProved=Array.isArray(areas)&&areas.length>0&&areas.every(area=>{
      const members=result.areaStopIds?.get(area);
      return Array.isArray(members)&&members.every(stopId=>{
        if(stopId===candidate.stopId)return true;
        const other=graph.stops.get(stopId);
        // A current, identified node that cannot serve this station mode
        // or is inactive is safe to exclude. Otherwise even a missing
        // known rail way is insufficient: other final tracks could serve it.
        return other?.type==='node'&&(!active(other)||!stopAllowsRailMode(other,mode));
      });
    });
    if(!excludedProved){withheld.set(id,'excluded-stop-not-proved-in-final-assembly');continue;}
    anchors.set(id,{...candidate,railWayIds});
  }
  return {...result,anchors,withheld};
}
