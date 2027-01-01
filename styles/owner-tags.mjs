// Way observations and parent claims have different scopes. Neither is
// a legal register, and the line provider may use another observation.
import {individualWayId, readStageSections, readWayPart, wayTagLookup} from './speed-tags.mjs?v=20270101-canvas-range-snapshots';
import {groupedRailwayLine} from './rail-source-catalog.mjs?v=20270101-canvas-range-snapshots';

const stages = new Set(['present','ambiguous','construction','proposed','disused','abandoned','razed','demolished','removed','former']);
const positive = n => Number.isSafeInteger(n) && n > 0;

// Keep case and all qualifications, including sources and local names.
// Only a literal owner field supplies a way owner label.
export function ownerField(key) {
  return key === 'operator' || key === 'highway' ||
    /(?:^|:|_)(?:owner|ownership|proprietor|landowner|possessor)(?:$|:|_)/i.test(key);
}

export function ownerWay(feature) {
  const {source, sourceLayer, properties:p} = feature || {};
  if (!p || groupedRailwayLine(feature) || p.osm_way_count != null || (p.osm_type && p.osm_type !== 'way')) return;
  if (source === 'ownerRail' && sourceLayer === 'railway_line_high' ||
      source === 'branchLines' && sourceLayer === 'branch_lines' ||
      source === 'inactiveRegional' && sourceLayer === 'lifecycle') return individualWayId(p);
}

function ownerSection(data, part) {
  const way = readWayPart(data, part, 'stage', 'owner-tags');
  for (const record of data.dictionary) {
    if (!stages.has(record[0][1]) || record.slice(1).some(([key]) => !ownerField(key)))
      throw new Error('Invalid owner observation');
  }
  return way;
}

export function readOwnerPart(data, part) {
  const way = readStageSections(data, part, ownerSection);
  if (!Array.isArray(data.relations)) throw new Error('Missing owner relations');
  const parents = new Map();
  let previous = 0;
  for (const record of data.relations) {
    if (!Array.isArray(record) || record.length !== 5) throw new Error('Invalid owner relation');
    const [id, version, route, owner, members] = record;
    if (!positive(id) || id <= previous || !positive(version) || !['railway','tracks'].includes(route) ||
        typeof owner !== 'string' || !owner.trim() || !Array.isArray(members) || !members.length)
      throw new Error('Invalid owner relation fields');
    previous = id;
    const claim = {id, version, route, owner};
    let last = 0;
    for (const member of members) {
      if (!positive(member) || member % data.parts !== part || member <= last)
        throw new Error('Invalid owner relation member');
      last = member;
      if (!parents.has(member)) parents.set(member, []);
      parents.get(member).push(claim);
    }
  }
  return id => ({...way(id), relations:parents.get(id) || []});
}

export function ownerRows({way, version, tags, relations, complete, oldest, newest}, properties = {}) {
  const date = [...new Set([oldest.slice(0,10), newest.slice(0,10)])].join(' to ');
  const rows = [['Owner snapshot', (complete ? '' : 'Partial · ') + date]];
  const names = new Set();
  const tile = String(properties.owner ?? '').trim();
  if (tile) names.add(tile);
  if (!tags) rows.push(['Owner tags', 'Way ' + way + ' has no match in this snapshot']);
  else {
    const {stage, owner, operator, highway} = Object.fromEntries(tags);
    rows.push(['OSM way', way + ' v' + version + ' · ' + stage]);
    if (stage === 'ambiguous' || stage !== (properties.state || 'present') ||
        (properties.osm_version != null && String(properties.osm_version) !== String(version)))
      rows.push(['Different observation', 'The map and snapshot differ in stage or version, or the stage is uncertain.']);
    rows.push(['Way owner', owner?.trim() || 'No owner name on this version of the way']);
    if (owner?.trim()) names.add(owner.trim());
    if (/^(?:yes|no|unknown|none|private|public|state|government|operator|unspecified|various)$/i.test(owner?.trim() || ''))
      rows.push(['Owner description', 'This value may describe a category without identifying an organization.']);
    if (operator?.trim()) rows.push(['Way operator', operator]);
    if (highway?.trim()) rows.push(['Shared way', 'highway=' + highway + ' · The owner may refer to the road.']);
    if (stage !== 'present') rows.push(['Ownership date', 'This way cannot establish current ownership of operating track.']);
    for (const [key,value] of tags.slice(1)) {
      if (key === 'owner' || key === 'operator' || key === 'highway') continue;
      rows.push(['Related tag', key + '=' + value]);
      if (key === 'owner:wikidata' && !/^Q[1-9]\d*(?:;\s*Q[1-9]\d*)*$/.test(value.trim()))
        rows.push(['Identifier', 'The owner reference is not a list of Wikidata item IDs.']);
    }
    if (!tile && owner?.trim()) rows.push(['Map label', 'This layer omits the owner named on the way.']);
    if (tile && !owner?.trim()) rows.push(['Map label', 'The displayed owner is absent from this version of the way.']);
  }
  for (const {id, version, route, owner} of relations) {
    rows.push(['Track relation', id + ' v' + version + ' · ' + route + ' · ' + owner]);
    names.add(owner.trim());
  }
  if (names.size > 1) rows.push(['Compare names', 'These sources give different owner labels. Scope, spelling and dates can differ.']);
  if ([...names].some(name => name.includes(';')))
    rows.push(['Listed owners', 'A list does not establish ownership shares or which section each name covers.']);
  rows.push(['Ownership limits', 'Mapped claims only. An operator or track relation cannot establish ownership of this way. Relation coverage is limited.']);
  return rows;
}

export function ownerLookup(request = fetch, timeout = 15000) {
  const lookup = wayTagLookup('owner-tags', readOwnerPart, request, timeout);
  return async (way, properties) => ownerRows(await lookup(way), properties);
}
