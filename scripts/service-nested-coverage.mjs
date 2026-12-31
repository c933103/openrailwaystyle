// A no-direct-geometry route record may be an OSM relation grouping existing
// child services rather than a missing railway. Report nested membership
// coverage explicitly without inventing geometry, changing route identity,
// or double-counting parent and child services in tiles/frequency.
import {drawnRelation,trackMember} from './service-relations.mjs';
const sorted = set => [...set].sort((a,b)=>a-b);
const nestedMember = m => m.type==='relation' && typeof m.role==='string' && !/platform|stop/.test(m.role);
const nestedIds = e => sorted(new Set((e.members??[]).filter(nestedMember).map(m=>m.ref)));
const declared = e => e?.complete === true && Array.isArray(e.members);
export function classifyNoDrawableRoutes(routes, drawable, partial, relations, routeView) {
  const conflicted=new Set(relations.relationsWithConflicts), unresolved=new Set(relations.relationsWithUnresolvedMembers), unavailable=new Set(relations.relationsWithUnavailableMemberships), unknown=new Set(relations.relationsWithUnknownProvenance);
  const records=[];
  // Bound diagnostic traversal and retained descendant lists, even if a source
  // supplies an extremely large graph. An exhausted budget is explicitly
  // unresolved, never represented. Deterministic root and child order.
  const ROOT_EDGE_LIMIT=4096, TOTAL_EDGE_LIMIT=250000;let totalEdges=0;
  for(const [key,route] of [...routes].sort(([a],[b])=>a.localeCompare(b))) {
    const view=routeView(route), id=view.relation;
    if(view.active===false||drawable.has(key))continue;
    const evidence=drawnRelation(route);
    if(!declared(evidence)||conflicted.has(id)){records.push({relation:id,status:'declaration_unavailable'});continue;}
    if(evidence.members.some(trackMember)){records.push({relation:id,status:'direct_track_undrawn'});continue;}
    const children=nestedIds(evidence);
    if(!children.length){records.push({relation:id,status:'no_track_members'});continue;}
    const seen=new Set(), visiting=new Set([id]), drawn=new Set(), missing=new Set(), undrawable=new Set(), gaps=new Set(), provenanceUnknown=new Set(unknown.has(id)?[id]:[]);
    const stack=[{id,children,index:0}];let cycle=false,truncated=false,edges=0;
    // The graph is finite, each reachable relation visited once. DFS is
    // iterative so cyclic or very deep declarations cannot overflow JS stack.
    while(stack.length){
      const frame=stack.at(-1);
      if(frame.index>=frame.children.length){visiting.delete(frame.id);seen.add(frame.id);stack.pop();continue;}
      if(edges>=ROOT_EDGE_LIMIT||totalEdges>=TOTAL_EDGE_LIMIT){truncated=true;break;}
      edges++;totalEdges++;const child=frame.children[frame.index++];
      if(visiting.has(child)){cycle=true;continue;}
      if(seen.has(child))continue;
      const childKey='r'+child,r=routes.get(childKey);if(unknown.has(child))provenanceUnknown.add(child);
      if(!r){missing.add(child);seen.add(child);continue;}
      const v=routeView(r), e=drawnRelation(r);
      if(v.active===false||!declared(e)||conflicted.has(child)){gaps.add(child);seen.add(child);continue;}
      if(drawable.has(childKey)){
        drawn.add(child);
        if(partial.has(childKey)||unresolved.has(child)||unavailable.has(child))gaps.add(child);
      }else if(e.members.some(trackMember)){undrawable.add(child);if(unresolved.has(child)||unavailable.has(child))gaps.add(child);}
      const nested=nestedIds(e);
      if(!nested.length){if(!drawable.has(childKey))undrawable.add(child);seen.add(child);continue;}
      visiting.add(child);stack.push({id:child,children:nested,index:0});
    }
    seen.delete(id);
    const represented=drawn.size>0&&!cycle&&!truncated&&!missing.size&&!undrawable.size&&!gaps.size;
    records.push({relation:id,status:represented?'represented_by_children':'nested_unresolved',nestedChildren:sorted(seen),drawableChildren:sorted(drawn),missingChildren:sorted(missing),undrawableChildren:sorted(undrawable),coverageGapChildren:sorted(gaps),provenanceUnknown:sorted(provenanceUnknown),cycle,truncated});
  }
  records.sort((a,b)=>a.relation-b.relation);
  const counts={};for(const record of records)counts[record.status]=(counts[record.status]??0)+1;
  return {schema:1,counts,records};
}
