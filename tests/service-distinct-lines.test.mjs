import test from 'node:test';
import assert from 'node:assert/strict';
import {addResult, commitStage, discardStage, readTable, serviceRoutes, toTable, writeTable} from '../scripts/service-routes.mjs';

// Synthetic short tracks model two independent shuttles sharing a badge
// and colour, each with inbound and outbound PTv2 relations.
const revision = {version: 2, timestamp: '2026-09-09T10:00:00Z'};
const source = (declarations, day = 10) => toTable({
  osm3s: {timestamp_osm_base: '2026-09-' + day + 'T11:00:00Z'}, elements: [
    ...declarations,
    ...Array.from({length: 6}, (_, i) => ({...revision, type: 'way', id: 11 + i, nodes: [100 + i,200 + i],
      tags: {railway: 'subway'}, geometry: [{lon: 4 + i * .03,lat: 51},{lon: 4.01 + i * .03,lat: 51}]}))
  ]
});
function services() {
  return [1,2,3,4].map(id => {
    const line = id < 3 ? 1 : 2, [a,b] = line === 1 ? ['Hill','Town'] : ['Lake','Port'];
    const [from,to] = id % 2 ? [a,b] : [b,a];
    return {...revision, type:'relation', id,
      tags: {type:'route', route:'subway', ref:'S', 'public_transport:version':'2', network:'City', 'network:wikidata':'Q401',
        operator:'Metro', colour:'#888888', wikidata:'Q' + line, from, to,
        name:(line === 1 ? 'Hill Shuttle' : 'Lake Shuttle') + ': ' + from + ' → ' + to,
        'gtfs:feed':'metro', 'gtfs:route_id':'S' + line},
      members:[{type:'node',ref:30 + id,role:'stop'}, {type:'way',ref:40 + id,role:'platform_exit_only'},
        {type:'way',ref:10 + id,role:''}]};
  });
}
function table(declarations = services()) {
  const t = readTable('');
  addResult(t, source(declarations), 'A');
  commitStage(t, 'A');
  return t;
}
const groups = t => [...new Set(serviceRoutes(t).values())].map(v => v.relations).sort(([a],[b]) => a - b);
const separate = [[1,2],[3,4]], together = [[1,2,3,4]];

test('nearby independently identified lines retain separate names, relations and timetable IDs', () => {
  const t = table(services().reverse());
  for (const input of [t, readTable(writeTable(t))]) {
    assert.deepEqual(groups(input), separate);
    const routes = serviceRoutes(input);
    assert.deepEqual(routes.get('r1').timetable.routeIds, ['S1']);
    assert.deepEqual(routes.get('r4').timetable.routeIds, ['S2']);
    assert.equal(routes.get('r3').label, 'Lake Shuttle');
    assert.equal(routes.get('r4').relation, 3);
  }
});

test('a reverse direction in a different source colour confirms a line without overwriting that colour', () => {
  const rows = services();
  for (const {tags} of rows) {
    delete tags['gtfs:feed'];
    delete tags['gtfs:route_id'];
  }
  rows[3].tags.colour = '#121212';
  assert.deepEqual(groups(table(rows)), [[1,2],[3],[4]]);
  rows[3].tags.network = 'Elsewhere';
  assert.deepEqual(groups(table(rows)), [[1,2,3],[4]]);
});

test('a complete declaration can name a partial path, but even unreturned members can connect lines', () => {
  // The Oshiage Line retains disused members excluded by the track filter.
  const rows = services(), unreturned = {type:'way', ref:888, role:''};
  rows[0].members.push(unreturned);
  const t = table(rows);
  assert.equal(t.ways.has(888), false);
  assert.deepEqual(groups(t), separate);
  rows[3].members.push(unreturned);
  assert.deepEqual(groups(table(rows)), together);
});

test('keep the existing group for shared infrastructure, calls, names or ambiguous support', () => {
  for (const change of [
    r => r[2].members[2].ref = 11,
    r => r[2].members[1].ref = 41,
    r => r[2].members[0].ref = 31,
    r => r[2].tags.name = 'Hill Shuttle',
    r => r[2].tags.to = 'Somewhere',
    r => r[2].tags.wikidata = 'Q2;Q3',
    r => delete r[2].tags.wikidata,
    r => r[2].tags['network:wikidata'] = 'Q402',
    r => r.forEach(({tags}) => tags['operator:wikidata'] = 'Q77;Q88'),
    r => r[2].tags['gtfs:feed_id'] = 'another',
    r => r[2].tags['gtfs:route_id'] = 'S1;S2',
    r => r.slice(2).forEach(({tags}) => tags['gtfs:route_id'] = 'S1'),
    r => r[2].tags['gtfs:feed'] = 'another',
    r => delete r[2].version
  ]) {
    const rows = services();
    change(rows);
    assert.deepEqual(groups(table(rows)), together, change.toString());
  }
  assert.deepEqual(groups(table(services().slice(0,3))), [[1,2,3]]);
});

test('only accepted current evidence can disambiguate, including across stage retirement and conflicts', () => {
  const t = table(), partial = services().slice(0,3);
  addResult(t, source(partial,11), 'A');
  assert.deepEqual(groups(t), separate);
  commitStage(t, 'A');
  assert.deepEqual(groups(t), [[1,2,3]]);
  addResult(t, source(services(),12), 'A');
  // A pending-only route can draw. It cannot corroborate an identity.
  assert.deepEqual(groups(t), together);
  discardStage(t, 'A');
  assert.deepEqual(groups(t), [[1,2,3]]);
  const u = table(), other = services();
  other[1].tags.wikidata = 'Q3';
  addResult(u, source(other,12), 'B');
  commitStage(u,'B');
  assert.deepEqual(groups(u), together);
  const latest = services();
  latest[1].version++;
  latest[1].timestamp = '2026-09-13T00:00:00Z';
  addResult(u, source(latest,13), 'B');
  commitStage(u,'B');
  assert.deepEqual(groups(u), separate);
});

test('a missing revision envelope or a nonmatching declaration never supplies a direction', () => {
  for (const change of [e => delete e.supplemental, e => e.supplemental.revisions[0].version++,
    e => e.supplemental.revisions[0].declaration = 'obsolete', e => e.supplemental.revisions[0].conflict = true]) {
    const t = table();
    change(t.routes.get('r3').evidence);
    assert.deepEqual(groups(t), together, change.toString());
  }
});

test('a conflicted declaration is still ineligible to draw or support its peer', () => {
  const t = table();
  t.routes.get('r3').evidence.conflict = true;
  assert.deepEqual(groups(t), [[1,2,4],[3]]);
});
