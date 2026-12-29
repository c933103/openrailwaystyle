import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {gunzipSync, gzipSync} from 'node:zlib';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import vtpbf from 'vt-pbf';
import geojsonvt from 'geojson-vt';
import {writeLifecycleSnapshot} from '../scripts/lifecycle-files.mjs';

test('a one-pass lifecycle walk releases rendered geometry after encoding every buffered descendant', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'atlas-lifecycle-cache-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const features = [
    [[-1.5,-0.5],[0,0],[1.5,0.5]],
    [[-0.07,0.4],[0.07,0.4]],
    [[0,0],[0.00003,0]],
  ].map((coordinates,i) => ({type:'Feature', id:i+1, properties:{state:'construction', id:i+1},
    geometry:{type:'LineString',coordinates}}));
  const data = {type:'FeatureCollection', features};
  const before = structuredClone(data);
  const prototype = Object.getPrototypeOf(geojsonvt({type:'FeatureCollection',features:[]}));
  const seen = new Set();
  const {getTile} = prototype;
  t.mock.method(prototype, 'getTile', function(...args) {
    const tile = getTile.apply(this, args);
    if (tile?.numFeatures) {
      assert.ok(!seen.has(tile), 'a rendered tile is never requested twice');
      seen.add(tile);
    }
    return tile;
  });
  const count = await writeLifecycleSnapshot(dir, data, {});
  const rows = (await readFile(join(dir,'tiles.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(count,rows.length);
  const quadrants = new Set(), ids = new Set();
  for (const [z,x,y,encoded] of rows) {
    if (z !== 10) continue;
    const layer = new VectorTile(new Pbf(gunzipSync(Buffer.from(encoded,'base64')))).layers.lifecycle;
    for (let i=0;i<layer.length;i++) {
      const id = layer.feature(i).properties.id;
      if (id === 1) quadrants.add([x>=512,y>=512].join());
      ids.add(id);
    }
  }
  assert.equal(quadrants.size,4,'a buffered line spans all four root branches');
  assert.deepEqual(ids,new Set([1,2,3]),'includes the short line requiring fine geometry');
  assert.deepEqual(data,before,'the source collection remains reusable');
  assert.ok(seen.size > rows.length);
  for (const tile of seen) {
    assert.equal(tile.features.length,0);
    assert.ok(!tile.source,'no input geometry held after subdivision');
  }
});

test('the lifecycle snapshot emits MVT v2 and retains line data', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'atlas-lifecycle-mvt-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const data = {type:'FeatureCollection', features:[{
    type:'Feature', id:123,
    properties:{name:'Lifecycle fixture', state:'construction'},
    geometry:{type:'LineString', coordinates:[[100, 10], [100.15, 10.2]]},
  }]};
  const written = await writeLifecycleSnapshot(dir, data, {});
  assert.ok(written > 0);
  const rows = (await readFile(join(dir,'tiles.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(rows.length, written);
  for (const [, , , encoded] of rows) {
    const tile = new VectorTile(new Pbf(gunzipSync(Buffer.from(encoded,'base64'))));
    const layer = tile.layers.lifecycle;
    assert.equal(layer.version, 2);
    assert.equal(layer.extent, 4096);
    assert.ok(layer.length > 0);
    const feature = layer.feature(0);
    assert.equal(feature.type, 2);
    assert.equal(feature.properties.name, 'Lifecycle fixture');
    assert.equal(feature.properties.state, 'construction');
    assert.ok(feature.loadGeometry()[0].length >= 2);
  }
});

test('site overview writes MVT v2 from real z5 snapshot tiles and keeps regional tiles', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'atlas-lifecycle-overview-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const features=[
    {type:'Feature', properties:{name:'Long construction fixture', state:'construction'},
      geometry:{type:'LineString', coordinates:[[100, 10], [102, 12]]}},
    {type:'Feature', properties:{name:'Planned fixture', state:'proposed'},
      geometry:{type:'LineString', coordinates:[[99, 11], [101, 13]]}},
  ];
  await writeLifecycleSnapshot(dir, {type:'FeatureCollection',features}, {});
  const rows = (await readFile(join(dir,'tiles.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  const regional = new Map();
  for (const [z,x,y,encoded] of rows.filter(row=>row[0]===5)) {
    const key=`${z}/${x}/${y}`;
    const filename=join(dir,`${key}.pbf.gz`);
    const bytes=Buffer.from(encoded,'base64');
    await mkdir(dirname(filename),{recursive:true});
    await writeFile(filename,bytes);
    regional.set(key,bytes);
  }
  assert.ok(regional.size);
  await writeFile(join(dir,'index.json'),JSON.stringify({fixtureMarker:'keep',tiles:[...regional.keys()]}));
  const cli=fileURLToPath(new URL('../scripts/build-overview-tiles.mjs',import.meta.url));
  execFileSync(process.execPath,[cli,dir],{stdio:'pipe'});
  const {tiles,fixtureMarker}=JSON.parse(await readFile(join(dir,'index.json'),'utf8'));
  assert.equal(fixtureMarker,'keep');
  const overview=tiles.filter(key=>Number(key.split('/')[0])<5);
  assert.deepEqual([...new Set(overview.map(key=>Number(key.split('/')[0])))].sort(),[0,1,2,3,4]);
  assert.deepEqual(tiles.filter(key=>Number(key.split('/')[0])>=5),[...regional.keys()]);
  for (const key of overview) {
    const bytes=await readFile(join(dir,`${key}.pbf.gz`));
    const layer=new VectorTile(new Pbf(gunzipSync(bytes))).layers.lifecycle;
    assert.equal(layer.version,2);
    assert.equal(layer.extent,4096);
    assert.ok(layer.length);
    for(let i=0;i<layer.length;i++){
      const feature=layer.feature(i);
      assert.equal(feature.type,2);
      assert.equal(feature.properties.name,'Long construction fixture');
      assert.equal(feature.properties.state,'construction');
      assert.ok(feature.loadGeometry()[0].length>=2);
    }
  }
  for (const [key,bytes] of regional)
    assert.deepEqual(await readFile(join(dir,`${key}.pbf.gz`)),bytes);
});

const strictMvt = fileURLToPath(new URL('../scripts',import.meta.url));
function strictV2(bytes,zoom=5){
  execFileSync('python',['-c',
    'import sys; sys.path.insert(0, sys.argv[1]); from lifecycle_mvt import normalize; raw=sys.stdin.buffer.read(); assert normalize(raw,zoom=int(sys.argv[2]))==(raw,(0,0,0,0,0))',
    strictMvt,String(zoom)],{input:bytes,stdio:['pipe','pipe','pipe']});
}
const namedConstruction = (name, geometry) => ({type:'Feature', id:123,
  properties:{name,state:'construction', osm_id:123},geometry});
function tileFeatures(bytes){
  const layer = new VectorTile(new Pbf(gunzipSync(bytes))).layers.lifecycle;
  return [...Array(layer.length)].map((_, i)=>layer.feature(i));
}

test('an isolated short line survives at detailed zooms even when its parent tile has no drawable lines', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'atlas-lifecycle-short-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const line=namedConstruction('short',{type:'LineString',coordinates:[[10.1,10.1],[10.1004,10.1]]});
  const distant={...line,id:456,properties:{name:'distant',state:'disused',osm_id:456},
    geometry:{type:'LineString',coordinates:[[-80,35],[-79,35]]}};
  for (const features of [[line],[distant,line]]) {
    const count=await writeLifecycleSnapshot(dir,{type:'FeatureCollection',features},{});
    assert.ok(count>0);
    const rows=(await readFile(join(dir,'tiles.jsonl'),'utf8')).trim().split('\n').map(row=>JSON.parse(row));
    const zooms=new Set();
    for (const [z,,,encoded] of rows) {
      for (const feature of tileFeatures(Buffer.from(encoded,'base64'))) {
        if (feature.id!==123) continue;
        assert.equal(feature.properties.state,'construction');
        const [a,b]=feature.loadGeometry()[0];
        assert.ok(b.x>a.x);
        zooms.add(z);
      }
    }
    assert.deepEqual([...zooms].sort((a,b)=>a-b),[8,9,10]);
  }
});

test('regional writer removes collapsed parts and duplicate adjacent quantized vertices', async t=>{
  const dir = await mkdtemp(join(tmpdir(), 'atlas-regional-collapse-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const tiny=[[0.1,0.1],[0.100001,0.1]], kept=[...tiny,[0.11,0.1]];
  const features = [
    namedConstruction('retained',{type:'MultiLineString', coordinates:[tiny,kept]}),
    namedConstruction('collapsed',{type:'LineString', coordinates:tiny}),
    namedConstruction('primer',{type:'LineString',coordinates:[[-5,0.2],[5,0.2]]}),
  ];
  await writeLifecycleSnapshot(dir,{type:'FeatureCollection',features},{fixture:'keep'});
  const rows=(await readFile(join(dir,'tiles.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
  const bytes=Buffer.from(rows.find(([z,x,y])=>z===10 && x===512 && y===511)[3],'base64');
  strictV2(bytes);
  const [feature,...rest]=tileFeatures(bytes).filter(f=>f.properties.name!=='primer');
  assert.equal(rest.length,0);
  assert.deepEqual(feature.properties,{name:'retained',state:'construction',osm_id:123});
  assert.equal(feature.id,123);
  assert.deepEqual(feature.loadGeometry().map(path=>path.map(({x,y})=>[x,y])),[[[1165,2931],[1282,2931]]]);
  assert.equal(JSON.parse(await readFile(join(dir,'manifest.json'),'utf8')).fixture,'keep');
});

test('overview writer removes new collapses when valid z5 paths are requantized', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'atlas-overview-collapse-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const key='5/16/15', target=join(dir,key+'.pbf.gz');
  const tiny=[[33,3000],[34,3000]], kept=[...tiny,[44,3000]];
  const properties=name=>({name,state:'construction',osm_id:123});
  const bytes=gzipSync(vtpbf.fromGeojsonVt({lifecycle:{features:[
    {type:2,id:123,tags:properties('retained'),geometry:[tiny,kept]},
    {type:2,id:124,tags:properties('collapsed'),geometry:[tiny]},
  ]}},{version:2,extent:4096}));
  strictV2(bytes);
  await mkdir(dirname(target),{recursive:true});
  await writeFile(target,bytes);
  await writeFile(join(dir,'index.json'),JSON.stringify({fixture:'keep',tiles:[key]}));
  execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/build-overview-tiles.mjs',import.meta.url)),dir]);
  const result=await readFile(join(dir,'4/8/7.pbf.gz'));
  strictV2(result);
  const [feature,...rest]=tileFeatures(result);
  assert.equal(rest.length,0);
  assert.deepEqual(feature.properties,properties('retained'));
  assert.equal(feature.id,123);
  assert.deepEqual(feature.loadGeometry().map(path=>path.map(({x,y})=>[x,y])),[[[17,3548],[22,3548]]]);
  assert.deepEqual(await readFile(target),bytes);
  assert.equal(JSON.parse(await readFile(join(dir,'index.json'),'utf8')).fixture,'keep');
});

test('detail restores short paths without requantizing existing ones or inventing length', async t=>{
  const {localizeTile}=await import('../styles/tile-labels.mjs');
  const {flatVectorTile}=await import('../styles/flat-vector.mjs');
  const dir=await mkdtemp(join(tmpdir(),'atlas-lifecycle-precision-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  // Coordinates in units of the conventional z10 grid in tile 512/512.
  const line = (a,b) => [a,b].map(x=>[x*360/(4096*1024),-.01]);
  const short=line(100.1,100.4), existing=line(101.4,101.6), subgrid=line(200.01,200.02);
  const feature=(id,coordinates)=>({type:'Feature',id,properties:{name:'Short '+id,osm_id:id,state:'disused'},geometry:{type:'LineString',coordinates}});
  const mixed={...feature(4,[]),geometry:{type:'MultiLineString',coordinates:[line(300,310),line(400.1,400.4)]}};
  const data={type:'FeatureCollection',features:[feature(1,short),feature(2,existing),feature(3,subgrid),mixed]};
  const original=structuredClone(data);
  await writeLifecycleSnapshot(dir,data,{source:'fixture'});
  assert.deepEqual(data,original);
  assert.deepEqual(JSON.parse(gunzipSync(await readFile(join(dir,'lifecycle.geojson.gz')))),original);
  const manifest=JSON.parse(await readFile(join(dir,'manifest.json')));
  assert.deepEqual(manifest.regionalPrecision,{zoom:10,finePaths:2,collapsedPaths:1});
  const rows=(await readFile(join(dir,'tiles.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
  const bytes=Buffer.from(rows.find(([z,x,y])=>z===10 && x===512 && y===512)[3],'base64');
  strictV2(bytes,10);
  const raw=gunzipSync(bytes);
  const localized=localizeTile(raw,'en',{z:10,x:512,y:512},new Set());
  for (const source of [raw,localized]) {
    const layer=new VectorTile(new Pbf(new Uint8Array(source))).layers.lifecycle;
    assert.equal(layer.extent,8192);
    assert.equal(layer.version,2);
    const features=flatVectorTile(source).layer('lifecycle');
    assert.deepEqual(features.map(f=>f.id).sort(),[1,2,4]);
    const positions=id=>features.find(f=>f.id===id).paths.map(path=>path.map(p=>p.x));
    assert.deepEqual(positions(1),[[200,201]],'newly distinct at fine precision');
    assert.deepEqual(positions(2),[[202,204]],'both vertices would snap to 203 after wholesale requantization');
    assert.deepEqual(positions(4),[[600,620],[800,801]],'parts are distinct and share one ID');
    for (const feature of features) {
      assert.equal(feature.extent,8192);
      assert.equal(feature.properties.state,'disused');
      assert.equal(feature.properties.osm_id,feature.id);
      if(source===localized)assert.equal(feature.properties.atlas_name,'Short '+feature.id);
    }
  }
  for(const [z,,,encoded] of rows)if(z<10) {
    const layer=new VectorTile(new Pbf(gunzipSync(Buffer.from(encoded,'base64')))).layers.lifecycle;
    assert.equal(layer.extent,4096);
  }
});

test('a recovered way can be alone in its tile and buffered across the antimeridian',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'atlas-lifecycle-fine-only-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const coordinates=[.1,.4].map(x=>[-180+x*360/(4096*1024),25]);
  await writeLifecycleSnapshot(dir,{type:'FeatureCollection',features:[namedConstruction('seam',{type:'LineString',coordinates})]},{});
  const rows=(await readFile(join(dir,'tiles.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.map(([z,x])=>[z,x]).sort((a,b)=>a[1]-b[1]),[[10,0],[10,1023]]);
  for(const [,,,encoded] of rows){
    const [feature]=tileFeatures(Buffer.from(encoded,'base64'));
    assert.equal(feature.id,123);
    assert.equal(feature.extent,8192);
    const [a,b]=feature.loadGeometry()[0];
    assert.equal(b.x-a.x,1);
  }
});
