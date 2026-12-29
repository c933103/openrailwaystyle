import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {addResult, commitStage, discardStage, readTable, routeView, serviceRoutes, toTable, wayRoutes, writeTable} from '../scripts/service-routes.mjs';
import {readServiceTable} from '../scripts/service-routes-files.mjs';
import {reconcileRelations, relationStatus} from '../scripts/service-relations.mjs';
import {isServiceCandidate, selectService, selectionVersion, previousTrainVersion, previousUrbanVersion} from '../scripts/service-selection.mjs';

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

// Distinct stop positions on the two tracks. Both PTv2 relations describe
// the same urban route and identify different trips on that route.
function city(id, fields = {}, calls = id === 1 ? [101,102,103] : [104,105,106]) {
  return route(id, {route:'tram', operator:'Urban Transit', network:'City', service:'urban',
    ref:'N9', name:'Night tram', wikidata:'Q6789', 'gtfs:feed':'local',
    'gtfs:route_id':'night', 'gtfs:trip_id':'trip-' + id, ...fields}, calls);
}

test('distinct urban trips require separate evidence for the route in both directions', async () => {
  for (const fields of [{}, {route:'subway', ref:'9'}, {route:'monorail'}, {route:'light_rail'}]) {
    const a=city(1,fields), b=city(2,fields);
    assert.equal(selectService(a).state,'unresolved');
    assert.equal(serviceRoutes(observe(a)).size,0);
    const both=observe(a,b);
    for (const data of [both,observe(b,a), readTable(writeTable(both)), await readServiceTable(gzipSync(writeTable(both)))]) {
      assert.equal(new Set(serviceRoutes(data).values()).size,1);
      assert.equal(view(data).kind,a.tags.route);
      assert.equal(view(data).selection.reason,'reciprocal_urban_route');
      assert.equal(view(data).selection.peer.relation,2);
      assert.equal(view(data).selection.inputs['gtfs:trip_id'],'trip-1');
      assert.equal(data.routes.get('r1').evidence.view.active,false);
      assert.deepEqual(wayRoutes(data.ways.get(10),data.routes),['r1','r2']);
    }
  }
});

test('shared names, shared stops and timetable codes cannot override a conflicting route identity', () => {
  for (const changed of [
    {route:'train'}, {route:'subway'}, {ref:'N8'}, {from:'Other'}, {to:'Other'},
    {operator:'Other'}, {network:'Other'}, {colour:'blue'}, {'operator:wikidata':'Q1'},
    {'network:wikidata':'Q2'}, {wikidata:'Q3'}, {wikidata:'Q4;Q5'}, {train_number:'100'},
    {trip_id:'x'}, {'gtfs:trip_id':'trip-1'}, {'gtfs:trip_id':'2;3'}, {'gtfs:feed':'other'},
    {'gtfs:feed_id':'contradiction'}, {'gtfs:feed':''}, {'gtfs:route_id':'elsewhere'},
    {'gtfs:route_id':'night;express'}, {'gtfs:route_id':''}, {'public_transport:version':'1'},
    {usage:'tourism'}, {service:'special'}, {passenger:'no'}
  ]) {
    const data=observe(city(1),city(2,changed,[103,102,101]));
    assert.equal(serviceRoutes(data).size,0,JSON.stringify(changed));
  }
  assert.equal(serviceRoutes(observe(city(1),city(2,{},[103]))).size,0);
  assert.equal(serviceRoutes(observe(city(1,{route:'train'}),city(2,{route:'train'}))).size,0);
});

test('urban corroboration requires accepted versions and expires when the other direction retires', () => {
  const data=observe(city(1));
  addResult(data,source([city(2)]),'other');
  assert.equal(serviceRoutes(data).size,0);
  commitStage(data,'other');
  assert.equal(serviceRoutes(data).size,2);
  commitStage(data,'other');
  assert.equal(serviceRoutes(readTable(writeTable(data))).size,0);
  const future=readTable('');
  addResult(future,source([city(1),city(2)],'2026-10-01T00:00:00Z'),'mixed');
  commitStage(future,'mixed');
  assert.equal(serviceRoutes(future).size,0);
});

test('a new verified urban direction can supersede a retained conflict but a pending one cannot', async () => {
  const data=observe(city(1),city(2));
  addResult(data,source([city(2,{via:'Diversion'})]),'other');
  commitStage(data,'other');
  assert.equal(serviceRoutes(data).size,0);
  const update={...city(2),version:3,timestamp:'2026-10-04T00:00:00Z'};
  addResult(data,source([update],'2026-10-05T00:00:00Z'),'other');
  assert.equal(serviceRoutes(data).size,0);
  commitStage(data,'other');
  for (const copy of [data,readTable(writeTable(data)), await readServiceTable(gzipSync(writeTable(data)))]) {
    const item=copy.routes.get('r2').evidence;
    assert.deepEqual(item.supplemental.revisions.map(r=>[r.version,r.conflict]),[[3,false],[2,true]]);
    assert.equal(serviceRoutes(copy).size,2);
    assert.equal(view(copy).selection.peer.version,3);
  }
  const gone=data.routes.get('r2').evidence;
  gone.supplemental.revisions=gone.supplemental.revisions.filter(r=>r.version===2);
  assert.equal(serviceRoutes(readTable(writeTable(data))).size,0);
  delete gone.supplemental;
  assert.equal(serviceRoutes(readTable(writeTable(data))).size,0);
});

// Numeric public line references can look like train numbers. Model the
// full reversed stops of OSM relations 16254711 and 16254712 with local IDs.
function commuter(id, fields={}, stops=id===1?[20,21,22,23]:[23,22,21,20]) {
  const [from,to]=id===1?['North','South']:['South','North'];
  return route(id,{ref:'116',service:'commuter',name:'Train 116: '+from+' => '+to,
    operator:'Regional Transit',network:'Regional Transit',from,to,...fields},stops);
}

test('a numeric commuter code needs two current itineraries with reversed calls', async () => {
  for(const fields of [{},{service:'urban'},{ref:'1056',name:'Express 1056'}]) {
    const a=commuter(1,fields), b=commuter(2,fields);
    assert.ok(isServiceCandidate(a));
    assert.equal(selectService(a).state,'unresolved');
    assert.equal(serviceRoutes(observe(a)).size,0);
    const both=observe(a,b);
    for(const table of [both,observe(b,a),readTable(writeTable(both)),await readServiceTable(gzipSync(writeTable(both)))]) {
      assert.equal(serviceRoutes(table).size,2);
      assert.equal(new Set(serviceRoutes(table).values()).size,1);
      assert.equal(view(table).kind,'commuter');
      assert.equal(view(table).selection.reason,'reciprocal_commuter_code');
      assert.equal(view(table).selection.peer.relation,2);
      assert.equal(view(table,'r2').selection.peer.relation,1);
      assert.equal(table.routes.get('r1').evidence.view.active,false);
    }
  }
});

test('conflicting or insufficient evidence never turns a train number into a commuter code', () => {
  for (const change of [{service:'regional'},{service:'urban'},{service:'freight'},
    {'operator:wikidata':'Q1'},{'network:wikidata':'Q2'},{operator:'Other'},
    {train_number:'116'},{'train:number':'116'},{'gtfs:trip_id':'116'},{passenger:'no'},
    {from:'Airport'},{wikidata:'Q33'},{'public_transport:version':'1'}]) {
    assert.equal(view(observe(commuter(1),commuter(2,change))).active,false,JSON.stringify(change));
  }
  for (const [first,second] of [
    [[1,2],[2,1]],[[1,2,3],[3,2,1,2]],[[1,2,3],[3,1,2]],[[1,2,3],[3,4,1]],[[1,2,3,1],[1,3,2,1]],
  ]) assert.equal(serviceRoutes(observe(commuter(1,{},first),commuter(2,{},second))).size,0);
  for(const fields of [{ref:'116;117'},{'operator:wikidata':''},{'network:wikidata':''},{service:'national'}])
    assert.equal(serviceRoutes(observe(commuter(1,fields),commuter(2,fields))).size,0);
  const both=observe(commuter(1),commuter(2));
  addResult(both,source([commuter(1)]),'test');
  commitStage(both,'test');
  assert.equal(serviceRoutes(both).size,0);
});

test('a disagreement within the same revision withdraws numeric peer support in either order', () => {
  const choices=[commuter(2),commuter(2,{via:'Other corridor'})];
  for(const [first,second] of [choices,choices.toReversed()]) {
    const data=observe(commuter(1),first);
    assert.equal(serviceRoutes(data).size,2);
    addResult(data,source([second]),'second');
    commitStage(data,'second');
    assert.equal(serviceRoutes(data).size,0);
    assert.equal(serviceRoutes(readTable(writeTable(data))).size,0);
  }
});

test('the exact preceding train proof stays readable without extending old decisions to urban pairs', () => {
  const old=(a,b,version)=>readTable(writeTable(observe(a,b)).replaceAll(selectionVersion,version));
  assert.equal(serviceRoutes(old(route(1),route(2),previousTrainVersion)).size,2);
  assert.equal(serviceRoutes(old(route(1),route(2),'other')).size,0);
  assert.equal(serviceRoutes(old(city(1),city(2),previousTrainVersion)).size,0);
  assert.equal(serviceRoutes(old(route(1),route(2),previousUrbanVersion)).size,2);
  assert.equal(serviceRoutes(old(city(1),city(2),previousUrbanVersion)).size,2);
  for (const version of [previousTrainVersion,previousUrbanVersion,'other'])
    assert.equal(serviceRoutes(old(commuter(1),commuter(2),version)).size,0);
});

test('contradictory observations of the same urban trip never provide a peer', () => {
  for (const change of [{'gtfs:route_id':'other'}, {'gtfs:trip_id':'other'}, {via:'Diversion'}]) {
    const cases = [city(2),city(2,change)];
    for (const [a,b] of [cases,cases.toReversed()]) {
      const table=observe(city(1),a);
      const expected=a.tags['gtfs:route_id']==='night' ? 2 : 0;
      assert.equal(serviceRoutes(table).size,expected);
      addResult(table,source([b]),'second');
      assert.equal(serviceRoutes(table).size,expected);
      commitStage(table,'second');
      assert.equal(serviceRoutes(table).size,0);
      assert.equal(serviceRoutes(readTable(writeTable(table))).size,0);
    }
  }
});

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
