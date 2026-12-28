import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {addResult, commitStage, discardStage, readTable, routeView, serviceRoutes, toTable, wayRoutes, writeTable} from '../scripts/service-routes.mjs';
import {readServiceTable} from '../scripts/service-routes-files.mjs';
import {reconcileRelations, relationStatus} from '../scripts/service-relations.mjs';
import {isServiceCandidate, selectService} from '../scripts/service-selection.mjs';

// Small synthetic track and stop data. Operator and network tags model the
// public ICE 41 relations 382440 v564 and 1311413 v604. See data-maintenance.
const node = ref => ({type: 'node', role: 'stop', ref});
const way = {type: 'way', ref: 10, role: ''};
const identity = {operator: 'DB Fernverkehr', 'operator:wikidata': 'Q452140', network: 'DB InterCityExpress',
  'network:wikidata': 'Q129172', 'public_transport:version': '2', ref: 'ICE 41', service: 'national', colour: '#bc0012'};
const t = {timestamp: '2026-10-02T00:00:00Z', version: 2};
function route(id, fields = {}, stops = id === 1 ? [20,21,22] : [22,23,20]) {
  const [from,to] = id === 1 ? ['München','Essen'] : ['Essen','München'];
  return {type: 'relation', id, ...t, tags: {type: 'route', route: 'train', ...identity, from, to, ...fields},
    members: [...stops.map(node), way]};
}
const geometry = {id: 10, type: 'way', tags: {railway: 'rail'}, ...t, nodes: [1,2], geometry: [{lon: 8,lat: 50},{lon: 8.01,lat: 50.01}]};
const source = (relations, stamp='2026-10-03T00:00:00Z') => toTable({osm3s: {timestamp_osm_base: stamp}, elements:[...relations,geometry]});
const observe = (...rr) => {
  const table = readTable('');
  addResult(table, source(rr), 'test');
  commitStage(table, 'test');
  return table;
};
const view = (table, key='r1') => routeView(table.routes.get(key));

test('stable line codes with opposite calls identify a service, independently of order and language', async () => {
  for (const fields of [{}, {ref: 'Z31', operator: 'Route company', network: 'North', service: 'regional'},
    {ref: 'R123', service: 'long_distance'}, {ref: '線 4', service: 'highspeed'}]) {
    const a = route(1,fields), b = route(2,fields);
    assert.ok(isServiceCandidate(a));
    assert.equal(selectService(a).state,'unresolved', 'a single code is not proof');
    const data = observe(b,a);
    for (const table of [data, observe(a,b), readTable(writeTable(data)), await readServiceTable(gzipSync(writeTable(data)))]) {
      const line = view(table);
      assert.equal(line.kind,'rail');
      assert.equal(line.selection.reason,'reciprocal_line_code');
      assert.deepEqual(line.selection.peer, {relation:2, ...t, snapshot:'2026-10-03T00:00:00Z'});
      assert.equal(new Set(serviceRoutes(table).values()).size,1);
      assert.deepEqual(wayRoutes(table.ways.get(10),table.routes),['r1','r2']);
      assert.equal(table.routes.get('r2').evidence.view.active,false,'the original declaration is retained');
    }
  }
});

test('train numbers, non-reciprocal patterns and unscoped identifiers cannot support a line', () => {
  for (const b of [
    route(2, {ref: 'ICE 42'}), route(2, {from: 'Somewhere'}), route(2, {colour: 'black'}),
    route(2, {'network:wikidata': 'Q999'}), route(2, {'operator:wikidata': 'Q999'}),
    route(2, {operator: 'Another operator'}), route(2, {network: ''}), route(2, {service: 'freight'}),
    route(2, {train_number: '505'}), route(2, {passenger: 'no'}), route(2, {'gtfs:trip_id':'x'}),
    route(2, {}, [20,21,22]), route(2, {}, [22,20,22]), route(2, {}, [22,23,24]),
    {...route(2), timestamp: null}, {...route(2), members:[node(22),node(20),{...way,ref:11}]},
  ]) {
    const data = observe(route(1),b);
    assert.equal(view(data).active,false);
    assert.equal(serviceRoutes(data).size,0);
  }
  for (const ref of ['505','TGV 505;506', '#500','7A','']) {
    assert.equal(serviceRoutes(observe(route(1,{ref}),route(2,{ref}))).size,0,ref);
  }
  // A stop and its platform are not two independent observations.
  const both = (id, reverse) => {
    const calls = [node(20),{...node(22),role:'platform'}];
    if(reverse) calls.reverse();
    return {...route(id),members:[...calls,way]};
  };
  assert.equal(serviceRoutes(observe(both(1,false),both(2,true))).size,0);
});

test('pending peers do not count, rejected changes leave support intact and retiring a peer revokes its support', () => {
  const table = observe(route(1));
  addResult(table,source([route(2)]),'other');
  assert.equal(serviceRoutes(table).size,0);
  commitStage(table,'other');
  assert.equal(serviceRoutes(table).size,2);
  addResult(table,source([route(2,{ref:'B6'})]),'other');
  assert.equal(serviceRoutes(table).size,2);
  discardStage(table,'other');
  assert.equal(serviceRoutes(table).size,2);
  commitStage(table,'other');
  assert.equal(serviceRoutes(table).size,0);
  assert.deepEqual(wayRoutes(table.ways.get(10), table.routes),[]);
  table.routes.get('r1').linePeer={relation:2,...t};
  assert.equal(serviceRoutes(readTable(writeTable(table))).size,0,'a stale persisted pairing cannot supply the peer');
});

test('a retained watermark and pending regional observations cannot substitute for accepted membership', async () => {
  const table = observe(route(1));
  addResult(table,source([route(2)]),'former');
  commitStage(table,'former');
  addResult(table,source([route(2)]),'pending');
  assert.equal(serviceRoutes(table).size,2);
  commitStage(table,'former');
  assert.ok(table.routes.get('r2').evidence);
  assert.ok(table.routes.get('r2').next.pending);
  for (const copy of [table, readTable(writeTable(table)), await readServiceTable(gzipSync(writeTable(table)))]) {
    assert.equal(serviceRoutes(copy).size,0);
    assert.deepEqual(wayRoutes(copy.ways.get(10),copy.routes),[]);
  }
  commitStage(table,'pending');
  assert.equal(serviceRoutes(table).size,2);
  table.ways.get(10).routes.pending = [];
  assert.equal(serviceRoutes(readTable(writeTable(table))).size,0,'only a supported track membership counts');
});

test('selection upgrades are order independent and never upgrade an unverified source date', () => {
  const first = observe(route(1),route(2));
  const e = first.routes.get('r1').evidence;
  const old = {...e,view:{...e.view,selection:{version:'previous',state:'unresolved',reason:'unknown_passenger_line'}}};
  for (const pair of [[e,old],[old,e]]) {
    assert.deepEqual(reconcileRelations(...pair).view,e.view);
  }
  const later = {...old, snapshot:'2026-10-05T00:00:00Z'};
  assert.deepEqual(reconcileRelations(e,later).view,later.view);
  const table = readTable('');
  addResult(table,source([route(1),route(2)],'2026-10-01T00:00:00Z'),'mixed');
  commitStage(table,'mixed');
  assert.equal(relationStatus(table.routes.get('r1').evidence).status,'unknown');
  assert.equal(view(table).selection.peer.snapshot,null);
});

test('a conflicting endpoint of the same revision or a rerouted newer revision breaks the pair', () => {
  const conflict = observe(route(1),route(2),route(2,{from:'Elsewhere'}));
  assert.equal(serviceRoutes(conflict).size,0);
  const table = observe(route(1),route(2));
  const newer = {...route(2,{from:'Elsewhere'}),version:3,timestamp:'2026-10-04T00:00:00Z'};
  addResult(table,source([newer],'2026-10-05T00:00:00Z'),'new');
  commitStage(table,'new');
  assert.equal(serviceRoutes(table).size,0);
});
