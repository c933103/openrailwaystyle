// The axle-load lookup, made the same way whether its rows came from Overpass
// (build-axle-load-list.mjs) or from the Geofabrik extracts
// (build-extract-axle-load.mjs): one value per way, the way's axle_load,
// maxaxleload and railway:track_class, trimmed, plus which axle system its
// track class follows (Finland's own, or the European one).
import {STATES} from './lifecycle.mjs';
import {encodeLoadingGauges} from '../styles/loading-gauge-list.mjs';

// Track forms can carry physical limits even without main-line traffic.
// Preserved is a legacy track value. Neither it nor a freight category
// establishes that a particular train currently operates on the way.
export const AXLE_RAILWAYS = Object.freeze([
  'rail', 'narrow_gauge', 'light_rail', 'subway', 'monorail', 'funicular',
  'tram', 'miniature', 'preserved',
]);
// A way can keep its ordinary railway value during construction or after
// closure. Even conflicting whole-way flags leave no safe current join.
// A prefixed attribute alone may refer to an earlier alignment.
const tracks=new Set(AXLE_RAILWAYS);
export const capacityTrack = tags => tracks.has(tags.railway) && !STATES.some(state=>tags[state]==='yes');
export const AXLE_RAIL_FILTER = `[railway~"^(${AXLE_RAILWAYS.join('|')})$"]` +
  STATES.map(state=>'['+state+'!="yes"]').join('');

// rows: [way id, axle_load, maxaxleload, railway:track_class, highway], each value a
// string ('' for none); finnish: the ids of the ways with a track class in
// Finland. Returns the published lookup.
export function axleLookup(rows, finnish, {updated, source}) {
  // Keep the road context with the limit it qualifies. A missing field
  // means the source did not check, an empty string means no highway tag.
  const values = rows.map(([id, capacity, maximum, category, highway]) => [id, JSON.stringify({...(capacity && {axle_load: capacity}),
    ...(maximum && {maxaxleload: maximum, axle_highway: highway}),
    ...(category && {track_class: category}), axle_system: finnish.has(id) ? 'fi' : 'en'})]);
  return {...encodeLoadingGauges(values), updated, ways: values.length, finnishWays: finnish.size, source};
}
