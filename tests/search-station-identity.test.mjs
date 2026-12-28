import test from 'node:test';
import assert from 'node:assert/strict';
import {searchResults, railwaySearchRows, tileStations} from '../styles/map-model.mjs';

const station = (id, name = 'Fixture Central', extra = {}) =>
  ({osm_id:id, name, railway:'station', latitude:25.05, longitude:121.61, ...extra});
const place = (id, opts = {}) =>
  ({osm_id:id, osm_type:'node', category:'railway', type:'station', lat:'25.0501', lon:'121.6101', name:'Fixture Central', ...opts});

test('collapse the same typed OSM object while preserving distinct nearby nodes', () => {
  const rail = searchResults([station(1), station('1', 'Alias'), station(2)], [place(1), place(3)]).rail;
  assert.deepEqual(rail.map(r=>r.osm_id), [1, 2, 3]);
  assert.equal(rail[0].name, 'Fixture Central');
});

test('absent IDs do not deduplicate unrelated rows and different typed IDs do not compare exactly equal', () => {
  const rail = searchResults([station(null)], [place(null, {name:'Other station'})]).rail;
  assert.equal(rail.length, 2);
  assert.equal(searchResults([station(1)], [place(1, {osm_type:'way', name:'Other station'})]).rail.length, 2);
});

test('nearby cross-source station areas with conflicting network or reference remain separate', () => {
  const initial = station(1, 'Fixture Central', {network:'Metro', ref:'R1'});
  for (const extratags of [{network:'Regional'}, {ref:'R2'}]) {
    assert.equal(searchResults([initial], [place(2, {osm_type:'way', extratags})]).rail.length, 2);
  }
  assert.equal(searchResults([initial], [place(2, {osm_type:'way', extratags:{ref:'R1'}})]).rail.length, 1);
  const tile = id => ({geometry:{type:'Point',coordinates:[121.6101,25.0501]},
    properties:{id,feature:'station',name:'Fixture Central',network:'Metro'}});
  assert.deepEqual(tileStations([tile('node-1-station'), tile('node-2-station')], 'Fixture', [121.61,25.05], [initial])
    .map(item=>item.osm_id), [2]);
});

test('ambiguous station labels use a supplied code, network or street, then coordinates', () => {
  const examples = [
    [station(1, 'Central', {ref:'R1'}), station(2, 'Central', {ref:'R2'}), /R1/, /R2/],
    [station(1, 'Central', {network:'Metro'}), station(2, 'Central', {network:'Regional'}), /Metro/, /Regional/],
    [station(1, 'Central', {'addr:street':'North Street'}), station(2, 'Central', {'addr:street':'South Street'}), /North Street/, /South Street/],
    [station(1, 'Central'), station(2, 'Central', {latitude:25.0502}), /25\.050000/, /25\.050200/],
  ];
  for (const [a,b,x,y] of examples) {
    const [first,second]=railwaySearchRows([a,b], item=>item.name);
    assert.equal(first.title, 'Central');
    assert.equal(second.title, 'Central');
    assert.match(first.detail,x);
    assert.match(second.detail,y);
    assert.equal(first.item,a);
    assert.equal(second.item,b);
  }
  assert.equal(railwaySearchRows([examples[2][0]], item=>item.name)[0].detail, 'station');
});

test('Atlas matches normalised whitespace in names while returning their original spelling',()=>{
  const feature={type:'Feature',geometry:{type:'Point',coordinates:[121,25]},properties:{id:'way-21',name:'Santa Margarida -  Dromèu'}};
  for(const q of ['Santa Margarida - Dromèu','Santa   Margarida - Drome\u0300u','Santa Margarida - Dromeu']){
    assert.deepEqual(tileStations([feature],q,[121,25]).map(r=>r.name),[feature.properties.name]);
  }
});

test('plain Latin queries find accent variants as separate results and respect exact names and word boundaries',()=>{
  const point=(id,name,x=121)=>({type:'Feature',geometry:{type:'Point',coordinates:[x,25]},properties:{id:'node-'+id,name}});
  const features=[point(10,'Ōji'),point(11,'Oji',122),point(12,'Oji East'),point(13,'Shinōji'),point(14,'Ōji West')];
  const matches=(q,list=features)=>tileStations(list,q,[121,25]).map(r=>r.osm_id);
  assert.deepEqual(matches('Oji'),[11,10,12,14]);
  assert.deepEqual(matches('Ōji'),[10,14]);
  assert.deepEqual(matches('O\u0304ji'),[10,14]);
  assert.deepEqual(matches('Rakos',[point(15,'Rákos'),point(16,'Rákospalota')]),[15,16]);
  assert.deepEqual(matches('うえの',[point(17,'うえの'),point(18,'ゔえの')]),[17]);
  assert.deepEqual(matches('شمال',[point(19,'شَمَال')]),[]);
  assert.deepEqual(matches('Oji',[point(20,'Oji 10')]),[20]);
  assert.deepEqual(matches('Terminal 10',[point(21,'Términal 1')]),[]);
  assert.deepEqual(matches('O.ji'),[]);
  assert.deepEqual(matches('Oji',[point(23,'Oji'),point(24,'Ōji')]),[23,24]);
});

test('a matching translation supplies only a display fallback and cannot merge stations or override a preferred title',()=>{
  const raw={'name:etymology':'Bridge','name:fr':'Étang Nord','name:es':'Etang','name:it':'Etang Est',feature:'station'};
  const point=(n,extras={})=>({geometry:{type:'Point',coordinates:[3,42]},properties:{id:'node-'+n,...raw,...extras}});
  const results=tileStations([point(1),point(2)],'Etang',[3,42]);
  const rows=railwaySearchRows(searchResults(results,[]).rail,()=>null);
  assert.deepEqual(rows.map(r=>r.title),['Etang','Etang']);
  assert.deepEqual(rows.map(r=>r.item.osm_id),[1,2]);
  assert.equal(rows[0].item.name,undefined);
  assert.equal(railwaySearchRows(results,()=> 'Local title')[0].title,'Local title');
  assert.deepEqual(tileStations([point(1)],'Bridge',[3,42]),[]);
  assert.deepEqual(tileStations([point(1)],'tang',[3,42]),[]);
  assert.equal(railwaySearchRows([{feature:'halt'}],()=>null)[0].title,'Unnamed facility');
  assert.equal(railwaySearchRows([{ref:'ST'}],()=>null)[0].title,'ST');
});
