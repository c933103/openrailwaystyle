import test from 'node:test';
import assert from 'node:assert/strict';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import fixtures from './fixtures/passenger-services.json' with {type: 'json'};
import index from '../scripts/service-line-index.json' with {type: 'json'};
import {isServiceCandidate, selectService, selectionSummary, selectionVersion} from '../scripts/service-selection.mjs';
import {powerView, serviceView, storedOutputs} from '../scripts/railway-ways.mjs';
import {selectsTag} from '../scripts/extract-filter.mjs';
import {buildTiles, toTable, addResult, commitStage, serviceRoutes, routeView, readTable, writeTable, wayRoutes, LAYER} from '../scripts/service-routes.mjs';

// Public OSM tag projections (© OpenStreetMap contributors, ODbL), with
// synthetic node/way IDs and geometry. The full live membership checks are
// separate. Sources and versions are recorded in docs/data-maintenance.md.
const stop = ref => ({type: 'node', ref, role: 'stop'});
const track = {type: 'way', ref: 1, role: ''};
const path = [stop(11), track, stop(12)];
const meta = {version: 1, timestamp: '2026-10-01T00:00:00Z'};
const rel = (tags, id = 1, members = path) => ({type: 'relation', ...meta, id, tags: {type: 'route', route: 'train', ...tags}, members});
const sample = id => rel(fixtures.find(row => row.id === id).tags, id);
const way = {type: 'way', id: 1, ...meta, tags: {railway: 'rail'}, nodes: [11, 12],
  geometry: [{lon: 3.1, lat: 48.7}, {lon: 3.3, lat: 48.8}]};
const response = (...elements) => ({osm3s: {timestamp_osm_base: '2026-11-01T00:00:00Z'}, elements: [...elements, way]});
function table(...relations) {
  const data = readTable('');
  addResult(data, toTable(response(...relations)), 'one');
  commitStage(data, 'one');
  return readTable(writeTable(data));
}

test('urban and named line selection uses more than one OSM route type or tagging convention', () => {
  for (const [id, reason] of [
    [5361845, 'named_passenger_line'], [1860557, 'branded_high_speed_itinerary'],
    [5195691, 'metro_line_code'], [5195692, 'metro_line_code'], [10358982, 'urban_service'],
    [5419188, 'named_passenger_line'], [4673470, 'named_passenger_line'],
    [67541, 'metro_line_code'], [73306, 'urban_use'], [14738774, 'urban_use'], [3121885, 'named_passenger_line'],
  ]) {
    const r = sample(id);
    assert.equal(isServiceCandidate(r), true, String(id));
    assert.equal(selectService(r).state, 'included', String(id));
    assert.equal(selectService(r).reason, reason, String(id));
  }
  // Operator, network, spelling and language are not a whitelist.
  for (const id of [5361845, 1860557, 5195691, 5419188]) {
    const r = sample(id);
    Object.assign(r.tags, {name: 'Fixture', operator: 'Independent operator', network: 'Elsewhere'});
    assert.equal(selectService(r).state, 'included');
  }
  assert.equal(selectService(rel({name: 'Sun', passenger: 'suburban'})).kind, 'commuter');
  assert.equal(selectService(rel({ref: 'A', service: 'metro'})).kind, 'subway');
  assert.equal(selectService(rel({ref: 'A', service: 'light_rail'})).kind, 'light_rail');
  assert.equal(selectService(rel({name: 'Hill', route: 'funicular', network: 'N', 'public_transport:version': '2'})).kind, 'funicular');
});

test('individual trains, ordinary locals and physical-only railways stay off the map', () => {
  // Toki has no network. Tsubasa has the name of an eligible line as its
  // network. The Indian numbered departure even declares commuter service.
  for (const id of [1949288, 1950427, 3227018, 9087339, 9135118, 185451, 11255325, 19821022])
    assert.notEqual(selectService(sample(id)).state, 'included', String(id));
  assert.equal(selectService(rel(sample(1837932).tags, 1, [track])).state, 'unresolved');
  for (const fields of [
    {'network:metro': 'N'}, {operator: 'Operator', ref: 'G'}, {network: 'N', 'gtfs:route_id': 'E'},
    {service: 'commuter', 'train:number': '7'}, {service: 'urban', 'gtfs:trip_id': '1'},
    {service: 'regional', passenger: 'no'}, {service: 'national', passenger: 'suburban'},
    {route: 'railway', 'public_transport:version': '2', wikidata: 'Q912219'},
    {route: 'funicular', 'public_transport:version': '2', network: 'N', usage: 'tourism'},
    {route: 'subway', usage: 'industrial'}, {route: 'bus', passenger: 'urban'},
  ]) assert.notEqual(selectService(rel({name: 'Example', ...fields})).state, 'included', JSON.stringify(fields));
  const named = sample(5361845).tags;
  for (const members of [[], [track], [stop(2),stop(3)], [stop(2),stop(2),track],
    [track, stop(2), {...track, ref: 3, role: 'platform'}], [stop(2), stop(3), {...track, role: 'platform'}]])
    assert.equal(selectService(rel(named, 1, members)).reason, 'no_passenger_itinerary');
  assert.equal(selectService(rel(named, 1, [track, {...stop(2), role:'stop_entry_only'}, {...stop(3), role:'stop_exit_only'}])).kind, 'rail');
});

test('reciprocal variants keep their own segment membership and distinct lines stay separate on shared track', () => {
  const ids = [5195691, 5195692, 10358982, 10358983, 5419188, 4673470, 5361845, 1860557, 185451, 19821022];
  const data = table(...ids.map(sample));
  const groups = serviceRoutes(data);
  assert.equal(new Set(groups.values()).size, 4);
  assert.deepEqual(groups.get('r5195691').relations, [5195691, 5195692, 10358982, 10358983]);
  assert.deepEqual(groups.get('r5419188').relations, [4673470, 5419188]);
  assert.deepEqual(wayRoutes(data.ways.get(1), data.routes), ids.slice(0, -2).map(id => 'r'+id).sort());
  const summary = selectionSummary([...data.routes.values()].map(routeView));
  assert.deepEqual(summary.states, {included: 8, excluded: 0, unresolved: 2, unassessed: 0});
  assert.equal(summary.reasons.possible_train_number, 1);
  assert.equal(summary.reasons.infrastructure_or_line, 1);
  const drawn = new Set();
  for (const [, bytes] of buildTiles(data)) {
    const layer = new VectorTile(new Pbf(bytes)).layers[LAYER];
    for (let i = 0; i < layer.length; i++) {
      const p = layer.feature(i).properties;
      assert.equal(p.n, 4);
      for (const id of JSON.parse(p.segment_relation_ids)) drawn.add(id);
    }
  }
  assert.deepEqual(drawn, new Set(ids.slice(0,-2)));
});

test('a contradictory selection is withheld regardless of arrival order and recovers on a newer revision', () => {
  const a = rel({ref: 'R', passenger: 'suburban'}), b = rel({ref: 'R', passenger: 'no'});
  for (const pair of [[a,b], [b,a], [b,a,a]]) {
    const data = table(...pair);
    const view = routeView(data.routes.get('r1'));
    assert.equal(view.selection.reason, 'conflicting_classification');
    assert.equal(view.active, false);
    assert.equal(serviceRoutes(data).size, 0);
    assert.deepEqual(wayRoutes(data.ways.get(1), data.routes), []);
    const fresh = {...a, version: 2, timestamp: '2026-10-02T00:00:00Z'};
    const updated = response(fresh);
    updated.osm3s.timestamp_osm_base = '2026-11-02T00:00:00Z';
    addResult(data, toTable(updated), 'one');
    commitStage(data, 'one');
    assert.equal(serviceRoutes(data).size, 1);
  }
  assert.equal(selectionSummary([{}, {selection: {version: 'older'}}]).states.unassessed, 2);
});

test('candidate retention, power separation and indexed class provenance', () => {
  assert.match(selectionVersion, new RegExp(index.responseHash.slice(0, 12)));
  assert.equal(Object.keys(index.lines).length, 269);
  assert.equal(Object.values(index.lines).flat().length, 276);
  const records = [sample(5361845), sample(11255325), sample(19821022), sample(67541)];
  const mixed = response(...records);
  assert.equal(serviceView(mixed).elements.length, 5);
  assert.deepEqual(powerView(mixed).elements, [way]);
  assert.deepEqual(storedOutputs({response:{elements:records}}).relations, records);
  for (const r of ['subway','tram','monorail','railway','funicular','train','light_rail'])
    assert.ok(selectsTag('route', r), r);
});

test('the offline class projection accepts only distinct, complete bindings of the requested kind', async () => {
  const {buildIndex} = await import('../scripts/build-service-line-index.mjs');
  const iri = id => ({type:'uri', value: 'http://www.wikidata.org/entity/' + id});
  const row = {line: iri('Q999'), kind: iri('Q520381')};
  const file = bindings => Buffer.from(JSON.stringify({results: {bindings}}));
  const output = buildIndex(file([row,{...row,kind: iri('Q125209036')}]), index.date);
  assert.deepEqual(output.lines, {Q999:['Q125209036','Q520381']});
  assert.throws(() => buildIndex(file([row]), 'yesterday'), /date/);
  for (const bindings of [[], [row,row], [null], [{...row,kind: iri('Q1')}],
    [{...row,line: iri('Q3|.+')}], [{...row,kind: {type:'literal',value:'Q520381'}}], Array(10001).fill(row)])
    assert.throws(() => buildIndex(file(bindings), index.date), /binding|query/);
});
