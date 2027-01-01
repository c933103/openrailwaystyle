import test from 'node:test';
import assert from 'node:assert/strict';
import {expression} from '@maplibre/maplibre-gl-style-spec';
import encode from 'vt-pbf';
import {installLabelProtocols, readTile} from '../styles/tile-labels.mjs';
import {encodeLoadingGauges} from '../styles/loading-gauge-list.mjs';
import {controlPaint, controlCountExpression, controlLabelExpression, trainProtectionEvidence,
  trainProtectionStages, UNKNOWN_COLOR, NO_PROTECTION} from '../styles/map-model.mjs';

const expressions = [controlPaint(), controlCountExpression(), controlLabelExpression()].map(spec => {
  const compiled = expression.createExpression(spec);
  assert.equal(compiled.result, 'success');
  return compiled.value;
});
function displayed(properties) {
  return expressions.map(expr => expr.evaluate({zoom:14}, {properties}));
}
const way = tags => ({type:2, geometry:[[[0,3],[1,5],[2,7]]], tags});
const negative = {id:'15801639-0', state:'present', train_protection0:'none'};
const detailed = {features:[
  way(negative),
  way({...negative, id:'2369074-0', train_protection_construction:'etcs_2'}),
  way({train_protection0:'pzb', train_protection_construction:'none'}),
  way({...negative, train_protection1:'atc'}),
  way({...negative, train_protection:'no'}),
  way({state:'present'})
]};
const group = {features:[way({...negative, osm_way_count:3})]};
const data = encode.fromGeojsonVt({railway_line_high:detailed, signals_railway_line_low:group,
  branch_lines:group, atlas_mainline_overview:group}, {version:2, extent:4096});
const original = new Uint8Array(data);

test('protection variants round-trip through the same palette and labels in all slots', () => {
  const colors = new Set();
  for (const [code,label] of [['ktcs','KTCS'], ['ktcs_1','KTCS-1'], ['ktcs_2','KTCS-2'], ['ktcs_m','KTCS-M'], ['kavach','Kavach']]) {
    const [color,count,text] = displayed({train_protection0:code.toUpperCase()});
    assert.notEqual(color, UNKNOWN_COLOR);
    assert.notEqual(color, NO_PROTECTION);
    assert.equal(count,1);
    assert.equal(text,label);
    colors.add(color);
    assert.deepEqual(displayed({train_protection0:code}), [color,count,text]);
    for (const index of [1,2]) {
      const properties = {train_protection0:'lzb',['train_protection'+index]:code};
      assert.match(displayed(properties)[2],new RegExp(label));
      assert.deepEqual(trainProtectionEvidence(properties).systems,['lzb',code]);
    }
  }
  assert.equal(colors.size,5);
  assert.equal(displayed({train_protection0:'KR:KTCS'})[0],UNKNOWN_COLOR);
});

function fixture(dataRoot) {
  const protocols = {};
  const api = installLabelProtocols({addProtocol:(name,fn) => protocols[name] = fn}, {}, async url => {
    if (String(url).endsWith('/axle-load.json')) return Response.json(encodeLoadingGauges([[9,'{}']]));
    if (String(url).endsWith('/shared-speeds.json.gz')) return new Response('',{status:404});
    return new Response(data);
  }, {dataRoot});
  return {api, read:async scheme => readTile((await protocols[scheme]({
    type:'arrayBuffer', url:scheme+'://https://tiles.example/rail'
  }, new AbortController())).data).layers};
}

for (const scheme of ['atlasrail','atlasowner','atlasaxle']) {
  test(scheme + ' distinguishes ambiguous provider negatives from explicit Atlas declarations', async () => {
    const {api,read} = fixture(new URL('https://atlas.example/data/'));
    try {
      const layers = await read(scheme);
      const at = i => layers.railway_line_high.feature(i).properties;
      for (const props of [at(0), at(1), layers.signals_railway_line_low.feature(0).properties]) {
        assert.deepEqual(displayed(props), [UNKNOWN_COLOR, 0, '']);
        assert.deepEqual(trainProtectionEvidence(props), {systems:[],conflicts:[]});
        assert.equal(props.provider_protection_negative, 'none');
      }
      assert.deepEqual(trainProtectionStages(at(1))[0].systems, ['etcs_2']);
      assert.deepEqual(trainProtectionEvidence(at(2)).systems, ['pzb']);
      assert.equal(at(2).provider_construction_negative, 'none');
      assert.deepEqual(trainProtectionStages(at(2)), []);
      assert.deepEqual(trainProtectionEvidence(at(3)).conflicts, ['atc']);
      assert.deepEqual(displayed(at(4)), [NO_PROTECTION, 1, 'none']);
      assert.equal(at(5).provider_protection_negative, undefined);
      for (const source of ['branch_lines','atlas_mainline_overview']) {
        const properties = layers[source].feature(0).properties;
        assert.deepEqual(displayed(properties), [NO_PROTECTION, 1, 'none']);
        assert.equal(properties.provider_protection_negative, undefined);
      }
      assert.deepEqual(layers.railway_line_high.feature(0).loadGeometry(),
        readTile(data).layers.railway_line_high.feature(0).loadGeometry());
      assert.deepEqual(new Uint8Array(data), original);
    } finally { api.dispose(); }
  });
}
test('provider negatives remain uncertain without a snapshot root, leaving text responses untouched', async () => {
  const {api,read} = fixture();
  try {
    assert.equal((await read('atlasrail')).railway_line_high.feature(0).properties.provider_protection_negative, 'none');
    assert.deepEqual((await read('atlastext')).railway_line_high.feature(0).properties, negative);
  } finally { api.dispose(); }
});
