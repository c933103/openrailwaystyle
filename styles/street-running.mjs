const ACTIVE_RAIL=['rail','tram','light_rail','narrow_gauge'];
export const INACTIVE_RAIL=['proposed','construction','disused','abandoned','razed','demolished','removed'];

// Deployed tiles can predate the selection rule. A highway's embedded_rails
// describes the rails in its surface, and can outlive the line itself.
// A prefixed historical tag alone does not contradict a reopened line.
export function streetStateFilter() {
  return ['all',
    ['!', ['in', ['get','railway'], ['literal', INACTIVE_RAIL]]],
    ['any', ['!', ['in', ['get','railway'], ['literal', ACTIVE_RAIL]]],
      ['all', ...INACTIVE_RAIL.map(state=>['!=', ['get',state], 'yes'])]]];
}
const ROAD=['motorway','trunk','primary','secondary','tertiary','residential','unclassified','living_street','service','road','track','busway','motorway_link','trunk_link','primary_link','secondary_link','tertiary_link'];
function streetEvidence(tags) {
  const transitAllowed=['bus','psv','taxi'].some(key=>['yes','designated','permissive','destination','private'].includes(tags[key]));
  // OSM access tags inherit: motor_vehicle falls back to vehicle, then to
  // access, so access=no or vehicle=no bars road vehicles unless a more
  // specific tag allows them (or buses, taxis or public transport).
  const motorAccess=[tags.motor_vehicle,tags.vehicle,tags.access].find(value=>value!==undefined);
  if((motorAccess==='no' && !transitAllowed) || tags.area==='yes') return null;
  if(ACTIVE_RAIL.includes(tags.railway) && tags.embedded==='yes') return 'Railway tagged embedded=yes';
  if(ROAD.includes(tags.highway) && ACTIVE_RAIL.some(t=>(tags.embedded_rails||'').split(';').map(value=>value.trim()).includes(t))) return 'Road tagged embedded_rails='+tags.embedded_rails;
  return null;
}

export function streetStateConflict(tags) {
  return INACTIVE_RAIL.includes(tags.railway) ||
    (ACTIVE_RAIL.includes(tags.railway) && INACTIVE_RAIL.some(state=>tags[state]==='yes'));
}

export function streetRunning(tags) {
  return streetStateConflict(tags) ? null : streetEvidence(tags);
}

export function withheldStreetEvidence(tags) {
  return streetStateConflict(tags) && Boolean(streetEvidence(tags));
}
