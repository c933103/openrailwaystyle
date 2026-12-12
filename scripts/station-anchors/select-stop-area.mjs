// Regional proof only. The primary rendered station-point data is unchanged.
// Stream only raw regional relation records against the already validated
// station inventory and load stop-node references only for matching areas.
const kinds = new Set(['node','way','relation']);
const roles = new Set(['','station']);
const id = (type,n) => kinds.has(type) && Number.isSafeInteger(n) && n > 0
  ? `${type}-${n}` : null;
export async function selectRailStopAreas(relations, stationIds) {
  const selected=[];
  for await (const area of relations) {
    if(area.type!=='relation'||area.tags?.public_transport!=='stop_area'||
        !id(area.type,area.id)||!Array.isArray(area.members))continue;
    if(!area.members.some(m=>roles.has(m.role)&&stationIds.has(id(m.type,m.ref))))continue;
    selected.push(area);
  }
  return selected;
}
