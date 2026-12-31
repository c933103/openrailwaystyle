import test from 'node:test';
import assert from 'node:assert/strict';
import Pbf from 'pbf';
import {VectorTile} from '@mapbox/vector-tile';
import {addResult, buildTiles, consumeFrequencyTiles, geometrySummary, commitStage, discardStage, joinLines, orient, routeView, serviceRoutes, stageChange, suspiciousChange, partQuery, readTable, routeLabel, routeOf, toTable, writeTable, LAYER} from '../scripts/service-routes.mjs';

test('service routes: names without their direction', () => {
  assert.equal(routeLabel('港鐵荃灣綫 MTR Tsuen Wan Line (南行 Southbound)'), '港鐵荃灣綫 MTR Tsuen Wan Line');
  assert.equal(routeLabel('地铁 1号线：罗湖 → 机场东'), '地铁 1号线');
  assert.equal(routeLabel('輕鐵751綫 Light Rail 751 (天逸 Tin Yat → 友愛 Yau Oi)'), '輕鐵751綫 Light Rail 751');
  assert.equal(routeLabel('港鐵迪士尼綫 (下) MTR Disneyland Resort Line (南行 Southbound)'), '港鐵迪士尼綫 MTR Disneyland Resort Line');
  assert.equal(routeLabel('Tram 7: Praterstern => Schwedenplatz'), 'Tram 7');
  // A loop's description stays (it names no direction).
  assert.equal(routeLabel('輕鐵705綫 Light Rail 705 (天水圍循環綫 Tin Shui Wai Circular)'), '輕鐵705綫 Light Rail 705 (天水圍循環綫 Tin Shui Wai Circular)');
});

test('service routes: both directions are one route and the query does not select all long-distance trains', () => {
  const north = routeOf({id: 11, tags: {route: 'subway', ref: 'A', name: 'Line A (Northbound)', colour: 'F00', network: 'Metro'}});
  const south = routeOf({id: 10, tags: {route: 'subway', ref: 'A', name: 'A line (Southbound)', colour: '#ff0000', network: 'Metro'}});
  assert.equal(north.key, south.key);
  assert.equal(north.colour, '#ff0000');
  assert.equal(routeOf({id: 1, tags: {route: 'train', service: 'commuter', name: 'S1'}}).kind, 'commuter');
  assert.equal(routeOf({id: 1, tags: {route: 'tram'}}), null, 'nothing to call it');
  const q = partQuery({area: 'ISO3166-1=HK'}, [22.1, 113.8, 22.6, 114.5]);
  assert.match(q, /route~"\^\(subway\|light_rail\|tram\|monorail\)\$"/);
  assert.match(q, /route=train\]\[service~"\^\(commuter\|urban\)\$"\]/);
  assert.doesNotMatch(q, /long_distance|high_speed/);
  assert.match(q, /\.r out meta;way\(r\.r\)\[railway~/);
});

const sample = {elements: [
  {type: 'relation', id: 10, tags: {route: 'subway', ref: 'A', name: 'Line A (Northbound)', colour: '#ff0000', network: 'Metro', 'name:en': 'Line A (Northbound)'}, members: [{type: 'way', ref: 1, role: ''}, {type: 'way', ref: 2, role: ''}, {type: 'node', ref: 5, role: 'stop'}]},
  {type: 'relation', id: 11, tags: {route: 'subway', ref: 'A', name: 'Line A (Southbound)', colour: '#ff0000', network: 'Metro', operator: 'Metro Co', 'name:ja': 'A線 (南行)'}, members: [{type: 'way', ref: 2, role: ''}, {type: 'way', ref: 1, role: ''}]},
  {type: 'relation', id: 12, tags: {route: 'tram', ref: '7', name: 'Tram 7: X → Y', colour: '00f', network: 'Trams'}, members: [{type: 'way', ref: 2, role: ''}, {type: 'way', ref: 3, role: 'platform'}]},
  {type: 'way', id: 1, geometry: [{lat: 35.68, lon: 139.70}, {lat: 35.69, lon: 139.71}]},
  {type: 'way', id: 2, geometry: [{lat: 35.70, lon: 139.73}, {lat: 35.69, lon: 139.71}]},
  {type: 'way', id: 3, geometry: [{lat: 35.70, lon: 139.73}, {lat: 35.71, lon: 139.74}]},
]};

test('only the final frequency build consumes the source, retaining diagnostics and both tile ranges', () => {
  const table = readTable('');
  addResult(table, toTable(sample), 'japan');
  commitStage(table, 'japan');
  const source = writeTable(table), geometry = geometrySummary(table);
  const now = Date.parse('2026-10-02T00:00:00Z');
  const timetables = new Map([[2, [{line: 0, edge: 0, relation: 10, record: {
    properties: {frequency_until: now / 1000 + 86400}, profiles: {am: {rate: 4}},
  }}]]]);
  const options = {now, timetables};
  const tiles = buildTiles(table, options);
  assert.equal(writeTable(table), source);
  assert.ok([...tiles.keys()].some(key => key.startsWith('7/')));
  assert.ok([...tiles.keys()].some(key => key.startsWith('10/')));
  assert.deepEqual(consumeFrequencyTiles(table, options), {geometry, tiles});
  assert.equal(table.ways.size, 0);
  assert.equal(table.routes.size, 0);
});

test('service routes: timetable boundaries preserve the OSM path and bundle at every zoom', () => {
  const table = readTable('');
  const elements = structuredClone(sample.elements);
  // The shallow bend is smaller than a tile unit at overview zooms. Both
  // directions share this track with a tram in the detailed tiles.
  elements.find(e => e.id === 2).geometry.splice(1, 0, {lat: 35.69515, lon: 139.72});
  addResult(table, toTable({elements}), 'japan');
  commitStage(table, 'japan');
  const now = Date.parse('2026-10-02T00:00:00Z');
  const timetables = new Map([[2, [{line: 0, edge: 0, relation: 10, record: {
    properties: {frequency_until: now / 1000 + 86400}, profiles: {am: {rate: 4}},
  }}]]]);
  const paths = tiles => {
    const edges = [], rated = new Set(), shared = new Set();
    for (const [key, data] of tiles) {
      const layer = new VectorTile(new Pbf(data)).layers[LAYER];
      const zoom = Number(key.split('/')[0]);
      for (let index = 0; index < layer.length; index++) {
        const feature = layer.feature(index);
        const {id, group_relation_ids, segment_relation_ids, i, n, slot, frequency_am} = feature.properties;
        if (frequency_am === 4) rated.add(zoom);
        if (n === 2) shared.add(zoom);
        // Features can split or reverse at profile boundaries. Compare
        // drawn edges with multiplicity, ignoring collapsed tile points.
        for (const line of feature.loadGeometry()) {
          for (let j = 1; j < line.length; j++) {
            const a = line[j - 1], b = line[j];
            if (a.x === b.x && a.y === b.y) continue;
            const points = [[a.x, a.y], [b.x, b.y]].sort();
            edges.push(JSON.stringify([key, id, group_relation_ids, segment_relation_ids, i, n, slot, points]));
          }
        }
      }
    }
    return {edges: edges.sort(), rated, shared};
  };
  const before = paths(buildTiles(table, {now}));
  const after = paths(buildTiles(table, {now, timetables}));
  assert.equal(before.rated.size, 0);
  assert.deepEqual(after.rated, new Set([7, 8, 9, 10, 11, 12]));
  assert.deepEqual(after.shared, new Set([10, 11, 12]));
  assert.deepEqual(after.edges, before.edges);
});

test('service routes: table and tiles, each route along its tracks in its place', () => {
  const {routes, ways} = toTable(sample);
  assert.deepEqual(routes.map(r => r.key), ['r10', 'r11', 'r12'], 'each relation by its id');
  assert.deepEqual(ways.map(w => w.id), [1, 2], 'platforms are not tracks');
  const built = {routes: new Map(), ways: new Map()};
  addResult(built, {routes, ways}, 'japan');
  commitStage(built, 'japan');
  const table = readTable(writeTable(built));
  assert.equal(table.routes.size, 3); assert.equal(table.ways.size, 2);
  const service = serviceRoutes(table);
  assert.equal(service.get('r11'), service.get('r10'), 'both directions are one route');
  assert.equal(service.get('r11').relation, 10, 'linked to its lowest relation id');
  assert.equal(service.get('r10').names['name:ja'], 'A線', 'a translation only the other direction has');
  assert.equal(service.get('r10').names['name:en'], 'Line A');
  assert.equal(service.get('r10').operator, 'Metro Co', 'a tag only the other direction has');
  const tiles = buildTiles(table);
  const read = key => { const l = new VectorTile(new Pbf(tiles.get(key))).layers[LAYER]; return Array.from({length: l.length}, (_, i) => l.feature(i)); };
  const close = read([...tiles.keys()].find(k => k.startsWith('12/')));
  const shared = close.filter(f => f.properties.n === 2).map(f => [f.properties.name, f.properties.i]);
  assert.deepEqual(shared, [['Line A', 0], ['Tram 7', 1]], 'metro before tram on a shared track');
  assert.deepEqual(close.filter(f => f.properties.n === 2).map(f => f.properties.slot), [-1, 1], 'names stand apart across the track');
  assert.equal(close.find(f => f.properties.name === 'Line A').properties.id, 'relation-10');
  assert.equal(close.find(f => f.properties.name === 'Line A')?.properties['name:en'], 'Line A');
  assert.equal(close.find(f => f.properties.name === 'Line A')?.properties['name:ja'], 'A線');
  // Below zoom 10, trams are not drawn and do not take a place.
  const far = read([...tiles.keys()].find(k => k.startsWith('9/')));
  assert.ok(far.every(f => f.properties.kind === 'subway' && f.properties.n === 1));
  assert.ok(![...tiles.keys()].some(k => Number(k.split('/')[0]) < 7 || Number(k.split('/')[0]) > 12));
  // Lines run west to east, so neighbouring ways keep each route's side.
  assert.deepEqual(orient([[2, 0], [1, 1]]), [[1, 1], [2, 0]]);
  assert.deepEqual(orient([[0, 2], [0, 1]]), [[0, 1], [0, 2]]);
});

test('service routes: consecutive ways join into one line, long enough for a name', () => {
  assert.deepEqual(joinLines([[[1, 0], [2, 0]], [[0, 0], [1, 0]], [[2, 0], [3, 1]], [[5, 5], [6, 6]]]), [[[0, 0], [1, 0], [2, 0], [3, 1]], [[5, 5], [6, 6]]]);
  // Never by reversing one (the route would swap sides).
  assert.equal(joinLines([[[0, 0], [1, 0]], [[2, 0], [1, 0]]]).length, 2);
});

test('service view: grey tracks under the services, side by side, named in the label language', async () => {
  const {readFile} = await import('node:fs/promises');
  const style = JSON.parse(await readFile(new URL('../styles/world.style.json', import.meta.url)));
  const {MODES} = await import('../styles/map-model.mjs');
  assert.ok(MODES.includes('service'));
  const ids = style.layers.map(l => l.id);
  const routes = style.layers.find(l => l.id === 'service-routes'), names = style.layers.find(l => l.id === 'service-names');
  assert.equal(routes.source, 'serviceRoutes'); assert.equal(routes['source-layer'], LAYER);
  assert.ok(ids.indexOf('service-tracks') < ids.indexOf('service-routes'), 'services over the tracks');
  assert.equal(routes.paint['line-offset'][0], 'interpolate');
  assert.ok(JSON.stringify(routes.paint['line-offset']).includes('"get","i"'));
  assert.equal(routes.layout.visibility, 'none'); assert.equal(names.layout.visibility, 'none');
  assert.ok(names.id.endsWith('-names'), 'the label language applies to it as to the other names');
  assert.deepEqual(names.layout['text-offset'].slice(0, 2), ['match', ['get', 'slot']], 'names of services sharing a track stand apart');
  const offsets = new Map(); const m = names.layout['text-offset'];
  for (let k = 2; k < m.length - 1; k += 2) offsets.set(m[k], m[k + 1][1][1]);
  for (const slot of [-63, -12, -1, 1, 12, 63]) assert.ok(Math.abs(offsets.get(slot) - slot * 0.65) < 1e-9, `slot ${slot} has its own offset`);
  assert.deepEqual(style.sources.serviceRoutes.tiles, ['servicetiles://{z}/{x}/{y}']);
});

test('service routes: memberships add up within a pass, are kept per stage, and a rejected refresh changes nothing', () => {
  const lines = [[[0, 0], [1, 0]]], table = {routes: new Map(), ways: new Map()};
  const route = (key, relation) => ({key, relation, kind: 'subway', ref: key, label: key, colour: '', network: 'N', operator: '', names: {}});
  // Stage A, two boxes: the second selects only the long route.
  addResult(table, {routes: [route('local', 5), route('long', 7)], ways: [{id: 1, routes: ['local', 'long'], lines}]}, 'A');
  addResult(table, {routes: [route('long', 6)], ways: [{id: 1, routes: ['long'], lines}]}, 'A');
  commitStage(table, 'A');
  assert.deepEqual(table.ways.get(1).routes, {A: ['local', 'long']});
  assert.equal(routeView(table.routes.get('long')).relation, 6, 'the lowest relation id of the pass');
  // Stage B finds its own route on the same way.
  addResult(table, {routes: [route('cross', 9)], ways: [{id: 1, routes: ['cross'], lines}]}, 'B');
  commitStage(table, 'B');
  // A rejected refresh of A (incomplete) leaves everything as it was, names and geometry too.
  addResult(table, {routes: [{...route('long', 6), label: 'renamed'}], ways: [{id: 1, routes: ['long'], lines: [[[5, 5], [6, 5]]]}]}, 'A');
  assert.deepEqual((({stale, total}) => ({stale, total}))(stageChange(table, 'A')), {stale: 1, total: 3}, 'the local route was not found again');
  // What a pass newly finds does not dilute what it no longer found.
  addResult(table, {routes: [route('extra', 20)], ways: [{id: 2, routes: ['extra'], lines}]}, 'A');
  assert.deepEqual((({stale, total}) => ({stale, total}))(stageChange(table, 'A')), {stale: 1, total: 3});
  discardStage(table, 'A');
  assert.deepEqual(table.ways.get(1).routes, {A: ['local', 'long'], B: ['cross']});
  assert.equal(routeView(table.routes.get('long')).label, 'long');
  assert.deepEqual(table.ways.get(1).lines, lines);
  assert.ok(table.routes.has('local'));
  // An accepted refresh: the local route goes, B's stays; the deleted
  // lower-id relation no longer gives the link.
  addResult(table, {routes: [route('long', 8)], ways: [{id: 1, routes: ['long'], lines}]}, 'A');
  commitStage(table, 'A');
  assert.deepEqual(table.ways.get(1).routes, {A: ['long'], B: ['cross']});
  assert.ok(!table.routes.has('local') && table.routes.has('cross'));
  assert.equal(routeView(table.routes.get('long')).relation, 8);
  // A way no stage holds any more goes.
  commitStage(table, 'A'); commitStage(table, 'B');
  assert.equal(table.ways.size, 0);
});

test('service routes: the same reference and network in two places are two routes; both directions of one are one', () => {
  const rel = (id, name, ways) => ({type: 'relation', id, tags: {route: 'subway', ref: '1', network: 'Metro', colour: 'red', name}, members: ways.map(ref => ({type: 'way', ref, role: ''}))});
  const way = (id, lon, lat) => ({type: 'way', id, geometry: [{lon, lat}, {lon: lon + 0.01, lat}]});
  const table = elements => { const t = {routes: new Map(), ways: new Map()}; for (const [stage, part] of elements) addResult(t, toTable({elements: part}), stage); return t; };
  // Paris and Berlin; and two cities about 30 km apart whose centres fall in
  // the same 1° cell.
  const service = serviceRoutes(table([['A', [
    rel(1, 'Metro 1 (northbound)', [10]), rel(2, 'Metro 1 (southbound)', [11]), rel(3, 'Metro 1', [20]),
    rel(4, 'Metro 1', [30]), rel(5, 'Metro 1', [31]),
    way(10, 2.35, 48.85), way(11, 2.351, 48.851), way(20, 13.4, 52.5), way(30, 5.1, 45.1), way(31, 5.45, 45.2),
  ]]]));
  assert.equal(service.get('r2'), service.get('r1'), 'both directions are one route');
  assert.equal(service.get('r1').relation, 1);
  assert.notEqual(service.get('r3'), service.get('r1'));
  assert.notEqual(service.get('r4'), service.get('r5'), 'apart, though in the same 1° cell');
  assert.equal(new Set(service.values()).size, 4);
  // A route whose extent covers another's, though their tracks lie far
  // apart (an L-shaped line round a city with a short line inside the bend).
  const bent = {type: 'way', id: 40, geometry: [{lon: 10, lat: 50}, {lon: 11, lat: 50}, {lon: 11, lat: 51}]};
  const inner = {type: 'way', id: 41, geometry: [{lon: 10.2, lat: 50.9}, {lon: 10.5, lat: 50.9}]};
  const apart = serviceRoutes(table([['A', [rel(6, 'Metro 1', [40]), rel(7, 'Metro 1', [41]), bent, inner]]]));
  assert.notEqual(apart.get('r6'), apart.get('r7'), 'extents overlap, tracks do not');
  assert.notEqual(routeOf({id: 3, tags: {route: 'tram', ref: '1', network: 'X', name: 'One'}}).key, routeOf({id: 4, tags: {route: 'subway', ref: '1', network: 'X', name: 'One'}}).key);
  // Without a network or operator, the name tells a reference's services
  // apart; both directions of one still share it.
  const plain = (id, name) => routeOf({id, tags: {route: 'tram', ref: '1', colour: 'red', name}});
  assert.notEqual(plain(5, 'Tram 1 Northtown').key, plain(6, 'Tram 1 Southville').key);
  assert.equal(plain(7, 'Tram 1 Northtown: A → B').key, plain(8, 'Tram 1 Northtown: B → A').key);
});

test('service routes: relations of one line from different boxes or stages are one route, drawn once', () => {
  const rel = (id, ways) => ({type: 'relation', id, tags: {route: 'subway', ref: '2', network: 'Metro', colour: 'blue', name: 'Line 2'}, members: ways.map(ref => ({type: 'way', ref, role: ''}))});
  const way = (id, lon, lat) => ({type: 'way', id, geometry: [{lon, lat}, {lon: lon + 0.05, lat}]});
  const t = {routes: new Map(), ways: new Map()};
  // One box selects the main line, another (far up the branch) only the branch.
  addResult(t, toTable({elements: [rel(7, [1, 2]), way(1, 0, 0), way(2, 0.05, 0)]}), 'A');
  addResult(t, toTable({elements: [rel(9, [2, 3, 4]), way(2, 0.05, 0), way(3, 0.1, 0), way(4, 0.5, 0.4)]}), 'B');
  commitStage(t, 'A'); commitStage(t, 'B');
  const service = serviceRoutes(t);
  assert.equal(service.get('r9'), service.get('r7'), 'the branch shares a track with the main line');
  const tiles = buildTiles(t);
  const features = [...tiles.entries()].filter(([k]) => k.startsWith('12/')).flatMap(([, data]) => { const l = new VectorTile(new Pbf(data)).layers[LAYER]; return Array.from({length: l.length}, (_, i) => l.feature(i)); });
  assert.ok(features.length && features.every(f => f.properties.n === 1 && f.properties.id === 'relation-7'), 'one line on the shared track, linked to the lowest relation');
});

test('service routes: a refresh missing many routes is caught even when their ways are still found', () => {
  // 30 routes share 200 ways (one corridor); a refresh finds only 18 routes
  // but, through them, every way.
  const table = {routes: new Map(), ways: new Map()}, lines = [[[0, 0], [1, 0]]];
  const route = n => ({key: `r${n}`, relation: n, kind: 'subway', ref: String(n), label: String(n), colour: '', network: 'N', operator: '', names: {}});
  const keys = Array.from({length: 30}, (_, n) => `r${n}`);
  addResult(table, {routes: keys.map((_, n) => route(n)), ways: Array.from({length: 200}, (_, id) => ({id, routes: keys, lines}))}, 'A');
  commitStage(table, 'A');
  addResult(table, {routes: keys.slice(0, 18).map((_, n) => route(n)), ways: Array.from({length: 200}, (_, id) => ({id, routes: keys.slice(0, 18), lines}))}, 'A');
  const change = stageChange(table, 'A');
  assert.deepEqual(change.routes, {stale: 12, total: 30});
  assert.ok(change.stale * 5 < change.total, 'the items together would pass');
  assert.equal(suspiciousChange(change), true);
  assert.equal(suspiciousChange({routes: {stale: 1, total: 30}, ways: {stale: 0, total: 200}}), false);
});

test('shared tracks retain all members for proximity, including the interior of long segments', () => {
  const rel = (id, ids, ref = '1') => ({type: 'relation', id, tags: {route: 'subway', network: 'Metro', ref, name: 'Line ' + ref},
    members: ids.map(ref => ({type: 'way', ref, role: ''}))});
  const way = (id, x, lat, length = .01) => ({type: 'way', id, geometry: [{lon: x, lat}, {lon: x + length, lat}]});
  const t = {routes: new Map(), ways: new Map()};
  addResult(t, toTable({elements: [
    rel(1, [10]), rel(2, [10, 11]), rel(3, [12]), rel(4, [13]), rel(5, [10], '2'),
    way(10, 1, 0), way(11, 3, 0, 1), way(12, 3.5, .09), way(13, 3.5, .20),
  ]}), 'A');
  commitStage(t, 'A');
  const routes = serviceRoutes(t);
  assert.deepEqual(routes.get('r1').relations, [1, 2, 3]);
  assert.equal(routes.get('r1'), routes.get('r3'));
  assert.deepEqual(routes.get('r4').relations, [4]);
  assert.deepEqual(routes.get('r5').relations, [5]);
});

test('Service tiles preserve contributor, headway, unmatched, zero and expired data across repeated ways', () => {
  const tags = {route: 'subway', network: 'Metro', ref: 'ISL', name: 'Island'};
  const rel = (id, ids) => ({type: 'relation', id, tags, members: ids.map(ref => ({type: 'way', ref, role: ''}))});
  const way = (id, x) => ({type: 'way', id, geometry: [{lon: x, lat: 22.3}, {lon: x + .01, lat: 22.3}]});
  const tram = {...rel(3, [16, 17]), tags: {route: 'tram', ref: '5', name: 'Tram'}};
  const table = {routes: new Map(), ways: new Map()};
  addResult(table, toTable({elements: [
    rel(1, [10, 11, 12, 13, 14, 15, 16, 17]), rel(2, [14]), tram, way(10, 2), way(11, 114.2),
    way(12, 3), way(13, 4), way(14, 5), way(15, 6), way(16, 7), way(17, 8),
  ]}), 'A');
  commitStage(table, 'A');
  const headways = {schema: 1, source: {id: 'mtr-hk', checked: '2026-10-01', review_after_days: 90},
    routes: [{id: 'island', scope: 'whole_route', match: {ref: 'ISL', network: 'Metro', kind: 'subway'},
      profiles: {am: {minutes: [2, 3]}}}]};
  const now = Date.parse('2026-10-02T00:00:00Z'), until = now / 1000 + 86400;
  const evidence = (properties, profiles = {}) => [{line: 0, edge: 0, relation: 1, record: {properties, profiles}}];
  const timetables = new Map([
    [12, evidence({frequency_until: until, frequency_status: 'unmatched'})],
    [13, evidence({frequency_until: until}, {am: {rate: 0}})],
    [15, evidence({frequency_until: until - 86401}, {am: {rate: 9}})],
  ]);
  const tiles = buildTiles(table, {headways, timetables, now});
  const read = x => {
    const key = '12/' + Math.floor((180 + x + .005) / 360 * 4096) + '/';
    const data = [...tiles].find(([id]) => id.startsWith(key))[1];
    const layer = new VectorTile(new Pbf(data)).layers[LAYER];
    return layer.feature(0).properties;
  };
  assert.equal(read(2).frequency_status, 'unknown');
  assert.equal(read(114.2).frequency_am, 20);
  assert.equal(read(3).frequency_status, 'unmatched');
  assert.equal(read(4).frequency_am, 0);
  assert.equal(read(5).segment_relation_ids, '[1,2]');
  assert.equal(read(5).frequency_status, 'unknown');
  assert.equal(read(6).frequency_status_am, 'expired');
  assert.equal(read(7).n, 2);
  assert.equal(read(8).frequency_offset_am, -2);
  // An unrelated record on each edge must leave the same groups, offsets
  // and line geometry at both the overview and detail zooms.
  const extra = new Map([...table.ways.keys()].map(id => [id,
    [...(timetables.get(id) || []), {line: 0, edge: 0, relation: 99, record: {}}]]));
  assert.deepEqual(buildTiles(table, {headways, timetables: extra, now}), tiles);
});
