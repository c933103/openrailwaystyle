import test from 'node:test';
import assert from 'node:assert/strict';
import encode from 'vt-pbf';
import {installLabelProtocols, readTile} from '../styles/tile-labels.mjs';

const row = (id, name, localized_name = name) => ({
  type: 1, geometry: [[1280, 2048]], tags: {...(id === undefined ? {} : {id}), name, localized_name},
});
const tile = layers => {
  const bytes = encode.fromGeojsonVt(Object.fromEntries(Object.entries(layers)
    .map(([name, features]) => [name, {features}])), {version: 2, extent: 4096});
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};
async function names(respond, path = '7/3/4') {
  const protocols = {}, calls = [];
  const api = installLabelProtocols({addProtocol: (id, fn) => { protocols[id] = fn; }}, {}, async url => {
    const u = new URL(url), lang = u.searchParams.get('lang');
    calls.push(lang);
    return {ok:true, status:200, arrayBuffer:async () => tile(respond(lang,u.pathname))};
  }, {tileRetries:[]});
  try {
    const url = 'atlasstation://fr/https://example.org/stations/' + path;
    const {data} = await protocols.atlasstation({url}, new AbortController());
    const labels = Object.fromEntries(Object.entries(readTile(data).layers).map(([key,layer]) =>
      [key, Array.from({length:layer.length}, (_,i) => layer.feature(i).properties.atlas_name)]));
    return {labels,calls};
  } finally { api.dispose(); }
}

test('a first response keeps each translation on its own station even without a usable ID', async () => {
  const {labels,calls} = await names(() => ({stations:[
    row(undefined,'A','Gare A'), row(undefined,'B','Gare B'),
    row('','C','Gare C'), row('','D','Gare D'),
    row('duplicate','E','Gare E'), row('duplicate','F','Gare F'),
  ]}));
  assert.deepEqual(labels.stations, ['Gare A','Gare B','Gare C','Gare D','Gare E','Gare F']);
  assert.deepEqual(calls, ['fr']);
});

test('fallback translations require a unique identity in both responses and the same source layer', async () => {
  const primary = [
    row(undefined,'Unnamed ID'), row('','Blank ID'), row('duplicate','Alpha'), row('duplicate','Beta'),
    row('conflict','Gamma'), row('node-7-train-station','Local node'), row('way-7-train-station','Local way'),
    row('same','Local A'), {...row(undefined,'Numeric'), id:0},
  ];
  const secondary = [
    row(undefined,'Unnamed ID','Wrong'), row('','Blank ID','Wrong'),
    row('duplicate','Alpha','Wrong'), row('conflict','Gamma','One'), row('conflict','Gamma','Two'),
    row('same','Local A','English A'), row('way-7-train-station','Local way','English way'),
    row('node-7-train-station','Local node','English node'), {...row(undefined,'Numeric','English zero'), id:0},
  ];
  for (const reversed of [false,true]) {
    const {labels,calls} = await names(lang => ({
      stations: lang === 'fr' ? primary : reversed ? secondary.toReversed() : secondary,
      stops: [row('same','Local B',lang === 'fr' ? 'Local B' : 'English B')],
    }));
    assert.deepEqual(labels.stations, ['Unnamed ID','Blank ID','Alpha','Beta','Gamma',
      'English node','English way','English A','English zero']);
    assert.deepEqual(labels.stops,['English B']);
    assert.deepEqual(calls,['fr','en']);
  }
});

test('assembling child tiles keeps stations without IDs and deduplicates identified buffer copies', async () => {
  const {labels,calls} = await names((lang,path) => ({stations:[
    row(undefined,'A '+path,'Gare A '+path), row(undefined,'B '+path,'Gare B '+path),
    {...row('shared','C','Gare C'), geometry:[[path.includes('/2/') ? 4096 : 0, path.endsWith('/4') ? 4096 : 0]]},
  ]}), '6/1/2#underzoom=7');
  assert.equal(labels.stations.length,9);
  assert.equal(labels.stations.filter(n => n === 'Gare C').length,1);
  assert.equal(new Set(labels.stations).size,9);
  assert.deepEqual(calls,['fr','fr','fr','fr']);
});

test('ambiguous station IDs cannot trigger fallback requests or mix identifier namespaces', async () => {
  const ambiguous = await names(() => ({stations:[
    row(undefined,'One'),row('  ','Two'),row('dup','Three'),row('dup','Four'),
    row(false,'Five'),{...row(undefined,'Six'),id:Number.MAX_SAFE_INTEGER + 1},
  ]}));
  assert.deepEqual(ambiguous.labels.stations,['One','Two','Three','Four','Five','Six']);
  assert.deepEqual(ambiguous.calls,['fr']);
  const namespaced = await names(lang => ({stations:lang === 'fr' ?
    [row(12,'Tagged'),{...row(undefined,'MVT'),id:12}] :
    [{...row(undefined,'MVT','MVT English'),id:12},row(12,'Tagged','Tagged English')]}));
  assert.deepEqual(namespaced.labels.stations,['Tagged English','MVT English']);
});
