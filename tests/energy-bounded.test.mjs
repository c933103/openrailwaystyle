import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,rmSync,truncateSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EnergySpool} from '../scripts/energy-spool.mjs';
import {CircuitIndex} from '../scripts/energy-circuit-index.mjs';
import {tractionCircuitEvidence} from '../scripts/energy-circuit-evidence.mjs';
import {energyNetworkGeoJSON} from '../scripts/energy-network-data.mjs';
import {classifyNetwork,featureCollectionJson} from '../scripts/energy-network-stage.mjs';
import {ENERGY_TIERS} from '../scripts/energy-network-schema.mjs';
import {networkTiles,networkShards} from '../scripts/energy-network-tiles.mjs';
import {heritageBundles} from '../scripts/heritage-data.mjs';

function scratch(t) {
  const dir=mkdtempSync(join(tmpdir(),'energy-staging-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}
const tiny={runBytes:92,blockBytes:34};

test('bounded runs retain order, ties and multibyte text across blocks, including the final short block',t=>{
  const dir=scratch(t),file=join(dir,'test.bin');
  const rows=Array.from({length:91},(_,i)=>['way-'+(5*i%9),i?'東京\t'+i:'']);
  for(const sort of [false,true]) {
    const spool=new EnergySpool(file,{...tiny,sort});
    for(const row of rows)spool.add(...row);
    const expected=sort?[...rows].sort(([a],[b])=>a.localeCompare(b)):rows;
    assert.deepEqual([...spool.rows()],expected);
    assert.deepEqual([...spool.rows()],expected);
    assert.throws(()=>spool.add('x','late'),/sealed/);
    truncateSync(file,spool.bytes-1);
    assert.throws(()=>[...spool.rows()],/Truncated/);
    spool.close();
    assert.deepEqual(readdirSync(dir),[]);
  }
});

const electric={power:'line',voltage:'25000;15000',frequency:'50;16.7'};
const circuit=(id,nodes,t={})=>({type:'way',id,nodes,tags:{...electric,...t}});
test('junction sorting preserves conductor identity, facility evidence and endpoint propagation in either direction',t=>{
  const path=join(scratch(t),'nodes');
  const elements=[
    circuit(1,[12,13,14],{usage:'traction'}),
    circuit(2,[14,15,16,17]),
    circuit(3,[18,15,19]), // shared interiors alone
    circuit(4,[20,16,21]),
    circuit(5,[16,22],{voltage:'15000',frequency:'16.7'}), // bridges just the second pair
    circuit(6,[16,23],{voltage:'15000',frequency:'50'}),
    circuit(7,[22,25],{construction:'yes'}),
    circuit(8,[22,26],{line:'busbar'}),
    circuit(9,[26,27],{power:'cable'}),
    circuit(10,[29,30,31],{voltage:'25000;25000',frequency:'50'}),
    circuit(11,[],{usage:'traction'}),
    {type:'node',id:13,tags:{...electric,power:'substation',substation:'traction'}},
    {type:'way',id:55,nodes:[20,30],tags:{power:'converter',usage:'railway',voltage:'25000',frequency:'50'}}
  ];
  const expected=tractionCircuitEvidence(elements);
  assert.deepEqual([...expected.keys()].sort(),['way-1','way-10','way-11','way-2','way-4','way-5']);
  assert.match(expected.get('way-4').circuit_connection_basis,/facility/);
  assert.equal(expected.get('way-4').circuit_electrical_pairs,'15000/16.7;25000/50');
  for(const order of [elements,[...elements].reverse()]) {
    const graph=new CircuitIndex(path,tiny);
    for(const element of order)graph.add(element);
    assert.deepEqual(graph.finish(),expected);
  }
});

const point=(id,lon,lat,tags={power:'generator'})=>({type:'node',id,lon,lat,tags});
const way=(id,line,tags)=>({type:'way',id,tags,geometry:line.map(([lon,lat])=>({lon,lat}))});
const plant=(id,x,y)=>way(id,[[x,y],[x+.001,y],[x+.001,y+.001],[x,y+.001],[x,y]],{power:'plant'});
const track=(id,x,y,tags={})=>way(id,[[x-.001,y],[x+.002,y]],{railway:'rail',...tags});
const elements=[
  track(110,0,0.0005,{service:'siding',bridge:'yes'}),
  track(22,0,0.0005,{service:'spur'}),
  track(102,0,0.0004,{service:'siding'}),
  point(21,.00008,.0003,{railway:'loading_rack'}),
  plant(19,0,0),
  track(777,1,83.00131),plant(96,1,83),
  track(31,5,4.0003,{service:'siding',disused:'yes'}),plant(35,5,4),
  track(501,10,1.0014),plant(510,10,1),
  plant(50,-179.9999,0),
  way(333,[[179.9999,0],[-179.9999,.0009]],{railway:'rail'}),
  point(2,179.999999,0),point(81,-179.999999,0),point(1,9,89),
  point(91,-.00001,0,{railway:'fuel',fuel:'hydrogen',name:'試験'}),
  way(103,[[-0.1,.001],[0,0],[.1,-.001]],{...electric,usage:'traction'}),
  way(104,[[0,0],[.0000001,.0000001]],{power:'cable'}),
  way(105,[[0,0],[.001,.001]],{railway:'rail',power:'minor_line'}),
];
test('packed tracks and ordered export retain every feature, mapped relationship and tie break',async t=>{
  const dir=scratch(t);
  const spool=new EnergySpool(join(dir,'out'),{...tiny,sort:false});
  const read=async(pbf,{keep,onElement})=>{
    for(const e of elements)if(keep(e))await onElement(e);
    return {withoutGeometry:0};
  };
  await classifyNetwork('fixture',dir,spool,{read,phase:()=>{}});
  const expected=energyNetworkGeoJSON(elements);
  const bytes=[...featureCollectionJson(spool)].join('');
  assert.equal(bytes,JSON.stringify(expected));
  const properties=id=>expected.features.find(f=>f.id==='way-'+id).properties;
  assert.equal(properties(19).rail_sidings,'way-102');
  assert.equal(properties(19).loading_rack_evidence,'node-21');
  assert.equal(properties(96).nearby_track,'way-777');
  assert.equal(properties(35).siding_evidence,'Not recorded');
  assert.equal(properties(510).siding_evidence,'Not recorded');
  assert.match(properties(50).siding_evidence,/Dateline/);
  spool.close();
  assert.deepEqual(readdirSync(dir),[]);
});

test('partitioned bundles match every byte of the whole-input pyramid including buffers, tiny lines, poles and wrap',t=>{
  const dir=scratch(t),path=join(dir,'tiles.bin');
  const spool=new EnergySpool(join(dir,'test.bin'),{...tiny,sort:false});
  const data=energyNetworkGeoJSON(elements);
  data.features.push({type:'Feature',id:'relation-1',properties:{energy_minzoom:5},geometry:{
    type:'GeometryCollection',geometries:[
      {type:'MultiLineString',coordinates:[[[11.24999,0],[11.26,.01]],[[11.2789,-.1],[11.3,-.2]]]},
      {type:'Point',coordinates:[-11.25,.001]}
    ]
  }});
  for(const f of data.features)spool.add(String(f.properties.energy_minzoom),JSON.stringify(f));
  for(const tier of Object.values(ENERGY_TIERS)){
    const features=data.features.filter(f=>f.properties.energy_minzoom<=tier.maxzoom);
    const whole=networkTiles({...data,features},{minZoom:tier.minzoom,maxZoom:tier.maxzoom});
    const expected=heritageBundles(whole,tier.bundleZoom);
    const actual=new Map();
    let tiles=0;
    for(const shard of networkShards(spool,path,tier,tiny)){
      tiles+=shard.tiles;
      for(const [key,body] of shard.bundles){
        assert.ok(!actual.has(key),'duplicate '+key);
        actual.set(key,body);
      }
    }
    assert.equal(tiles,whole.size);
    assert.ok(actual.size);
    assert.deepEqual([...actual.keys()].sort(),[...expected.keys()].sort());
    for(const [key,body] of expected)assert.ok(body.equals(actual.get(key)),key);
  }
  spool.close();
  assert.deepEqual(readdirSync(dir),[]);
});
