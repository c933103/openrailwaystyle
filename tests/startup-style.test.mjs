import {test, assert, start, stationFallbackModule} from './startup-harness.mjs';
import {validateStyleMin} from '@maplibre/maplibre-gl-style-spec';

test('WebGL loads the tool layers and healthy station masks with the first style', async () => {
  const {dom, maps:[map], errors} = await start();
  try {
    const style = map.options.style;
    const layers = style.layers.filter(layer => /^(drawing|measure)-/.test(layer.id));
    assert.equal(layers.length, 17);
    assert.equal(new Set(layers.map(layer => layer.id)).size, 17);
    assert.equal(new Set(layers.map(layer => layer.source)).size, 4);
    for (const layer of layers) {
      assert.equal(style.sources[layer.source].type, 'geojson');
      assert.equal(style.sources[layer.source].data.features.length, 0);
    }
    assert.deepEqual(validateStyleMin(style).map(error => error.message), []);
    for (const id of stationFallbackModule.STATION_FALLBACK_IDS) {
      assert.deepEqual(map.getFilter(id), stationFallbackModule.stationFallbackFilter(id, null));
    }
    const added = [], reset = [], filtered = [];
    for (const [name, calls] of [['addSource', added], ['addLayer', added], ['setFilter', filtered]]) {
      const original = map[name].bind(map);
      map[name] = (item, ...args) => {
        calls.push(item.id || item);
        return original(item, ...args);
      };
    }
    for (const id of ['contours', 'seabedContours', 'seabedContoursClose']) {
      const source = map.getSource(id), setTiles = source.setTiles;
      source.setTiles = tiles => { reset.push(id); setTiles(tiles); };
    }
    map.handlers['style.load']();
    assert.deepEqual(added.filter(id => /^(atlas-)?(drawing|measure)/.test(id)), []);
    assert.deepEqual(filtered.filter(id => stationFallbackModule.STATION_FALLBACK_IDS.includes(id)), []);
    assert.deepEqual(reset, [], 'initial units are already in the constructor style');
    const units = dom.window.document.getElementById('units');
    units.value = 'imperial';
    units.dispatchEvent(new dom.window.Event('change'));
    assert.deepEqual(reset, ['contours', 'seabedContours', 'seabedContoursClose']);
    for (const id of reset) assert.match(style.sources[id].tiles[0], /multiplier=3\.28084/);
    assert.deepEqual(errors, []);
  } finally { map?.handlers.remove?.(); dom.window.close(); }
});

for (const changeUnits of [false, true]) test(`prepared drawing sources restore saved lines ${changeUnits ? 'after an early unit change' : 'without interaction'}`, async () => {
  const feature = {type:'Feature', properties:{name:'Saved'}, geometry:{type:'LineString', coordinates:[[1,2],[3,4]]}};
  // The harness imports the tool classes in this realm.
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {configurable:true, value:{
    getItem:key => key === 'openrailwayatlas-drawing' ? JSON.stringify(feature) : null,
  }});
  try {
    const {dom, maps:[map], errors} = await start();
    try {
      if (changeUnits) {
        const units = dom.window.document.getElementById('units');
        units.value = 'imperial';
        units.dispatchEvent(new dom.window.Event('change'));
      }
      map.handlers['style.load']();
      if (changeUnits) assert.match(map.options.style.sources.contours.tiles[0], /multiplier=3\.28084/);
      const [saved] = map.sourceData['atlas-drawing'].features;
      assert.deepEqual(saved.geometry, feature.geometry);
      assert.match(saved.properties.measure, changeUnits ? / mi$/ : / km$/);
      assert.deepEqual(errors, []);
    } finally { map?.handlers.remove?.(); dom.window.close(); }
  } finally {
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
    else delete globalThis.localStorage;
  }
});
