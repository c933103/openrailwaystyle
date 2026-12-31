import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {CONTEXT_CATEGORIES} from '../styles/context.mjs';

const style = JSON.parse(await readFile(new URL('../styles/world.style.json', import.meta.url)));
const baseline = JSON.parse(await readFile(new URL('./fixtures/style-composition-baseline.json', import.meta.url)));

// Object property order does not affect MapLibre rendering; array order does.
// Only atlas:* metadata may be introduced by this migration. All source URLs,
// filters, expressions, zoom limits, symbol settings and array orders remain
// part of the contract. Empty metadata from adding atlas:* keys is equivalent
// to absent metadata.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  const result = {};
  for (const key of Object.keys(value).sort()) {
    if (key === 'metadata') {
      const metadata = Object.fromEntries(Object.entries(value.metadata).filter(([name]) => !name.startsWith('atlas:')));
      if (Object.keys(metadata).length) result.metadata = canonical(metadata);
    } else result[key] = canonical(value[key]);
  }
  return result;
}

// New independently tested overlays retain every historical source/layer byte
// and their relative order. Their schema and paint are in power-methods.test,
// electricity-signals.test, energy-network-client.test, tram-crossings.test
// and heritage.test.
const addedSources=new Set(['tramCrossings','heritageDetail','energyNetworkOverview','energyNetworkContext','energyNetworkDetail','energyNetworkEquipment','railReference','electricMethods','electricSignals','electricCatenary','conveying','aerialways','terrain3d']);
const addedLayers=new Set(['infrastructure-tram-crossings',...['area','edge','area-label'].map(part=>'context-constraints-heritage-detail-'+part),'infrastructure-basemap-reference',...['overview','context','detail','equipment'].flatMap(tier=>['','-former'].flatMap(state=>['areas','civil-outlines','rail-outlines',...['grid','cable','traction','fuel','hydrogen','water','coal','other'].map(id=>id+'-lines'),'points','badges'].map(shape=>`energy-${tier}${state}-${shape}`))),'aerialway-names','conveying-lines','conveying-arrows','conveying-arrows-back','infrastructure-rack',...['cableway','lift'].flatMap(id=>[`aerialway-${id}-cable`,`aerialway-${id}-ticks`]),'electrification-conductor-rails','electrification-charging-points','electrification-charging-names','electrification-former-conductor-rails','electrification-former-charging-points','electrification-former-charging-names',...['supply-areas','supply-outlines','charging-areas','charging-outlines'].flatMap(id=>[`electrification-${id}`,`electrification-former-${id}`]),'electrification-catenary-masts','electrification-catenary-portals','electrification-catenary-references','electrification-signal-points','electrification-former-signal-points',...['dual-voltage-primary','dual-voltage-secondary','trolley-contact','rigid-contact','steam-propulsion','maglev-propulsion','battery-propulsion','hydrogen-propulsion','fourth-rails','ground-supply','inductive-supply','linear-motors','rack-traction','cable-traction','provider-rack','provider-cable'].flatMap(id=>[`electrification-${id}`,`electrification-former-${id}`])]);
const digest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

function rootContract(value) {
  const {layers, sources, ...root} = structuredClone(value);
  // The migration deliberately corrects the project's description. This
  // prose is not a renderer input; every other non-atlas metadata key stays.
  if (root.metadata) delete root.metadata.description;
  return canonical(root);
}

test('composition preserves root rendering settings and non-atlas metadata', () => {
  assert.deepEqual(rootContract(style), baseline.root);
});

test('composition preserves every source contract, including embedded station data', () => {
  assert.deepEqual(Object.keys(style.sources).filter(id=>!addedSources.has(id)), baseline.sources.map(source => source.id), 'source IDs and their order');
  for (const expected of baseline.sources) {
    const source = structuredClone(style.sources[expected.id]);
    if (['loadingLow','axleLow'].includes(expected.id)) {
      assert.equal(source.url,'https://openrailwaymap.app/track_railway_line_low');
      source.url='https://openrailwaymap.app/standard_railway_line_low';
    }
    assert.equal(digest(source), expected.sha256, `source ${expected.id} differs from the reviewed migration baseline`);
  }
});

// A single stable provider symbol layer per tier replaces the regional/detail
// handoff at z12. Preserve the original digest and order of every other layer;
// for the seven surviving tiers, reverse exactly the two reviewed changes
// before comparison with the unchanged historical baseline.
const providerStationTiers = ['mover','light-rail','metro','halt','small','normal','large'];
const retiredStationLabels = new Set(providerStationTiers.map(tier => `station-stations-${tier}-names`));
const stableStationLabels = new Set(providerStationTiers.map(tier => `station-detail-${tier}-names`));
// The full current gauge layers are pinned below. Reverse the additional
// width reader, label and second-gauge predicate before comparing every
// original layer against its unchanged migration digest.
const dualGaugeSites = new Map([
  ['gauge-branch-overview', 4], ['gauge-branch-dual', 5],
  ['gauge-tracks', 10], ['gauge-dual', 5],
  ['gauge-metro-overview', 10], ['gauge-metro-dual', 5],
]);
function priorGaugeLayer(layer) {
  const prior = structuredClone(layer);
  if (layer.id === 'gauge-labels') {
    prior.filter[prior.filter.length-1] = ['>', ['to-number', ['coalesce', ['get','gaugeint0'], 0], 0], 0];
    prior.layout['text-field'] = ['concat', ['get','gauge0'],
      ['case',['has','gauge1'],['concat',' / ',['get','gauge1']],''], ' mm'];
    return prior;
  }
  const colour = prior.paint['line-color'];
  assert.deepEqual(colour.slice(0,2), ['let','width']);
  const key = layer.id.endsWith('-dual') ? 'gaugeint1' : 'gaugeint0';
  const width = ['to-number',['coalesce',['get',key],-1],-1];
  const stops = JSON.stringify(colour[3]).split(JSON.stringify(['var','width']));
  assert.equal(stops.length,3,`gauge colour sites in ${layer.id}`);
  prior.paint['line-color'] = JSON.parse(stops.join(JSON.stringify(width)));
  if (layer.id === 'gauge-overview') return prior;
  const numeric = ['>', ['to-number', ['coalesce', ['get','gaugeint1'], 0], 0], 0];
  const dual = ['any', numeric, ['!=', ['coalesce', ['get','gauge1'], ''], '']];
  const parts = JSON.stringify(prior).split(JSON.stringify(dual));
  assert.equal(parts.length - 1, dualGaugeSites.get(layer.id), `dual-gauge predicates in ${layer.id}`);
  return JSON.parse(parts.join(JSON.stringify(numeric)));
}
// Pin the new predicates together, then compare each entire layer with its
// historical digest using the original subclass and class expressions.
const poiLabels = new Map(CONTEXT_CATEGORIES.filter(c=>c.id!=='airport')
  .map(c=>[`context-${c.group}-${c.id}-label`,c]));
const priorStays = ['hotel','motel','hostel','guest_house'];
const visitorStays = [...priorStays,'bed_and_breakfast','chalet','alpine_hut'];
function priorPoiLayer(layer) {
  const c = poiLabels.get(layer.id);
  const filter = ['any'];
  const types = c.id==='hotel' ? priorStays : c.values;
  if (types) filter.push(['match',['coalesce',['get','subclass'],['get','class'],''],types,true,false]);
  if (c.classes) filter.push(['match',['coalesce',['get','class'],''],c.classes,true,false]);
  return {...layer,filter};
}
// Pin the original migration digests and the full replacement expressions
// for these 13 layers. Presence, denial and conflicting protection tags
// and the separate TCB/TWC methods affect slot assignment, colours, band widths and offsets.
// KTCS variants and Kavach also affect known codes, colours and labels.
// No other layer or ordering changes. See the expression tests in map.test.
const controlDigests = {
  "control-branch-overview": ["7cd4e4d3c4494ed169699f835be3af7985d1c731d314e7bcfff8c0518ce1dd1a", "871ca5c964aaf716a6735766d47c06c1c8ad9189c686fc1dcfc30871c29f770a"],
  "control-branch-overview-system-2": ["6488ee683b80dc62ccdb6957d0f731ff643d1de805e9673be36d66877af74ce3", "abe5f15e54eb7c878307a697af4c523c90bfcd86f3fb8917de01fc18284568be"],
  "control-branch-overview-system-3": ["dc9ce0034ed4fa0d668c7f0d6d705a9e4e32b2d0ac2015a46f0904c83e6dfb6b", "5a5e1e1c7c7c1147a485af027afcee86839e4e0c26e59201d909070a394f2b48"],
  "control-overview": ["3e18fb1e8c19c87578b4e32baca09b37e6f073c2d6bb2c1ad7dd425b01ad49a2", "ed4201a1efddd75b3e3213f7907dfa56da7eb1ef03daf13383b9a842345ea9fd"],
  "control-overview-system-2": ["297c74b3fb8203c59ee67e7889cc29d2a1daefc217fe414be60bfecf369e8c39", "5515ced34ccf5cd6c1e0bfdccb8da9e61fd04d92c58e418e1a0a83a9ff1a3400"],
  "control-overview-system-3": ["1ca69a62529e5a0c0ce4adf1ebf57ded0ee07b8de7a8d1e40d697020318a313e", "d73deaeaa76606bd302c950045ac779d7d0a3c75dc9a75a910934796d7316ad8"],
  "control-tracks": ["9afd11bc4f19a292f7ac54b03e90ffb427f7f3f44a0d9f3ef8bfb308d9c35c07", "5cb479150b9d87692adf988f1bb55472c1439022abda6e3ca656fc29a375291c"],
  "control-tracks-system-2": ["62fa928b02b332ac8be1fbce1b5e5dd03c511dbbd6a31be764836343bd5cedb1", "d52e26b9998a4577a9ddcdee73fa2c711271d53ceb359e35e7070dac0f9252a1"],
  "control-tracks-system-3": ["bc153a9e9d8ec8f96140873fc181c41e2e29480c471551c8d5398ae27884bae3", "926f0fd6e7a406062442201440c4f37dbc8fa09a88ddbe0c069d2361d6b29739"],
  "control-metro-overview": ["0423c3fd2f9c5dd6af6cdcd85538cd36349c25e9fa83cfa28e5af585a76690f0", "eda76b34c901f6ac8a87e4ee47dd1fc74e26ddafaf5dc565ec068b7f51c5c0c2"],
  "control-metro-overview-system-2": ["9dd3c70d43ec36f4662f4d64855408da272c08fae46f921a162199df86c75744", "a09ae72ffe7380fe41e7efb03d12576f5ee2f913a03c627aaee3bc80814eba20"],
  "control-metro-overview-system-3": ["99039f9d43ef4d512c9e746551e5b7003421306fc60a46445812ba41a06e7f35", "afb0868ee94e8a1da0ae1f1933b90f237e126d0fbba274ee66d4a6894cb0737d"],
  "control-labels": ["1aa172919e46ead8e7899bf7ea1d6bfe930b8a8273a6586a45e778f48c6d0543", "18992bb859d217d32603db06b0b64c652225824d251ebbe903e674aca6e48389"],
};
test('composition preserves every retained layer definition and its rendering order', () => {
  assert.equal(digest(style.layers.filter(l=>l.id.startsWith('gauge-'))),
    '7c695af2d4d68865157329f66bd701a39f92d7c332975bf5f49001d1cf9fb460','gauge layers');
  assert.equal(digest(style.layers.filter(l=>l.id.startsWith('control-'))),
    'a03133f92a63c7fb0522aeacba84109d264d75571572db28e7362c89a9278969','control layers');
  const currentPoi = style.layers.filter(l=>poiLabels.has(l.id)).map(l=>[l.id,l.filter]);
  assert.deepEqual(poiLabels.get('context-destinations-hotel-label').values,visitorStays);
  assert.equal(digest(currentPoi),'ea2cf172369242c46ef5b63a9087d60968870ad0bda1fdb2a851ec5b81f2bebe','visitor accommodation filters');
  // Only the accommodation predicate and two broad class fallbacks
  // contain the enlarged list. Preserve the prior digest as well.
  const occurrences = JSON.stringify(currentPoi).split(JSON.stringify(visitorStays).slice(1,-1));
  assert.equal(occurrences.length-1,3);
  const poi = JSON.parse(occurrences.join(JSON.stringify(priorStays).slice(1,-1)));
  assert.equal(digest(poi),'783026cbdd1746c9bb466097c9391d7f9d8468598cf6023fbf6f80f7735fe99e','context POI filters');
  assert.deepEqual(baseline.layers.filter(layer => retiredStationLabels.has(layer.id)).map(layer => layer.id).sort(), [...retiredStationLabels].sort());
  // The old subdivision layer ended before these lines were available.
  // Pin the new definition, then restore the reviewed changes to the
  // identifier, zooms, predicate and stroke for the historical comparison.
  const retained = style.layers.map(layer=>{
    if (layer.id!=='context-constraints-local-boundaries') return layer;
    assert.equal(digest(layer),'c44833fc5147447d017691c429397d61937c4450ad5673399b826fea3f1cf11a','local boundaries');
    return {...layer,id:'admin_sub',minzoom:0,maxzoom:2,filter:['in','admin_level',6,8],
      paint:{...layer.paint,'line-color':'#96928c','line-width':['interpolate',['linear'],['zoom'],5,0.35,10,0.65],'line-opacity':0.45}};
  });
  assert.deepEqual(retained.filter(layer=>layer.source!=='railReference'&&!addedLayers.has(layer.id)).map(layer => layer.id), baseline.layers.filter(layer => !retiredStationLabels.has(layer.id)).map(layer => layer.id), 'layer order controls drawing and symbol priority');
  for (const expected of baseline.layers) {
    let actual = retained.find(layer => layer.id === expected.id);
    if (retiredStationLabels.has(expected.id)) {
      assert.equal(actual, undefined, `retired label ${expected.id} must not reappear`);
      continue;
    }
    assert.ok(actual, `missing retained layer ${expected.id}`);
    if (['loading-overview','axle-overview'].includes(expected.id)) {
      // Undo just the reviewed source-layer change before the existing
      // paint and digest checks. The geographic and zoom contracts stay.
      assert.equal(actual['source-layer'],'track_railway_line_low');
      actual = {...actual, 'source-layer':'standard_railway_line_low'};
    }
    if (stableStationLabels.has(expected.id)) {
      assert.equal(actual.minzoom, 8, `minzoom of stable label ${expected.id}`);
      assert.equal(actual.layout['text-optional'], false, `stable label ${expected.id} must retain its text`);
      const prior = structuredClone(actual);
      prior.minzoom = 12;
      delete prior.layout['text-optional'];
      assert.equal(digest(prior), expected.sha256, `unapproved change to stable label ${expected.id}`);
    } else if (['infrastructure-track-count','infrastructure-station-tracks'].includes(expected.id)) {
      const prior = structuredClone(actual);
      const count = ['to-string', ['get', 'tracks']];
      assert.deepEqual(actual.layout['text-field'],
        ['concat',count,['case',['==',['get','partial'],true],'?','']]);
      prior.layout['text-field'] = count;
      assert.equal(digest(prior), expected.sha256, `unapproved change to ${expected.id}`);
    } else if (expected.id === 'infrastructure-street-running') {
      const prior = structuredClone(actual);
      const inactive = ['proposed','construction','disused','abandoned','razed','demolished','removed'];
      assert.deepEqual(prior.filter, ['all',
        ['!', ['in', ['get','railway'], ['literal', inactive]]],
        ['any', ['!', ['in', ['get','railway'], ['literal', ['rail','tram','light_rail','narrow_gauge']]]],
          ['all', ...inactive.map(state => ['!=', ['get',state], 'yes'])]]]);
      delete prior.filter;
      assert.equal(digest(prior), expected.sha256, 'preserve all other street-running layer properties');
    } else if (expected.id.startsWith('control-')) {
      assert.deepEqual([expected.sha256, digest(actual)], controlDigests[expected.id], `unapproved change to ${expected.id}`);
    } else if (poiLabels.has(expected.id)) {
      assert.equal(digest(priorPoiLayer(actual)), expected.sha256, `unapproved change to ${expected.id}`);
    } else if (['loading-branch-overview','loading-overview','loading-tracks','loading-metro-overview'].includes(expected.id)) {
      // Permit exactly one extra G2 spelling with the same colour in
      // each line expression. Keep every other byte of the prior contract.
      const before = '"G2","#1e88e5","TSI_GC"';
      const after = '"G2","#1e88e5","TSI_G2","#1e88e5","TSI_GC"';
      const json = JSON.stringify(actual);
      assert.equal(json.split(after).length,2,expected.id);
      const prior = JSON.parse(json.replace(after,before));
      assert.equal(digest(prior),expected.sha256,`unapproved change to ${expected.id}`);
    } else if (dualGaugeSites.has(expected.id) || ['gauge-overview','gauge-labels'].includes(expected.id)) {
      assert.equal(digest(priorGaugeLayer(actual)), expected.sha256, `unapproved change to ${expected.id}`);
    } else {
      assert.equal(digest(actual), expected.sha256, `layer ${expected.id} differs from the reviewed migration baseline`);
    }
  }
});

test('migration guard permits atlas metadata but detects rendering and unrelated metadata changes', () => {
  const original = style.layers.find(layer => layer.id === 'infrastructure-tracks');
  const annotated = structuredClone(original);
  annotated.metadata = {...annotated.metadata, 'atlas:group':'railway', 'atlas:view':['infrastructure']};
  assert.equal(digest(annotated), digest(original));
  annotated.metadata['unrelated:group'] = 'railway';
  assert.notEqual(digest(annotated), digest(original));
  const changed = structuredClone(original);
  changed.paint['line-color'] = '#000000';
  assert.notEqual(digest(changed), digest(original));
  changed.paint = original.paint;
  changed.minzoom = (changed.minzoom ?? 0) + 1;
  assert.notEqual(digest(changed), digest(original));
  const reordered = [...style.layers];
  [reordered[0], reordered[1]] = [reordered[1], reordered[0]];
  assert.notDeepEqual(reordered.map(layer => layer.id), baseline.layers.map(layer => layer.id));
});
