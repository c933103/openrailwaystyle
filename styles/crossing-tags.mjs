// The level-crossing tags shown in the details panel. The crossing snapshot
// (scripts/crossing-data.mjs) carries exactly these in its detail tiles, so
// a click needs no request.
export const CROSSING_TAGS = [['crossing:barrier','Barriers'],['crossing:light','Lights'],['crossing:bell','Bells'],['crossing:activation','Activation'],
  ['crossing:supervision','Supervision'],['crossing:on_demand','On demand'],['crossing:saltire','Saltire (St Andrew\'s cross)'],['crossing:chicane','Chicane'],
  ['crossing','Crossing type'],['access','Access'],['ref','Reference'],['name','Name'],['description','Description']];

// Both Atlas builders retain the Overpass CSV field in the detail tile.
// Decode exactly one layer and only if it could have come from that writer.
export function crossingTagValue(key, raw) {
  if (typeof raw !== 'string') return;
  let text = raw;
  if (raw.startsWith('"') && raw.endsWith('"')) {
    const body = raw.slice(1, -1);
    if (/[\n,"]/.test(body) && !body.replaceAll('""', '').includes('"')) {
      text = body.replaceAll('""', '"');
    }
  }
  if (key === 'name' || key === 'description' || key === 'ref') return text;
  return text.replaceAll('_', ' ').replaceAll(';', ', ');
}
