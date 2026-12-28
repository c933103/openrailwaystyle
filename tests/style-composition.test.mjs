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
// and their relative order; their own schema and paint are in power-methods.test
// electricity-signals.test and energy-network-client.test.
const addedSources=new Set(['energyNetworkOverview','energyNetworkContext','energyNetworkDetail','railReference','electricMethods','electricSignals','electricCatenary','conveying','aerialways','terrain3d']);
const addedLayers=new Set(['infrastructure-basemap-reference',...['overview','context','detail'].flatMap(tier=>['','-former'].flatMap(state=>['areas','civil-outlines','rail-outlines',...['grid','cable','traction','fuel','hydrogen','water','coal','other'].map(id=>id+'-lines'),'points','badges'].map(shape=>`energy-${tier}${state}-${shape}`))),'aerialway-names','conveying-lines','conveying-arrows','conveying-arrows-back','infrastructure-rack',...['cableway','lift'].flatMap(id=>[`aerialway-${id}-cable`,`aerialway-${id}-ticks`]),'electrification-conductor-rails','electrification-charging-points','electrification-charging-names','electrification-former-conductor-rails','electrification-former-charging-points','electrification-former-charging-names',...['supply-areas','supply-outlines','charging-areas','charging-outlines'].flatMap(id=>[`electrification-${id}`,`electrification-former-${id}`]),'electrification-catenary-masts','electrification-catenary-portals','electrification-catenary-references','electrification-signal-points','electrification-former-signal-points',...['dual-voltage-primary','dual-voltage-secondary','trolley-contact','rigid-contact','steam-propulsion','maglev-propulsion','battery-propulsion','hydrogen-propulsion','fourth-rails','ground-supply','inductive-supply','linear-motors','rack-traction','cable-traction','provider-rack','provider-cable'].flatMap(id=>[`electrification-${id}`,`electrification-former-${id}`])]);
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
    assert.equal(digest(style.sources[expected.id]), expected.sha256, `source ${expected.id} differs from the reviewed migration baseline`);
  }
});

// A single stable provider symbol layer per tier replaces the regional/detail
// handoff at z12. Preserve the original digest and order of every other layer;
// for the seven surviving tiers, reverse exactly the two reviewed changes
// before comparison with the unchanged historical baseline.
const providerStationTiers = ['mover','light-rail','metro','halt','small','normal','large'];
const retiredStationLabels = new Set(providerStationTiers.map(tier => `station-stations-${tier}-names`));
const stableStationLabels = new Set(providerStationTiers.map(tier => `station-detail-${tier}-names`));
// Reverse only the new second-gauge predicate, at every original width,
// offset and filter site. The six prior layer digests remain authoritative.
const dualGaugeSites = new Map([
  ['gauge-branch-overview', 4], ['gauge-branch-dual', 5],
  ['gauge-tracks', 10], ['gauge-dual', 5],
  ['gauge-metro-overview', 10], ['gauge-metro-dual', 5],
]);
function priorGaugeLayer(layer) {
  const numeric = ['>', ['to-number', ['coalesce', ['get','gaugeint1'], 0], 0], 0];
  const dual = ['any', numeric, ['!=', ['coalesce', ['get','gauge1'], ''], '']];
  const parts = JSON.stringify(layer).split(JSON.stringify(dual));
  assert.equal(parts.length - 1, dualGaugeSites.get(layer.id), `dual-gauge predicates in ${layer.id}`);
  return JSON.parse(parts.join(JSON.stringify(numeric)));
}
// Pin the new predicates together, then compare each entire layer with its
// historical digest using the original subclass and class expressions.
const poiLabels = new Map(CONTEXT_CATEGORIES.filter(c=>c.id!=='airport')
  .map(c=>[`context-${c.group}-${c.id}-label`,c]));
function priorPoiLayer(layer) {
  const c = poiLabels.get(layer.id);
  const filter = ['any'];
  if (c.values) filter.push(['match',['coalesce',['get','subclass'],['get','class'],''],c.values,true,false]);
  if (c.classes) filter.push(['match',['coalesce',['get','class'],''],c.classes,true,false]);
  return {...layer,filter};
}
// Pin the original migration digests and the full replacement expressions
// for these 13 layers. Presence, denial and conflicting protection tags
// now affect slot assignment, colours, band widths, offsets and text.
// No other layer or ordering changes. See the expression tests in map.test.
const controlDigests = {
  "control-branch-overview": ["7cd4e4d3c4494ed169699f835be3af7985d1c731d314e7bcfff8c0518ce1dd1a", "faa93717551b18a2e2ad73f00df3c24343672d3b4e64f21b818e6acb297b40f2"],
  "control-branch-overview-system-2": ["6488ee683b80dc62ccdb6957d0f731ff643d1de805e9673be36d66877af74ce3", "6e1d76aa7b5dd6c7a694a6a104117e6c9ec7609cffbdc63e80e94401445b86df"],
  "control-branch-overview-system-3": ["dc9ce0034ed4fa0d668c7f0d6d705a9e4e32b2d0ac2015a46f0904c83e6dfb6b", "53996475d6248897513c389665cb891912241a38ace7abf5a7303a46bf94435b"],
  "control-overview": ["3e18fb1e8c19c87578b4e32baca09b37e6f073c2d6bb2c1ad7dd425b01ad49a2", "ab037d051116c7bba3a176a493f106688ab76c3167082f8e98f41a543c6ef951"],
  "control-overview-system-2": ["297c74b3fb8203c59ee67e7889cc29d2a1daefc217fe414be60bfecf369e8c39", "595e60f91eca0bc4a2d31cd5a0659e46c91eb48fa014af58348e787ea884e8b8"],
  "control-overview-system-3": ["1ca69a62529e5a0c0ce4adf1ebf57ded0ee07b8de7a8d1e40d697020318a313e", "4abd17efa452a6ae974e6d8ab6c3c3d666f0e7e55ea16004663c23ebcadfd1bf"],
  "control-tracks": ["9afd11bc4f19a292f7ac54b03e90ffb427f7f3f44a0d9f3ef8bfb308d9c35c07", "cf8ea1e57e3a97b31a9795d1b9f41b2114d3bf2bf1ae918aba7eaebff8b45ed1"],
  "control-tracks-system-2": ["62fa928b02b332ac8be1fbce1b5e5dd03c511dbbd6a31be764836343bd5cedb1", "c16977c0e7f3db887ffde54a3317b98aa28351b2625996610ce9a3a34a9bb2b3"],
  "control-tracks-system-3": ["bc153a9e9d8ec8f96140873fc181c41e2e29480c471551c8d5398ae27884bae3", "f4908f1aaaaa72864dc90259098c6dd7c9092188242720b049963b34eeb0a05c"],
  "control-metro-overview": ["0423c3fd2f9c5dd6af6cdcd85538cd36349c25e9fa83cfa28e5af585a76690f0", "ce515cc8fbebb0175c0a9b8a160a4a7f3d008cfa0262a0f93bf193a3e2f372cc"],
  "control-metro-overview-system-2": ["9dd3c70d43ec36f4662f4d64855408da272c08fae46f921a162199df86c75744", "8d81a6d7c9c840b5b0ebb5b9290ea31ef9959436b22315b910aa53dbd3bc3352"],
  "control-metro-overview-system-3": ["99039f9d43ef4d512c9e746551e5b7003421306fc60a46445812ba41a06e7f35", "751fdd54024707a1ee0080aaaa15363faa4d92a1c6a6d8f0b46604e13baf9a2c"],
  "control-labels": ["1aa172919e46ead8e7899bf7ea1d6bfe930b8a8273a6586a45e778f48c6d0543", "971b4a8adb8230c2c55a80c9a6662dc36d3975f5184897564b9c44cb73c4d10d"],
};
test('composition preserves every retained layer definition and its rendering order', () => {
  assert.equal(digest(style.layers.filter(l=>l.id.startsWith('control-'))),
    'b21e93e150f3221b0fa26b3bee53c1fd5c76b9df4edb13fa35af4e1f505a9841','control layers');
  const poi = style.layers.filter(l=>poiLabels.has(l.id)).map(l=>[l.id,l.filter]);
  assert.equal(digest(poi),'783026cbdd1746c9bb466097c9391d7f9d8468598cf6023fbf6f80f7735fe99e','context POI filters');
  assert.deepEqual(baseline.layers.filter(layer => retiredStationLabels.has(layer.id)).map(layer => layer.id).sort(), [...retiredStationLabels].sort());
  assert.deepEqual(style.layers.filter(layer=>layer.source!=='railReference'&&!addedLayers.has(layer.id)).map(layer => layer.id), baseline.layers.filter(layer => !retiredStationLabels.has(layer.id)).map(layer => layer.id), 'layer order controls drawing and symbol priority');
  for (const expected of baseline.layers) {
    const actual = style.layers.find(layer => layer.id === expected.id);
    if (retiredStationLabels.has(expected.id)) {
      assert.equal(actual, undefined, `retired label ${expected.id} must not reappear`);
      continue;
    }
    assert.ok(actual, `missing retained layer ${expected.id}`);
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
    } else if (expected.id.startsWith('control-')) {
      assert.deepEqual([expected.sha256, digest(actual)], controlDigests[expected.id], `unapproved change to ${expected.id}`);
    } else if (poiLabels.has(expected.id)) {
      assert.equal(digest(priorPoiLayer(actual)), expected.sha256, `unapproved change to ${expected.id}`);
    } else if (dualGaugeSites.has(expected.id)) {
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
