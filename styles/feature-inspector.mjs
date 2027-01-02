import {displayName, aerialwayKind, formatSpeed, describeCurrent, osmObject, groupedRailwayLine} from './map-model.mjs?v=20270101-webgl-display-density';
import {supplyList} from './supply-list.mjs?v=20270101-webgl-display-density';
import {powerFacilityName, powerFacilityEnergyRows, powerFacilityHint} from './power-facilities.mjs?v=20270101-webgl-display-density';
import {contextDescription} from './context.mjs?v=20270101-webgl-display-density';
import {ACCESS_TAGS, accessDescription, createAccessReader} from './station-access.mjs?v=20270101-webgl-display-density';
import {CROSSING_TAGS, crossingTagValue} from './crossing-tags.mjs?v=20270101-webgl-display-density';
import {trainProtection, trainProtectionShort, CONTROL_FAMILIES, CONTROL_LEVELS} from './map-model.mjs?v=20270101-webgl-display-density';

// Canvas gives every point inside a fill zero distance to that area.
// Keep the nearest painted marker on top of it selectable. Source and
// station priority still apply. A tolerance-only hit cannot displace it.
export function orderFlatHits(hits, priority, isStation) {
  const ordered=[...hits].sort((a,b)=>priority(a,b)||a.distance-b.distance);
  const first=ordered[0];
  // A station name can be far from its anchor. A hit on its painted
  // box beats another station's search padding, but not its marker.
  // Keep the original source precedence and all alternate choices.
  if(first && isStation?.(first)){
    let exact, label;
    for(const hit of ordered){
      if(!isStation(hit))continue;
      if(Number.isFinite(hit.markerDistance) && (!exact || hit.markerDistance<exact.markerDistance))exact=hit;
      if(!label && hit.layer?.type==='symbol')label=hit;
    }
    const selected=exact??label;
    if(selected && selected!==first)ordered.unshift(...ordered.splice(ordered.indexOf(selected),1));
    return ordered;
  }
  if (first?.layer?.type!=='fill') return ordered;
  let marker;
  for (const candidate of hits) {
    if (candidate===first) break;
    if (!Number.isFinite(candidate.markerDistance)||priority(candidate,first)) continue;
    if (!marker||candidate.markerDistance<marker.markerDistance) marker=candidate;
  }
  if(marker) ordered.unshift(...ordered.splice(ordered.indexOf(marker),1));
  return ordered;
}

// Only identified railway tracks participate. A station, service or other
// higher-priority hit keeps its own inspector and selection behavior.
const trackLayer = /^(?:owner-mainline|(?:speed|infrastructure|electrification|control|gauge|loading|axle|owner|service)-(?:tracks|overview|branch-overview|metro-overview)(?:-system-[23])?|inactive-(?:regional|railways)-.+)$/;
export function trackKey(hit) {
  if (!trackLayer.test(hit?.layer?.id)) return null;
  const overview = groupedRailwayLine(hit);
  const object = !overview && osmObject(hit);
  const p = hit.properties || {};
  const id = overview ? p.id ?? p.osm_id : object?.type === 'way' ? object.id : null;
  if (id == null) return null;
  return (overview ? 'overview/' + hit.source + '/' : 'way/') + id + '/' + (p.state || 'present');
}

// Only reorder the track positions. Preserve the priority of a station,
// signal, crossing or service, and take the closest clipped copy per way.
// The subpixel tie break is independent of tile order and interface language.
export function orderTrackHits(hits, measure) {
  const tracks = [];
  for (const hit of hits) {
    const key = trackKey(hit);
    if (key) tracks.push({hit, key});
  }
  if (tracks.length < 2) return hits;
  for (const item of tracks) {
    const {direct, distance} = measure(item.hit);
    item.direct = Boolean(direct);
    item.distance = Math.round(distance * 64);
    item.current = (item.hit.properties.state || 'present') === 'present';
  }
  const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
  tracks.sort((a,b) => b.direct-a.direct || a.distance-b.distance ||
    (Number.isFinite(a.distance) && Number.isFinite(b.distance) ?
      b.current-a.current || compare(a.key,b.key) || compare(a.hit.source,b.hit.source) : 0));
  let i = 0;
  return hits.map(hit => trackKey(hit) ? tracks[i++].hit : hit);
}

export function trackChoices(hits) {
  const choices = [], seen = new Set();
  for (const hit of hits) {
    const key = trackKey(hit);
    if (!key) {
      if (!choices.length) return [];
      continue;
    }
    // Buffered tiles and parallel system strokes repeat the same way.
    if (!seen.has(key)) { choices.push(hit); seen.add(key); }
  }
  return choices.length > 1 ? choices : [];
}

// Clipped copies can come from neighbouring tiles. Group identity alone
// would also collapse distinct contributors or timetable evidence, even
// within a single route. Keep the renderer’s first choice and compare all
// scalar service attributes, independent of MVT dictionary order.
function evidenceKey(p) {
  const keys = Object.keys(p).filter(k => k !== 'atlas_han' && k !== 'atlas_zh').sort();
  return JSON.stringify(keys.map(k => [k, p[k]]));
}

export function serviceChoices(hits) {
  const choices = [], seen = new Set();
  if (hits[0]?.layer?.id !== 'service-routes') return choices;
  for (const feature of hits) {
    if (feature.layer?.id !== 'service-routes' || !feature.properties) continue;
    const p = feature.properties;
    // A previous selection or the label worker can add a location hint.
    const key = evidenceKey(p);
    if (!seen.has(key)) { choices.push(feature); seen.add(key); }
  }
  return choices.length > 1 ? choices : [];
}

// Text, circles and clipped geometry can describe the same source record.
// Keep different roles of the same OSM object independent.
function family(hit) {
  if (trackKey(hit)) return 'Track';
  if (hit.layer?.id === 'service-routes') return 'Service';
  if (hit.source === 'stationEntrances') return 'Entrance';
  if (hit.source?.startsWith('station') || hit.layer?.id?.startsWith('station-')) return 'Station';
  if (hit.source?.startsWith('platform')) return /Edges|Lengths/.test(hit.source) ? 'Platform edge' : 'Platform';
  if (/signal/i.test(hit.source)) return 'Signal';
  if (/crossing/.test(hit.layer?.id)) return 'Crossing';
  if (hit.layer?.id === 'infrastructure-street-running') return 'Street running';
  if (hit.layer?.id?.startsWith('energy-') || hit.source?.startsWith('electric')) return 'Power';
  if (hit.layer?.id?.startsWith('aerialway-')) return 'Aerialway';
  return 'Map feature';
}

export function inspectionKey(hit) {
  const track = trackKey(hit);
  if (track) return track;
  const p = hit.properties || {};
  if (hit.layer?.id === 'service-routes') return 'service/' + evidenceKey(p);
  const object = osmObject(hit);
  const id = object ? object.type + '/' + object.id : p.id ?? hit.id ?? p.osm_id;
  return JSON.stringify([family(hit), hit.source, hit.sourceLayer, id ?? evidenceKey(p), p.state]);
}

export function inspectionChoices(hits) {
  const objects = [], seen = new Set();
  for (const hit of hits) {
    const key = inspectionKey(hit);
    if (!seen.has(key)) { objects.push(hit); seen.add(key); }
  }
  if (objects.length < 2) return null;
  if (objects.every(f => family(f) === 'Track')) return {kind:'Track', choices:trackChoices(hits)};
  if (objects.every(f => family(f) === 'Service')) return {kind:'Service', choices:serviceChoices(hits)};
  return {kind:'Object', choices:objects};
}

export function serviceRelations(p) {
  function ids(value) {
    if (typeof value !== 'string') return null;
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) && parsed.length && parsed.every(id => Number.isSafeInteger(id) && id > 0)
        ? [...new Set(parsed)].sort((a, b) => a - b) : null;
    } catch { return null; }
  }
  const group = ids(p.group_relation_ids), segment = ids(p.segment_relation_ids);
  const representative = /^relation-([1-9]\d*)$/.exec(p.id || '')?.[1];
  if (!group || !segment || Number(representative) !== group[0]) return null;
  const members = new Set(group);
  if (!segment.every(id => members.has(id))) return null;
  return {group, segment, representative:group[0]};
}

function serviceLabel(feature, language) {
  const p = feature.properties;
  const name = displayName(p, language) || p.ref || 'Unnamed service';
  const ids = serviceRelations(p)?.segment;
  const source = ids ? (ids.length > 1 ? 'Relations ' : 'Relation ') + ids.slice(0, 3).join(', ') +
    (ids.length > 3 ? ' +' + (ids.length - 3) : '') : 'Segment sources unavailable';
  return name + ' · ' + source;
}

export function serviceSelector(document, choices, current, language, onSelect) {
  return segmentSelector(document, choices, current, onSelect, 'Service', feature => serviceLabel(feature, language));
}

function trackLabel(feature, language) {
  const p = feature.properties;
  const name = displayName(p, language) || p.ref || p.feature || p.railway || 'Track';
  const identity = feature.layer?.id === 'owner-mainline' ? 'Atlas · ' + p.owner : groupedRailwayLine(feature) ? 'Overview line' : `Way ${osmObject(feature).id}`;
  return [name, p.state && p.state !== 'present' && p.state, identity].filter(Boolean).join(' · ');
}

export function trackSelector(document, choices, current, language, onSelect) {
  return segmentSelector(document, choices, current, onSelect, 'Track', feature => trackLabel(feature, language));
}

export function objectSelector(document, choices, current, language, onSelect) {
  return segmentSelector(document, choices, current, onSelect, 'Object', feature => {
    const kind = family(feature), p = feature.properties;
    if (kind === 'Track') return kind + ' · ' + trackLabel(feature, language);
    if (kind === 'Service') return kind + ' · ' + serviceLabel(feature, language);
    const object = osmObject(feature);
    const identity = object && object.type + ' ' + object.id;
    const name = displayName(p, language) || p.ref || p.power_method_label || p.feature || p.railway;
    return [kind, name, identity].filter(Boolean).join(' · ');
  });
}

function segmentSelector(document, choices, current, onSelect, kind, describe) {
  const label = document.createElement('label'), select = document.createElement('select');
  label.className = kind.toLowerCase() + '-choices';
  const title = kind === 'Object' ? 'Objects' : kind + ' segments';
  label.textContent = `${title} here (${choices.length})`;
  for (const [i, feature] of choices.entries()) {
    const option = document.createElement('option');
    // Distinguish alternatives even when their names and source IDs agree.
    option.textContent = (kind !== 'Track' ? (i + 1) + '. ' : '') + describe(feature);
    option.selected = feature === current;
    select.append(option);
  }
  select.addEventListener('change', () => {
    const next = choices[select.selectedIndex];
    if (next && next !== current) onSelect(next);
  });
  label.append(select);
  return label;
}

// The extractor aligns the second frequency before deduplicating voltages.
// Never zip the display list to a raw tag or copy the first frequency.
export function powerSupplyRows(p) {
  const numeric = n => Number.isFinite(n) && n >= 0 ? n : undefined;
  const voltage = numeric(p.voltage), frequency = numeric(p.frequency);
  const second = numeric(p.voltage_secondary);
  const rows = [];
  if (voltage !== undefined && second !== undefined) {
    const supply = (v, hz) => hz === undefined ? `${v} V, current type unknown`
      : hz === 0 ? `${v} V DC` : `${v} V AC ${hz} Hz`;
    rows.push(['First supply', supply(voltage, frequency)],
      ['Second supply', supply(second, numeric(p.frequency_secondary))]);
    const extra = String(p.voltages_secondary || '').split(';').filter(v => v && Number(v) !== second);
    if (extra.length) rows.push(['Further voltages', extra.map(v => `${v} V`).join(', ')]);
  } else {
    rows.push(['Current', describeCurrent(voltage, frequency)], ['Voltage', voltage],
      ['Frequency', frequency === undefined ? undefined : `${frequency} Hz`],
      ['Secondary voltages', p.voltages_secondary]);
  }
  // Raw OSM strings may be unpaired lists, non-electrical terms or
  // unprefixed evidence on a future method. Keep them separate from units.
  if (typeof p.voltage === 'string') rows.push(['Voltage tag', p.voltage]);
  if (typeof p.frequency === 'string') rows.push(['Frequency tag', p.frequency]);
  return rows.filter(([,value]) => value !== undefined && value !== null && value !== '');
}

// A static overview carries the list for the state selected by its
// converter. Legacy and provider tiles may supply only the primary pair.
export function trackSupplyRows(p) {
  const stage = p.electrification_state;
  const planned = stage === 'construction' || stage === 'proposed';
  const voltage = p.supply_voltage, frequency = p.supply_frequency;
  if (!(stage === 'present' || planned) || !(typeof voltage === 'string' || typeof frequency === 'string')) {
    return [['Current', describeCurrent(p.voltage, p.frequency)],
      ['Planned current', stage === 'present' ? undefined : describeCurrent(p.future_voltage, p.future_frequency)]];
  }
  const rows = powerSupplyRows(supplyList(voltage, frequency))
    .filter(([key]) => !['Voltage', 'Frequency'].includes(key));
  if (voltage) rows.push(['Voltage tag', voltage]);
  if (frequency) rows.push(['Frequency tag', frequency]);
  if (!planned) return rows;
  const label = stage === 'proposed' ? 'Proposed' : 'Construction';
  return rows.map(([key, value]) => [label + ' ' + key.toLowerCase(), value]);
}

// Only the Atlas detail tile identifies the railway ways sharing a node.
// The overview's zoom flag and a provider's equipment symbol do not.
const crossingLinks = new Map([
  ['track', 'Shares a node with mapped track'],
  ['mixed', 'Shares a node with mapped track and other railway features'],
  ['other', 'Only other railway features share this node'],
  ['unlinked', 'No railway way shares this node in the snapshot'],
]);

// DOM helpers shared by the feature inspector and train-protection legend.
export function createInspectorRows(textNode) {
function row(dl, label, value) {
  if (value === undefined || value === null || value === '') return;
  const cell = textNode('dd', String(value));
  dl.append(textNode('dt', label), cell);
  return cell;
}
function controlSystemLabel(code) {
  const system = trainProtection(code), family = system && CONTROL_FAMILIES[system[2]];
  // A nominal colour or an unspecified level gives no transmission method.
  const level = system && !family?.fixedColor && !['etcs','ctcs'].includes(code) && CONTROL_LEVELS[system[3]];
  const description = code === 'yes' ? 'Train protection is recorded without naming a system.' : system
    ? [system[1], level, code !== 'none' && family?.note].filter(Boolean).join(' · ')
    : `${code} · Recorded system; classification is not available`;
  const details = textNode('details', '', 'system-label');
  const summary = textNode('summary', trainProtectionShort(code)); summary.title = description;
  details.append(summary, textNode('p', description, 'system-description'));
  return details;
}
function controlSystemRow(dl, label, codes) {
  if (!codes.length) return;
  const values = textNode('dd', '', 'system-list');
  for (const code of codes) values.append(controlSystemLabel(code));
  dl.append(textNode('dt', label), values);
}
  return {row, controlSystemLabel, controlSystemRow};
}

export function createFeatureInspector({document, $, textNode, row, settings, osmLink,
  signalSources, getCurrentFeature, nearestCrossing, crossingDataHasTags, readAccess=createAccessReader()}) {
function showAerialwayDetails(feature) {
  const p = feature.properties, panel = $('detail-content'), dl = document.createElement('dl');
  panel.replaceChildren(textNode('div', 'AERIALWAY', 'eyebrow'), textNode('h2', displayName(p, settings.language) || 'Unnamed aerialway'));
  row(dl, 'Kind', aerialwayKind(p.aerialway)?.label);
  row(dl, 'Type', p.aerialway?.replaceAll('_', ' '));
  row(dl, 'Owner', p.owner);
  row(dl, 'Maximum speed', typeof p.maxspeed === 'number' ? formatSpeed({maxspeed: p.maxspeed}, settings.units).mapped : undefined);
  panel.append(dl);
  osmLink(panel, feature);
  $('details').hidden = false;
}

async function entranceDetails(feature, dl, message) {
  const object = osmObject(feature);
  if (object?.type !== 'node') {
    message.textContent='No entrance node ID available for this marker.';
    return;
  }
  const stillSelected = () => getCurrentFeature() === feature && $('detail-content').contains(dl);
  try {
    const {node,oldest,newest} = await readAccess(Number(object.id));
    if (!stillSelected()) return;
    const dates = [...new Set([oldest,newest].map(s=>s.slice(0,10)))].join(' to ');
    row(dl,'Atlas source dates',dates);
    if (!node) {
      message.textContent='No matching entrance node in the Atlas snapshot. The marker may be from another date.';
      return;
    }
    const {version,kind,tags} = node;
    message.textContent=accessDescription(tags);
    row(dl,'Atlas record',`${kind === 'subway' ? 'Subway' : 'Train station'} · node ${object.id} v${version}`);
    for (const [key,label] of Object.entries(ACCESS_TAGS)) row(dl,label,tags[key]);
    if (node.areas === undefined) {
      row(dl,'Stop areas','Membership unavailable in this snapshot.');
    } else if (!node.areas.length) {
      row(dl,'Stop areas','No direct membership in this extract. Other stop areas may be missing.');
    } else {
      for (const {id,version,name,role} of node.areas) {
        row(dl,'Stop area',[name, `relation ${id} v${version}`, role && `role ${role}`].filter(Boolean).join(' · '));
      }
      row(dl,'Coverage','Stop areas may be missing. Membership does not establish a walking route or access permission.');
    }
  } catch {
    if (stillSelected()) message.textContent='Atlas access details unavailable. Check the linked OpenStreetMap node.';
  }
}
function showRailwayPointDetails(feature) {
  const p=feature.properties,signal=signalSources().includes(feature.source),panel=$('detail-content');
  panel.replaceChildren(textNode('div',signal?'RAILWAY SIGNAL':'STATION ACCESS','eyebrow'));
  panel.append(textNode('h2',signal?(p.ref?`Signal ${p.ref}`:'Railway signal'):(p.label||'Station access point')));
  const dl=document.createElement('dl');
  row(dl,signal?'Reference':'Entrance label',signal?p.ref:p.label);
  if(signal){
    row(dl,'Caption',p.caption);
    const categories=[...new Set(Array.from({length:12},(_,i)=>p[`category${i}`]).filter(Boolean))];
    row(dl,'Mapped functions',categories.map(v=>String(v).replaceAll('_',' ')).join(', '));
    const inactive=[...new Set(Array.from({length:12},(_,i)=>p[`deactivated${i}`]===true?p[`category${i}`]:null).filter(Boolean))];
    row(dl,'Inactive components',inactive.map(v=>String(v).replaceAll('_',' ')).join(', '));
    // The tile angle is derived from the nearest mapped line. Only an
    // explicit both-directions flag establishes two-way applicability.
    if (p.direction_both===true) row(dl,'Direction of travel','Both directions');
    else if (Number.isFinite(p.azimuth)) {
      const degrees=Math.round((p.azimuth%360+360)%360)%360;
      row(dl,'Estimated travel direction',`${degrees}° clockwise from north`);
      row(dl,'Basis','The provider uses a nearby track. The track or direction may be wrong.');
    } else row(dl,'Direction of travel','Unavailable in this source');
  }
  if (!signal) {
    const message=textNode('p','Checking the Atlas entrance snapshot…','small');
    message.setAttribute('role','status');
    panel.append(message);
    void entranceDetails(feature,dl,message);
  }
  panel.append(dl,textNode('p',signal?'A mapped signal location and its recorded functions. The marker does not show a live signal aspect.':'The marker and access details can have different dates. Check local signs for permitted directions, opening times and step-free routes.','small'));
  osmLink(panel,feature);$('details').hidden=false;
}
function showPowerFacilityDetails(feature) {
  const p=feature.properties, panel=$('detail-content'), network=feature.source?.startsWith('energyNetwork');
  const label=network?String(p.energy_kind||'Energy supply').replaceAll('_',' '):feature.source==='electricSubstations'?'Traction substation':feature.source==='electricCatenary'?(p.feature==='portal'?'Catenary portal':'Catenary mast'):powerFacilityName(p);
  // A siding can serve a site without establishing who uses its output.
  const heading=network&&p.supply_tier!=='trackside'
    ? (p.supply_tier==='rail_served'?'RAIL-RELATED SITE':'ENERGY NETWORK')
    : (powerFacilityHint(p)?'ELECTRICITY FACILITY':'RAILWAY ENERGY SUPPLY');
  panel.replaceChildren(textNode('div',heading,'eyebrow'),textNode('h2',displayName(p,settings.language)||p.ref||label));
  const dl=document.createElement('dl');
  row(dl,'Type',label); row(dl,'Status',p.power_state||(feature.source==='electricSubstations'?'Not recorded':'present')); row(dl,'Reference',p.ref);
  row(dl,'Operator',p.operator); row(dl,'Owner',p.owner); row(dl,'Voltage',p.voltage); row(dl,'Frequency',p.frequency!==undefined&&p.frequency!==null&&p.frequency!=='' ? `${p.frequency} Hz` : undefined);
  for(const [label,value] of powerFacilityEnergyRows(p))row(dl,label,value);
  row(dl,'Output',p['plant:output:electricity'] || p['generator:output:electricity']); row(dl,'Capacity',p.capacity);
  row(dl,'Charging output',p['charging_station:output']);row(dl,'Rail vehicle charging',p.train || p.tram || p.light_rail || p.subway);
  for(const [key,value] of Object.entries(p))if(/^socket:/.test(key))row(dl,key,value);
  row(dl,'Mapped as',p.railway || p.power || p.man_made || p.amenity); panel.append(dl); osmLink(panel,feature);
  $('details').hidden=false;
}
function showInfrastructureContext(feature, resolved = showInfrastructureContext) {
  const p=feature.properties,crossing=feature.sourceLayer==='points_of_interest';
  const panel=$('detail-content');panel.replaceChildren(textNode('div','RAILWAY INFRASTRUCTURE','eyebrow'));
  // An overview dot (crossings merged per tile, without ids): the nearest
  // crossing in the detailed crossing tiles.
  if(feature.sourceLayer==='level_crossings' && !Number.isInteger(feature.id) && feature.clickLngLat) {
    const pending=feature;
    nearestCrossing(feature.clickLngLat).then(found => {
      if (getCurrentFeature() === pending) resolved(found ? {...pending, ...found} : {...pending, clickLngLat:null});
    });
    return;
  }
  // The detail tile can carry a track association without equipment tags.
  if(feature.sourceLayer==='level_crossings') {
    const tram=p.railway==='tram_crossing'||p.railway==='tram_level_crossing';
    const heading=tram?(p.kind==='foot'?'Pedestrian tram crossing':'Road tram crossing'):
      (p.kind==='foot'?'Pedestrian level crossing':'Road level crossing');
    panel.append(textNode('h2',heading));
    osmLink(panel,feature);
    if(Number.isInteger(feature.id)) {
      const link=crossingLinks.get(p.track_link);
      const association=document.createElement('dl');
      if(tram)row(association,'Mapped as','railway='+p.railway);
      row(association,'Railway link',link||'Unavailable in this snapshot');
      panel.append(association);
      if(link)panel.append(textNode('p','Track here means a mapped track type without a flag for planned, unfinished or former use. A shared node cannot confirm train service or safe passage.','small'));
      if(tram)panel.append(textNode('p','A mapped road and tram intersection may be part of a shared street. Check the actual crossing and local restrictions.','small'));
      // The crossing snapshot's detail tiles carry the tags themselves.
      const dl=document.createElement('dl');
      dl.className='crossing-tags';
      for(const [key,label] of CROSSING_TAGS) row(dl,label,crossingTagValue(key,p[key]));
      if(p.tags_unreadable) panel.append(textNode('p','This crossing\'s tags could not be read into the map data; the crossing on OpenStreetMap shows them.','small'));
      else if(dl.children.length) panel.append(dl,textNode('p','From the crossing\'s OpenStreetMap tags; absence of a tag does not prove absence of equipment.','small'));
      else {
        const note=textNode('p','','small');panel.append(note);
        crossingDataHasTags().then(tags=>{note.textContent=tags?'No equipment is tagged on this crossing in OpenStreetMap.':'Equipment details come with the next crossing data update; the crossing on OpenStreetMap shows them now.';});
      }
    } else panel.append(textNode('p','Zoom in to pick out a single crossing.','small'));
    $('details').hidden=false;
    return;
  }
  panel.append(textNode('h2',crossing ? (p.feature==='general/crossing'?'Pedestrian level crossing':'Road level crossing') : 'Track in shared roadway'));
  const dl=document.createElement('dl');row(dl,'Name',displayName(p,settings.language));row(dl,'Reference',p.ref);
  if(crossing) {
    row(dl,'Railway link','Unavailable in this provider tile');
    row(dl,'Mapped equipment',p.feature?.includes('light-barrier')?'Lights and barriers':p.feature?.includes('barrier')?'Barriers':p.feature?.includes('light')?'Lights':'No equipment specified in the tile');
  } else {row(dl,'Evidence',p.evidence);row(dl,'Access',p.access);row(dl,'Vehicle access',p.motor_vehicle);}
  panel.append(dl,textNode('p',crossing?'Equipment details follow the mapped feature; absence of a tag does not prove absence of equipment.':'Only explicitly mapped shared roadway is highlighted. Untagged street running can be missing.','small'));
  osmLink(panel,feature);
  $('details').hidden=false;
}
function showContextDetails(feature) {
  const p = feature.properties, category = contextDescription(p,feature.sourceLayer);
  const panel = $('detail-content'); panel.replaceChildren();
  panel.append(textNode('div',category?.group === 'transport' ? 'TRANSPORT FACILITY' : category?.group === 'constraints' ? 'PLANNING CONTEXT' : 'PASSENGER DESTINATION','eyebrow'));
  panel.append(textNode('h2',displayName(p,settings.language) || category?.label || 'Mapped area'));
  const dl = document.createElement('dl');
  row(dl,'Type',category?.label || p.subclass || p.class);
  row(dl,'Mapped as',p.subclass || p.class);
  row(dl,'Airport code',p.iata || p.icao);
  row(dl,'Reference',p.ref);
  row(dl,'Access',p.access);
  panel.append(dl);
  panel.append(textNode('p',category?.group==='constraints'?'Mapped boundaries and sites provide planning context. Consult the responsible authority for jurisdiction, access and development requirements.':'Mapped facilities and land use show potential trip destinations, not measured passenger demand.','small'));
  osmLink(panel, feature);
  $('details').hidden = false;
}
  return {showAerialwayDetails, showRailwayPointDetails, showPowerFacilityDetails, showInfrastructureContext, showContextDetails};
}
