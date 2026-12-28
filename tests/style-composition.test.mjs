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
// Check the new control layers in full, then undo just the three additions
// to the code, colour and label lists for the original migration digest.
function priorControlLayer(layer) {
  const codes = new Set(['etcs_3','ctcs_0','ctcs_1']);
  return JSON.parse(JSON.stringify(layer), (_, value) => {
    if (!Array.isArray(value)) return value;
    return value.filter((item, i) => !codes.has(item) && !(value[0] === 'match' && codes.has(value[i-1])))
      .map(item => item === 'CTCS' ? 'CTCS-0/1' : item);
  });
}
test('composition preserves every retained layer definition and its rendering order', () => {
  assert.equal(digest(style.layers.filter(l=>l.id.startsWith('control-'))),
    'a95ade97c36db5e1002954d6e41342f4735786924c461374572b727bdb503fea','control layers');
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
      assert.equal(digest(priorControlLayer(actual)),expected.sha256,`unapproved change to ${expected.id}`);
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
