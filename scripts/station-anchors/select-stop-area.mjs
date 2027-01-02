// Regional proof only. Keep compact revision receipts for every raw relation,
// including non-stop-areas and areas outside the clipped station inventory.
// Never load stop-node geometry for an unrelated relation.
import {createHash} from 'node:crypto';
const kinds = new Set(['node','way','relation']);
const roles = new Set(['','station']);
const stopRoles = new Set(['stop','stop_entry_only','stop_exit_only']);
const id = (type,n) => kinds.has(type) && Number.isSafeInteger(n) && n > 0
  ? `${type}-${n}` : null;
export const regionalRelationLimit=2_000_000;
export async function selectRailStopAreas(relations, stationIds, active) {
  const selected=[], relationRevisions=[];
  for await (const area of relations) {
    if(area.type!=='relation'||!id(area.type,area.id)||!Array.isArray(area.members))
      throw Error('Invalid raw regional relation');
    if(relationRevisions.length>=regionalRelationLimit)throw Error('Regional relation evidence exceeds bounded inventory');
    const usable=area.tags?.public_transport==='stop_area'&&active(area);
    const revision=Number.isSafeInteger(area.version)&&area.version>0?area.version:null;
    // Non-areas and inactive areas explicitly invalidate old membership proof.
    // Full typed membership (including order and roles) detects contradictory
    // same-revision contents and changes even when the station is clipped out.
    const proof=usable?createHash('sha256').update(JSON.stringify(
      area.members.map(m=>[m.type,m.ref,m.role]))).digest('hex'):null;
    // Keep typed potential station members even when no station is in this
    // region's clipped inventory. Geometry is still loaded only for selected areas.
    const members=usable?[...new Set(area.members.filter(m=>roles.has(m.role))
      .map(m=>id(m.type,m.ref)).filter(Boolean))].sort():[];
    // Retain typed potential stop owners without reading unrelated node geometry.
    // These raw stop roles are uncertainty witnesses, never positive anchors.
    const stops=usable?[...new Set(area.members.filter(m=>m.type==='node'&&stopRoles.has(m.role))
      .map(m=>id(m.type,m.ref)).filter(Boolean))].sort():[];
    relationRevisions.push([area.id,revision,proof,members,stops]);
    if(usable&&area.members.some(m=>roles.has(m.role)&&stationIds.has(id(m.type,m.ref))))
      selected.push(area);
  }
  return {selected,relationRevisions};
}
