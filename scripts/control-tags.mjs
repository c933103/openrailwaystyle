import {TRACKS, STATES, flaggedTrackState} from './lifecycle.mjs';
import {wayPartitions} from './speed-tags.mjs';
import {SPEED_PARTS} from '../styles/speed-tags.mjs';
import {controlField, readControlPart} from '../styles/control-tags.mjs';

const tracks = new Set([...TRACKS, 'preserved', 'miniature']);

// Keep rows even for ways with no recognized key, so an absent match
// cannot look like a negative. The two callbacks run in OSM ID order.
export function controlRecords() {
  const store = wayPartitions(readControlPart, 'control-tags');
  const totals = {schema:1, parts:SPEED_PARTS, ways:0, withControlKeys:0};
  function add(id, version, stage, tags) {
    const keys = Object.keys(tags).filter(controlField).sort();
    store.add(id, version, [['stage',stage], ...keys.map(key => [key, tags[key]])]);
    totals.ways++;
    if (keys.length) totals.withControlKeys++;
  }
  function onWayTags(id, version, tags) {
    if (!tracks.has(tags.railway)) return;
    const flag = !TRACKS.includes(tags.railway) && STATES.some(s => tags[s] === 'yes') ? null : flaggedTrackState(tags);
    add(id, version, flag === null ? 'ambiguous' : flag || 'present', tags);
  }
  function onStage(id, version, stage, tags) {
    if (!tracks.has(tags.railway)) add(id, version, stage, tags);
  }
  return {onWayTags, onStage, totals, write:store.write};
}
