import {TRACKS, flaggedTrackState} from './lifecycle.mjs';
import {wayPartitions} from './speed-tags.mjs';
import {SPEED_PARTS} from '../styles/speed-tags.mjs';
import {ownerField, readOwnerPart} from '../styles/owner-tags.mjs';

const tracks = new Set(TRACKS);

// Match the detail provider's possible track-parent path. This is
// contextual evidence even where a way has no owner of its own.
export function isOwnerRelation({type, tags}) {
  return type === 'relation' && tags?.type === 'route' &&
    (tags.route === 'railway' || tags.route === 'tracks') && Boolean(tags.owner?.trim());
}

export function ownerRecords() {
  const parents = Array.from({length:SPEED_PARTS}, () => []);
  const store = wayPartitions(readOwnerPart, 'owner-tags', part => ({relations:parents[part]}));
  const totals = {schema:1, parts:SPEED_PARTS, ways:0, withOwner:0, relations:0, memberships:0};

  // Retain an explicit record for ways without any owner claim too.
  function add(id, version, stage, tags) {
    const keys = Object.keys(tags).filter(ownerField).sort();
    store.add(id, version, [['stage',stage], ...keys.map(key => [key,tags[key]])]);
    totals.ways++;
    if (tags.owner?.trim()) totals.withOwner++;
  }
  function onWayTags(id, version, tags) {
    if (!tracks.has(tags.railway)) return;
    const flag = flaggedTrackState(tags);
    add(id, version, flag === null ? 'ambiguous' : flag || 'present', tags);
  }
  function onStage(id, version, stage, tags) {
    if (!tracks.has(tags.railway)) add(id, version, stage, tags);
  }

  // OSM ways have already streamed through by the time their relations
  // arrive. Partition these separately, retaining every candidate once.
  function onRelation(relation) {
    if (!isOwnerRelation(relation)) return;
    const {id, version, tags, members} = relation;
    const parts = new Map();
    for (const {type, ref, role} of members) {
      if (type !== 'way' || role !== '') continue;
      const part = ref % SPEED_PARTS;
      if (!parts.has(part)) parts.set(part, new Set());
      parts.get(part).add(ref);
    }
    if (parts.size) totals.relations++;
    for (const [part, ways] of parts) {
      totals.memberships += ways.size;
      parents[part].push([id, version, tags.route, tags.owner, [...ways].sort((a,b) => a - b)]);
    }
  }
  return {onWayTags, onStage, onRelation, totals, write:store.write};
}
