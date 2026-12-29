import test from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {readFile} from 'node:fs/promises';
import {featureFilter} from '@maplibre/maplibre-gl-style-spec';
import {layerVisibility} from '../styles/layer-semantics.mjs';
import {compileFlatTextLabel, flatTextLabel} from '../styles/flat-labels.mjs';
import Pbf from 'pbf';
import {VectorTile} from '@mapbox/vector-tile';
import {crossingTable} from '../scripts/build-extract-crossings.mjs';
import {applyChanges,crossingChangesQuery,crossingExtraction,crossingFiles,crossingRowsQuery,currentCrossingExtraction,
  parseCsv,readTable,regionQuery,replaceRegion,SEP,TAG_KEYS,writeTable} from '../scripts/crossing-data.mjs';
import {TRACK_GROUPS} from '../scripts/crossing-rows.mjs';

const node=(id,railway,tags={})=>({type:'node',id,lat:51.051,lon:13.735+id*.00009,tags:{railway,...tags}});
const way=(id,railway,nodes,tags={})=>({type:'way',id,nodes,tags:{railway,...tags}});
const read=async(list,{keep,onElement})=>{
  const rows=list.filter(keep);
  for(const r of rows)onElement(r);
  return {kept:rows.length};
};
const fixtures=[
  node(1,'tram_crossing',{'crossing:light':'traffic_signals'}),
  node(2,'tram_level_crossing',{'crossing:barrier':'no'}),
  node(3,'level_crossing'),node(4,'crossing'),node(5,'tram_crossing'),
  node(6,'tram_level_crossing'),node(7,'railway_crossing'),node(8,'tram_stop'),
  node(9,'disused:tram_crossing'),node(10,'tram_crossing_extra'),node(11,'constructor'),
  way(101,'tram',[1,2,4]),way(102,'rail',[2,3]),way(103,'disused',[2,5],{disused:'tram'}),
  way(104,'tram_crossing',[7]),way(105,'tram_level_crossing',[8])
];
function features(files,z) {
  const byId=new Map();
  for(const [path,data] of files){
    if(!path.startsWith(z+'/'))continue;
    const layer=new VectorTile(new Pbf(gunzipSync(data))).layers.level_crossings;
    for(let i=0;i<layer.length;i++){
      const f=layer.feature(i);
      if(byId.has(f.id))assert.deepEqual(byId.get(f.id),f.properties);
      byId.set(f.id,f.properties);
    }
  }
  return byId;
}
const marker=g=>[1,'','',g].join(SEP);
function response(rows){
  return [...TRACK_GROUPS.flatMap(g=>[marker(g),...rows.filter(([group])=>g===group)
    .map(([,n])=>[n.id,n.lat,n.lon,n.tags.railway,...TAG_KEYS.map(k=>n.tags[k]||'')].join(SEP))]),marker('end')].join('\n');
}

test('tram-specific road and foot crossings survive both acquisition paths and detailed tiles',async()=>{
  const {table}=await crossingTable(fixtures,{read});
  assert.deepEqual([...table.keys()],[1,2,3,4,5,6]);
  const csv=response(['track_minor','mixed','track','track_minor','other_minor','unlinked'].map((g,i)=>[g,fixtures[i]]));
  const fallback=new Map();
  replaceRegion(fallback,[0,0,60,45],parseCsv(csv));
  assert.deepEqual(table,fallback);
  const {files,counts}=crossingFiles(table);
  assert.deepEqual(readTable(gunzipSync(files.get('crossings.tsv.gz')).toString()),table);
  assert.deepEqual(counts.tram,{road:2,foot:2});
  assert.deepEqual([counts.road,counts.foot,counts.minor],[3,3,3]);
  const detail=features(files,9), tram=features(files,15);
  assert.deepEqual([...detail.keys()].sort(),[1,2,3,4,5,6]);
  assert.deepEqual([...tram.keys()].sort(),[1,2,5,6]);
  for(const [id,tags] of tram){
    assert.deepEqual(tags,detail.get(id));
    assert.equal(tags.railway,fixtures[id-1].tags.railway);
  }
  assert.deepEqual(tram.get(1),{railway:'tram_crossing',kind:'foot',minor:true,track_link:'track','crossing:light':'traffic_signals'});
  assert.deepEqual(tram.get(2),{railway:'tram_level_crossing',kind:'road',track_link:'mixed','crossing:barrier':'no'});
  assert.equal(tram.get(5).track_link,'other');
  assert.equal(tram.get(6).track_link,'unlinked');
  assert.equal(detail.get(4).railway,undefined,'a conventional crossing on a tram way keeps its original evidence');
  assert.equal(detail.get(4).kind,'foot');
  assert.equal(detail.get(4).minor,true);
  assert.deepEqual(crossingFiles(fallback).files,files);
});

test('tram crossing changes include both families in discovery, changes, recheck and resumption',()=>{
  const box=[0,0,60,45];
  for (const query of [regionQuery(box),crossingChangesQuery(box,'2026-12-29T14:00:00Z'),crossingRowsQuery([1,2])]){
    for(const k of ['level_crossing','crossing','tram_crossing','tram_level_crossing'])assert.ok(query.includes(k));
    assert.ok(!query.includes('railway_crossing'));
  }
  assert.ok(currentCrossingExtraction(crossingExtraction()));
  assert.ok(!currentCrossingExtraction('f8df2b589f15c68f7c21868880a90da71c39347d40e6a31980947f769176227c'));
  const table=readTable('1\t51.051\t13.735\tfoot\tminor\t\ttrack\n');
  assert.equal(features(crossingFiles(table).files,15).size,0);
  applyChanges(table,parseCsv(response([['track_minor',fixtures[0]]])));
  assert.equal(features(crossingFiles(table).files,15).get(1).railway,'tram_crossing');
  applyChanges(table,parseCsv(response([['track_minor',node(1,'crossing')]])));
  assert.equal(features(crossingFiles(table).files,15).size,0);
  assert.throws(()=>parseCsv(response([['track',node(1,'constructor')]])),/Unexpected Overpass/);
  assert.throws(()=>readTable('1\t51\t13\tbogus\t\n'),/crossing kind/);
});

test('only declared tram crossings continue in the snapshot supplement at the street zoom transition', async()=>{
  const style=JSON.parse(await readFile('styles/world.style.json','utf8'));
  const layers=Object.fromEntries(style.layers.map(l=>[l.id,l]));
  const old=layers['infrastructure-crossing-marks'], fine=layers['infrastructure-tram-crossings'];
  const source=style.sources[fine.source];
  assert.equal(fine.minzoom,15);
  assert.equal(old.maxzoom,fine.minzoom);
  assert.equal(layers['infrastructure-level-crossings'].minzoom,fine.minzoom);
  assert.deepEqual([source.minzoom,source.maxzoom],[15,15]);
  assert.equal(fine.source,'tramCrossings');
  assert.equal(fine['source-layer'],'level_crossings');
  assert.deepEqual(source,{...style.sources.crossingsDetail,minzoom:15,maxzoom:15});
  assert.equal(source.tiles[0],'crossingtiles://{z}/{x}/{y}');
  const i=style.layers.indexOf(fine);
  assert.equal(style.layers[i-1].id,'infrastructure-level-crossings');
  assert.equal(style.layers[i+1].id,'station-stationLow-dots');
  assert.ok(flatTextLabel(fine));
  assert.ok(compileFlatTextLabel(fine));
  assert.deepEqual(fine.paint['icon-color'],old.paint['icon-color']);
  for (const mode of ['infrastructure','speed','electrification','service'])
    assert.equal(layerVisibility(fine,{mode,background:'map'}),mode==='infrastructure');
  const gate=featureFilter(fine.filter);
  for (const railway of ['tram_level_crossing','tram_crossing','crossing','level_crossing','tram_stop',undefined])
    assert.equal(gate.filter({zoom:15},{type:1,properties:{railway}}),
      railway==='tram_level_crossing'||railway==='tram_crossing');
});

test('a tram tag contradicting the crossing kind cannot enter a cached table',()=>{
  for (const extra of ['level_crossing','tram_crossing','tram','tram_level_crossing;tram_crossing']){
    assert.throws(()=>readTable('7\t51\t13\troad\tminor\t\ttrack\t'+extra+'\n'),/crossing kind/);
  }
  const csv=[[8,52,13,'tram_level_crossing'],[1,'','','minor'],[1,'','','end']].map(r=>r.join(SEP)).join('\n');
  const table=new Map();
  applyChanges(table,parseCsv(csv));
  assert.deepEqual(readTable(writeTable(table)),table);
  assert.equal(features(crossingFiles(table).files,15).get(8).track_link,undefined);
});

test('unreadable equipment cannot erase the independent tram classification',async()=>{
  const {table}=await crossingTable([node(10,'tram_crossing',{ref:'x'+SEP+'y'})],{read});
  assert.equal(table.get(10)[4],null);
  const files=crossingFiles(readTable(writeTable(table))).files;
  const p=features(files,15).get(10);
  assert.deepEqual(p,{railway:'tram_crossing',kind:'foot',tags_unreadable:true,track_link:'unlinked'});
});
