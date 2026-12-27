import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
import {buildStationSearchPacks} from '../scripts/build-station-search-packs.mjs';
import {stationKeyPack,stationNameKeys,stationQueryKey,stationExactKey} from '../styles/station-search-keys.mjs';
const r1={id:'node-1',lat:25,lon:121,feature:'station',station:'train',state:'present',name:'桃園',osm_version:1};
const r2={...r1,id:'way-1',lat:26,name:'桃園高鐵'};
const r3={...r1,id:'node-2',name:'Closed',state:'disused'};
const r4={...r1,id:'node-3',name:null};
const recordsBytes=gzipSync(JSON.stringify([r1,r2,r3,r4]));
const storageHash=createHash('sha256').update(recordsBytes).digest('hex');
const manifest={schema:1,complete:true,source:'OpenStreetMap via the Geofabrik extracts',stations:4,extract:{index:'source-A'},generated:'2026-12-04T00:00:00Z'};
const origin={storageHash,index:'source-A'};
const source=[{id:'node-1',version:1,labels:{'name:en':'Taoyuan'},context:{operator:'TRA'}},{id:'way-1',version:1,labels:{'name:en':'Taoyuan HSR'},context:{operator:'THSR'}},{id:'node-3',version:1,labels:{'name:en':'Tokyo'}}];
const input=(out,extra={})=>({out,manifest,recordsBytes,sourceBytes:gzipSync(JSON.stringify({schema:1,origin,stations:source})),...extra});
async function dir(root,info,q) {
  const key=stationQueryKey(q), pack=stationKeyPack(key), base=join(root,info.generation,pack);
  const d=JSON.parse(await readFile(base+'.json','utf8')); assert.equal(d.generation,info.generation);
  const entry=d.entries[key];
  if(!entry)return entry;
  const [offset,length,count]=entry;
  const bytes=(await readFile(base+'.pack')).subarray(offset,offset+length);
  assert.equal(bytes.length,length);
  const b=JSON.parse(gunzipSync(bytes));assert.equal(b.generation,info.generation);assert.equal(b.rows.length,count);
  return b.rows;
}
test('matches name boundaries, interior non-Latin and multi-codepoint keys',()=>{
  for(const [query,name] of [['Taoyuan','South Taoyuan Station'],['Tao','Taoyuan'],['st','New Station'],['府中','東京都府中市'],['𠮷野','東京都𠮷野'],['桃園a','桃園A express'],['são','São Bento'],['ko','Kobe'],['οσ','ΟΣ']]) {
    assert.ok(stationNameKeys(name).has(stationQueryKey(query)),query);
  }
  assert.equal(stationQueryKey('東'),null);
  assert.equal(stationNameKeys('Taoyuan').has(stationQueryKey('aoyuan')),false);
});
test('content-stamped packs preserve typed identity, aliases and no stale material',async()=>{
  const root=await mkdtemp(join(tmpdir(),'station-search-fixture-'));
  try{
    const info=await buildStationSearchPacks(input(root));
    assert.equal(info.rows,3);
    const rows=await dir(root,info,'Taoyuan');
    assert.deepEqual(rows.map(r=>[r[0],r[7].operator]),[['node-1','TRA'],['way-1','THSR']]);
    assert.deepEqual((await dir(root,info,'桃園')).map(r=>r[0]),['node-1','way-1']);
    assert.equal((await dir(root,info,'Tokyo'))[0][0],'node-3');
    assert.equal(await dir(root,info,'Closed'),undefined);
    assert.notEqual((await buildStationSearchPacks(input(root,{manifest:{...manifest,generated:'next'}}))).generation,info.generation);
    const wide=await buildStationSearchPacks(input(root,{cap:40}));
    assert.equal(await dir(root,wide,'Taoyuan'),null);
    assert.equal(await dir(root,wide,'zxyzz'),undefined);
    await assert.rejects(buildStationSearchPacks(input(root,{manifest:{...manifest,complete:false}})),/Complete extract/);
    await assert.rejects(buildStationSearchPacks(input(root,{manifest:{...manifest,extract:{index:'other'}}})),/not built/);
    await assert.rejects(buildStationSearchPacks(input(root,{sourceBytes:gzipSync(JSON.stringify({schema:1,origin,stations:[{...source[0],version:2}]}))})),/does not match/);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('capped prefix emits separate exact keys in its existing directory',async()=>{
  const root=await mkdtemp(join(tmpdir(),'station-search-exact-fixture-'));
  try{
    // One row fits at this cap; the two-row common prefix does not.
    const sourceBytes=gzipSync(JSON.stringify({schema:1,origin,stations:source}));
    const key=stationQueryKey('Taoyuan'), pack=stationKeyPack(key), cap=200;
    const info=await buildStationSearchPacks(input(root,{sourceBytes,cap}));
    const dir=JSON.parse(await readFile(join(root,info.generation,pack+'.json')));
    assert.equal(dir.entries[key],null);
    for(const [label,id] of [['Taoyuan','node-1'],['Taoyuan HSR','way-1']]){
      const [start,len,count]=dir.entries[stationExactKey(label)];
      assert.equal(count,1);assert.ok(len<=cap);
      const bytes=(await readFile(join(root,info.generation,pack+'.pack'))).subarray(start,start+len);
      assert.equal(JSON.parse(gunzipSync(bytes)).rows[0][0],id);
    }
    assert.equal(Object.hasOwn(dir.entries,stationExactKey('Taoyuan east')),false);
    assert.ok(info.exactKeys>=2);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('station packs include plain Latin spellings without changing labels, duplicating IDs or erasing accents',async()=>{
  const root=await mkdtemp(join(tmpdir(),'station-plain-latin-'));
  try {
    const stations=[
      {id:'node-1',version:1,labels:{'name:en':'Ōji','name:fr':'O\u0304ji','name:ja-Latn':'Ōji   station'}},
      {id:'way-1',version:1,labels:{'name:en':'Oji'}},
    ];
    const info=await buildStationSearchPacks(input(root,{sourceBytes:gzipSync(JSON.stringify({schema:1,origin,stations}))}));
    const rows=await dir(root,info,'Oji');
    assert.deepEqual(rows.map(r=>r[0]).sort(),['node-1','way-1']);
    assert.equal(rows.find(r=>r[0]==='node-1')[6]['name:en'],'Ōji');
    for(const label of ['Ōji','O\u0304ji'])assert.deepEqual((await dir(root,info,label)).map(r=>r[0]),['node-1']);
    assert.deepEqual((await dir(root,info,'桃園')).map(r=>r[0]),['node-1','way-1']);
  } finally {await rm(root,{recursive:true,force:true});}
});

test('a fallback spelling cannot crowd a direct prefix out of a bounded range',async()=>{
  const root=await mkdtemp(join(tmpdir(),'station-alias-cap-'));
  try {
    const stations=[{id:'node-1',version:1,labels:{'name:en':'São Paulo'}},{id:'way-1',version:1,labels:{'name:en':'Sao Miguel'}}];
    const info=await buildStationSearchPacks(input(root,{cap:200,sourceBytes:gzipSync(JSON.stringify({schema:1,origin,stations}))}));
    const key=stationQueryKey('Sao');
    const d=JSON.parse(await readFile(join(root,info.generation,stationKeyPack(key)+'.json')));
    assert.deepEqual((await dir(root,info,'Sao')).map(r=>r[0]),['way-1']);
    assert.deepEqual((await dir(root,info,'São')).map(r=>r[0]),['node-1']);
    assert.equal(d.limited[key],true);
  } finally {await rm(root,{recursive:true,force:true});}
});
