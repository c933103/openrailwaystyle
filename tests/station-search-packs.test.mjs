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
async function dir(root,info,q,specific=false) {
  const key=stationQueryKey(q), pack=stationKeyPack(key), base=join(root,info.generation,pack);
  const d=JSON.parse(await readFile(base+'.json','utf8')); assert.equal(d.generation,info.generation);
  const entry=d.entries[specific?stationExactKey(q):key];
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

test('current station aliases respect typed versions, multilingual labels, escaped lists and status',async t=>{
  const {stationSearchSource}=await import('../scripts/station-search-source.mjs');
  const {stationAliases}=await import('../styles/station-search-keys.mjs');
  const root=await mkdtemp(join(tmpdir(),'station-current-aliases-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const labels={alt_name:'中環; Victoria; X;;Y; Z\\;W','official_name:fr':'Gare de l’Est',short_name:'Hŏffên',
    'loc_name:zh-Hant':'東站',int_name:'International',reg_name:'Regional',nat_name:'National'};
  const ignored={old_name:'Earlier',nameplate:'Wrong','alt_name:etymology':'History',proposed_name:'Future'};
  const records=[r1,r2,r3,r4];
  const elements=[
    {type:'node',id:1,version:1,tags:{...labels,...ignored}},
    {type:'way',id:1,version:2,tags:{alt_name:'Stale'}},
    {type:'node',id:2,version:1,tags:{alt_name:'Closed'}},
    {type:'node',id:3,version:1,tags:{official_name:'Hoffen'}},
  ];
  const side=stationSearchSource(records,elements);
  assert.deepEqual(side.stations[0].labels,labels);
  assert.deepEqual(stationAliases({alt_name:labels.alt_name}),['中環','Victoria','X;Y','Z;W']);
  const info=await buildStationSearchPacks(input(root,{sourceBytes:gzipSync(JSON.stringify({...side,origin}))}));
  for(const q of ['Victoria','東站','Gare de','National','Regional','International','中環','X;Y','Z;W','Hŏffên'])
    assert.deepEqual((await dir(root,info,q)).map(row=>row[0]),['node-1'],q);
  assert.deepEqual((await dir(root,info,'Hoffen')).map(row=>row[0]),['node-1','node-3']);
  for (const q of [...Object.values(ignored),'Closed','Stale'])assert.equal(await dir(root,info,q),undefined,q);
});
test('station lookup accepts the current UIC label without turning identifiers into names',async t=>{
  const {stationSearchSource}=await import('../scripts/station-search-source.mjs');
  const {tileStations}=await import('../styles/map-model.mjs');
  const root=await mkdtemp(join(tmpdir(),'station-uic-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const tags={uic_name:'Aachen Hbf',uic_ref:'8012345','ref:UIC':'Identifier','uic_name:source':'Citation',
    'uic_name:de':'Localized','old_uic_name':'Retired','disused:uic_name':'Former','uic_name:pronunciation':'Spoken'};
  const side=stationSearchSource([r1,r2,r3,r4],[
    {type:'node',id:1,version:1,tags},
    {type:'way',id:1,version:2,tags:{uic_name:'Stale'}},
    {type:'node',id:2,version:1,tags:{uic_name:'Closed'}},
    {type:'node',id:3,version:1,tags:{uic_name:'Łódź Fabryczna'}},
  ]);
  assert.deepEqual(side.stations.find(row=>row.id===r1.id)?.labels,{uic_name:tags.uic_name});
  const info=await buildStationSearchPacks(input(root,{sourceBytes:gzipSync(JSON.stringify({...side,origin}))}));
  for(const q of ['Aachen Hbf','Hbf']){
    const rows=await dir(root,info,q);
    assert.deepEqual(rows.map(row=>row[0]),[r1.id]);
    const [[id,lng,lat,feature,station,name,labels]]=rows;
    assert.equal(name,r1.name);
    const results=tileStations([{properties:{id,feature,station,name,...labels},
      geometry:{type:'Point',coordinates:[lng,lat]}}],q,[lng,lat]);
    assert.deepEqual(results.map(f=>f.id),[r1.id]);
  }
  for(const q of ['Łódź','Łodz','Fabryczna'])assert.deepEqual((await dir(root,info,q)).map(row=>row[0]),[r4.id]);
  for(const q of [...Object.values(tags).slice(1),'Closed','Stale'])assert.equal(await dir(root,info,q),undefined,q);
});
test('UIC spellings do not create search hits for railway codes, organisations or clipped fragments',async()=>{
  const {stationSearchSource}=await import('../scripts/station-search-source.mjs');
  const {stationAliases}=await import('../styles/station-search-keys.mjs');
  const source=tags=>stationSearchSource([r1],[{type:'node',id:1,version:1,tags}]).stations[0]?.labels?.uic_name;
  for(const tags of [
    {uic_name:'5360452'},{uic_name:'ＲＸ',uic_ref:'ＲＸ'},{uic_name:'MBGU','railway:ref':'MBGU'},
    {uic_name:'東日本旅客鉄道',operator:'東日本旅客鉄道'},{uic_name:'Trans',network:'Trans'},
    {uic_name:' '},{uic_name:'.'},{uic_name:'Q'.repeat(257)},
  ]){
    assert.equal(source(tags),undefined);
    assert.deepEqual(stationAliases(tags),[]);
  }
  const list={uic_name:'Temeswar Nord;5312819;Temeschburg Nord;Operator',operator:'Operator'};
  assert.deepEqual(stationAliases(list),['Temeswar Nord','Temeschburg Nord']);
  assert.deepEqual(stationAliases({uic_name:source(list)}),stationAliases(list));
  const literal=String.raw`Station;;East;Halt\;West`;
  assert.deepEqual(stationAliases({uic_name:source({uic_name:literal})}),['Station;East','Halt;West']);
  assert.equal(source({uic_name:'Elm'.repeat(84)+';Second'}),undefined);
});

test('a specific UIC range never hides a longer alternative in the original prefix',async t=>{
  const root=await mkdtemp(join(tmpdir(),'station-uic-prefix-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const long='Port '+Array.from({length:45},(_,i)=>i).join('');
  const stations=[
    {id:'node-1',version:1,labels:{official_name:long}},
    {id:'way-1',version:1,labels:{uic_name:'Port'}},
    {id:'node-3',version:1,labels:{uic_name:'Port Works'}},
  ];
  const info=await buildStationSearchPacks(input(root,{cap:260,sourceBytes:gzipSync(JSON.stringify({schema:1,origin,stations}))}));
  const key=stationQueryKey('Port');
  const d=JSON.parse(await readFile(join(root,info.generation,stationKeyPack(key)+'.json')));
  assert.equal(d.limited[key],true);
  const original=await dir(root,info,'Port');
  assert.deepEqual(original.map(row=>row[6].official_name),[long]);
  const selected=await dir(root,info,'Port',true)??original;
  assert.ok(selected.some(row=>row[6].official_name===long));
});

test('a long UIC name cannot evict an established alternative or its accent fallback',async t=>{
  const root=await mkdtemp(join(tmpdir(),'station-uic-limit-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const railway='Sao '+Array.from({length:90},(_,i)=>i).join('');
  const stations=[
    {id:'node-1',version:1,labels:{alt_name:'São Pedro',uic_name:railway}},
    {id:'way-1',version:1,labels:{'name:en':'Sao Miguel'}},
    {id:'node-3',version:1,labels:{official_name:'Sao Tomé'}},
  ];
  const info=await buildStationSearchPacks(input(root,{cap:300,sourceBytes:gzipSync(JSON.stringify({schema:1,origin,stations}))}));
  const key=stationQueryKey('Sao');
  const d=JSON.parse(await readFile(join(root,info.generation,stationKeyPack(key)+'.json')));
  assert.equal(d.limited[key],true);
  const rows=await dir(root,info,'Sao');
  assert.deepEqual(rows.map(r=>r[0]),['way-1','node-1','node-3']);
  assert.deepEqual(rows[1][6],{alt_name:'São Pedro'});
  assert.deepEqual(rows[2][6],{official_name:'Sao Tomé'});
  assert.equal((await dir(root,info,'Sao Pedro',true))[0][6].alt_name,'São Pedro');
});
test('additional station names cannot displace a primary or its accent fallback in a crowded range',async t=>{
  const root=await mkdtemp(join(tmpdir(),'station-current-limit-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const stations=[{id:'node-1',version:1,labels:{'name:en':'São Paulo'}},
    {id:'way-1',version:1,labels:{'name:en':'Sao Miguel'}},
    {id:'node-3',version:1,labels:{alt_name:'Sao '+Array.from({length:90},(_,i)=>i).join('')}}];
  const info=await buildStationSearchPacks(input(root,{cap:250,sourceBytes:gzipSync(JSON.stringify({schema:1,origin,stations}))}));
  const key=stationQueryKey('Sao');
  const d=JSON.parse(await readFile(join(root,info.generation,stationKeyPack(key)+'.json')));
  assert.deepEqual((await dir(root,info,'Sao')).map(r=>r[0]),['way-1','node-1']);
  assert.equal(d.limited[key],true);
});
test('one narrower range keeps longer matches when a new full alternative cannot fit a prefix',async t=>{
  const root=await mkdtemp(join(tmpdir(),'station-current-narrow-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const stations=[{id:'node-1',version:1,labels:{'name:en':'São Paulo Centro'}},
    {id:'way-1',version:1,labels:{'name:en':'Sao Miguel'},context:{operator:'Railway'}},
    {id:'node-3',version:1,labels:{alt_name:'Sao Paulo'}}];
  const info=await buildStationSearchPacks(input(root,{cap:236,sourceBytes:gzipSync(JSON.stringify({schema:1,origin,stations}))}));
  assert.deepEqual((await dir(root,info,'Sao')).map(r=>r[0]),['way-1','node-1']);
  const narrow=await dir(root,info,'Sao Paulo',true);
  assert.deepEqual(narrow.map(r=>r[0]),['node-1','node-3']);
  assert.equal(narrow[1][6].alt_name,'Sao Paulo');
  assert.equal(await dir(root,info,'Sao Pau',true),undefined);
});
test('many partial alternatives do not hide a full name or prior main matches',async t=>{
  const root=await mkdtemp(join(tmpdir(),'station-current-generic-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const stations=[{id:'node-1',version:1,labels:{'name:en':'East Railway Station'}},
    {id:'way-1',version:1,labels:{alt_name:'Railway Station '+Array.from({length:95},(_,i)=>i).join('')}},
    {id:'node-3',version:1,labels:{short_name:'Railway Station'}}];
  const info=await buildStationSearchPacks(input(root,{cap:250,sourceBytes:gzipSync(JSON.stringify({schema:1,origin,stations}))}));
  assert.deepEqual((await dir(root,info,'Railway')).map(r=>r[0]),['node-1']);
  const exact=await dir(root,info,'Railway Station',true);
  assert.deepEqual(exact.map(r=>r[0]),['node-1','node-3']);
  assert.equal(exact[1][6].short_name,'Railway Station');
});
test('short full names remain available in broad prefixes in the same directory',async t=>{
  const root=await mkdtemp(join(tmpdir(),'station-current-short-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const stations=[{id:'node-1',version:1,labels:{'name:uk':'НАУ Станція'},context:{operator:'Railway operator'}},
    {id:'way-1',version:1,labels:{'short_name:uk':'НАУ','name:uk':'НА Схід'}},
    {id:'node-3',version:1,labels:{alt_name:'НА'}}];
  const info=await buildStationSearchPacks(input(root,{cap:219,sourceBytes:gzipSync(JSON.stringify({schema:1,origin,stations}))}));
  assert.equal(await dir(root,info,'НА'),null);
  for(const [q,id] of [['нау','way-1'],['НА','node-3']])
    assert.deepEqual((await dir(root,info,q,true)).map(r=>r[0]),[id]);
  assert.equal(stationExactKey('Н'),null);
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
